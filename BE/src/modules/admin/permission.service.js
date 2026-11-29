import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { conflict, forbidden, notFound, unprocessable } from '../../utils/errors.js';
import { ADMIN_ONLY, GRANTABLE, JOB_ROLES, PERMS, effectivePerms, isJobRole } from '../../lib/permissions.js';
import { ROLE } from '../../constants.js';

export const permissionCatalog = () => ({
  permissions: PERMS,
  adminOnly: ADMIN_ONLY,
  jobRoles: Object.entries(JOB_ROLES).map(([code, r]) => ({ code, name: r.name, permissions: r.perms })),
});

async function loadStaff(conn, staffId, lock = false) {
  const [s] = await query(
    `SELECT s.staffId, s.accountId, s.jobRole, a.role FROM Staff s JOIN Account a ON a.accountId = s.accountId WHERE s.staffId = ?${lock ? ' FOR UPDATE' : ''}`,
    [staffId],
    conn,
  );
  if (!s) throw notFound('Không tìm thấy nhân viên');
  return s;
}

const view = (s, overrides) => ({
  staffId: s.staffId,
  role: s.role,
  jobRole: s.jobRole,
  grant: overrides.filter((o) => o.effect === 'GRANT').map((o) => o.permission),
  deny: overrides.filter((o) => o.effect === 'DENY').map((o) => o.permission),
  effective: [...effectivePerms(s.role, s.jobRole, overrides)].sort(),
});

export async function getStaffPermissions(staffId) {
  const s = await loadStaff(undefined, staffId);
  return view(s, await query('SELECT permission, effect FROM StaffPermission WHERE staffId = ?', [staffId]));
}

export async function setStaffPermissions(actor, staffId, { jobRole, grant = [], deny = [] }) {
  if (actor.staffId === staffId) throw forbidden('Không thể tự đổi quyền của mình', 'CANNOT_EDIT_OWN_PERMISSIONS');
  if (!isJobRole(jobRole)) throw unprocessable('Bộ quyền không hợp lệ', 'INVALID_JOB_ROLE');
  const bad = [...grant, ...deny].find((p) => !GRANTABLE.has(p));
  if (bad) throw unprocessable(`Quyền "${bad}" không thể cấp cho nhân viên`, 'PERMISSION_NOT_GRANTABLE');
  if (grant.some((p) => deny.includes(p))) throw unprocessable('Một quyền không thể vừa cấp vừa thu hồi', 'PERMISSION_CONFLICT');

  return withTx(async (conn) => {
    const s = await loadStaff(conn, staffId, true);
    if (s.role !== ROLE.STAFF) throw conflict('Quản trị viên luôn có toàn bộ quyền, không chỉnh riêng được', 'ADMIN_HAS_ALL_PERMISSIONS');
    const before = await query('SELECT permission, effect FROM StaffPermission WHERE staffId = ?', [staffId], conn);
    const preset = new Set(JOB_ROLES[jobRole].perms);
    const rows = [...grant.filter((p) => !preset.has(p)).map((p) => [p, 'GRANT']), ...deny.filter((p) => preset.has(p)).map((p) => [p, 'DENY'])];
    await query('DELETE FROM StaffPermission WHERE staffId = ?', [staffId], conn);
    for (const [p, effect] of rows) await query('INSERT INTO StaffPermission (staffId, permission, effect) VALUES (?,?,?)', [staffId, p, effect], conn);
    await query('UPDATE Staff SET jobRole = ? WHERE staffId = ?', [jobRole, staffId], conn);
    const after = rows.map(([permission, effect]) => ({ permission, effect }));
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CHANGE_PERMISSIONS',
      entityType: 'STAFF',
      entityId: staffId,
      oldValue: { jobRole: s.jobRole, overrides: before },
      newValue: { jobRole, overrides: after },
    });
    return view({ ...s, jobRole }, after);
  });
}

export async function resetStaffPermissions(conn, staffId) {
  await query('DELETE FROM StaffPermission WHERE staffId = ?', [staffId], conn);
  await query(`UPDATE Staff SET jobRole = 'GENERAL' WHERE staffId = ?`, [staffId], conn);
}
