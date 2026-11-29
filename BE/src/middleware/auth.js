import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { query } from '../db.js';
import { unauthorized, forbidden } from '../utils/errors.js';
import { getInt } from '../lib/params.js';
import { ROLE, ACCOUNT_STATUS } from '../constants.js';
import { effectivePerms, ALL_PERMS } from '../lib/permissions.js';

async function resolveUser(req) {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  let payload;
  try {
    payload = jwt.verify(header.slice(7), config.jwtSecret);
  } catch {
    throw unauthorized('Phiên đăng nhập không hợp lệ', 'INVALID_TOKEN');
  }

  const [row] = await query(
    `SELECT s.sessionId, s.expiresAt, s.revokedAt, s.lastActiveAt, a.accountId, a.role, a.status, c.customerId, st.staffId, st.jobRole, a.totpEnabledAt,
            (SELECT JSON_ARRAYAGG(JSON_OBJECT('permission', sp.permission, 'effect', sp.effect)) FROM StaffPermission sp WHERE sp.staffId = st.staffId AND a.role = 'STAFF') AS overrides
       FROM UserSession s
       JOIN Account a ON a.accountId = s.accountId
       LEFT JOIN Customer c ON c.accountId = a.accountId
       LEFT JOIN Staff st ON st.accountId = a.accountId
      WHERE s.sessionId = ?`,
    [payload.sid],
  );

  if (!row || row.revokedAt || row.expiresAt <= new Date()) throw unauthorized('Phiên đăng nhập đã hết hạn', 'SESSION_EXPIRED');
  if (row.status !== ACCOUNT_STATUS.ACTIVE) throw unauthorized('Tài khoản không còn hoạt động', 'ACCOUNT_INACTIVE');

  const idleMs = Date.now() - row.lastActiveAt;
  if (row.role !== ROLE.CUSTOMER && idleMs > 60_000) {
    const idle = await getInt('STAFF_SESSION_IDLE_MINUTES');
    await query(`UPDATE UserSession SET lastActiveAt=NOW(), expiresAt = NOW() + INTERVAL ? MINUTE WHERE sessionId=?`, [idle, row.sessionId]);
  } else if (row.role === ROLE.CUSTOMER && idleMs > 300_000) {
    await query(`UPDATE UserSession SET lastActiveAt=NOW() WHERE sessionId=?`, [row.sessionId]);
  }
  const perms = effectivePerms(row.role, row.jobRole, row.overrides ?? []);
  return {
    accountId: row.accountId,
    role: row.role,
    sessionId: row.sessionId,
    customerId: row.customerId,
    staffId: row.staffId,
    jobRole: row.jobRole,
    perms,
    totpEnabled: !!row.totpEnabledAt,
  };
}

export const optionalAuth = async (req, _res, next) => {
  req.user = await resolveUser(req);
  next();
};

export const requireAuth = async (req, _res, next) => {
  req.user = await resolveUser(req);
  if (!req.user) throw unauthorized();
  next();
};

export const requireRole = (...roles) => {
  const check = (req, _res, next) => (roles.includes(req.user.role) ? next() : next(forbidden()));
  check.docRoles = roles;
  return [requireAuth, check];
};

export const requirePerm = (perm) => {
  if (!ALL_PERMS.includes(perm)) throw new Error(`Quyền không tồn tại: ${perm}`);
  const check = (req, _res, next) => {
    if (!req.user.perms.has(perm)) return next(forbidden('Bạn không có quyền thực hiện thao tác này', 'PERMISSION_DENIED'));
    if (config.require2fa && !req.user.totpEnabled) return next(forbidden('Cần bật xác thực 2 lớp trước khi dùng chức năng này', 'TOTP_SETUP_REQUIRED'));
    next();
  };
  check.docPerms = [perm];
  check.docRoles = [ROLE.STAFF, ROLE.ADMIN];
  return [requireAuth, check];
};

export const requireStaff = requireRole(ROLE.STAFF, ROLE.ADMIN);

const customerOnly = (req, _res, next) => (req.user.customerId ? next() : next(forbidden('Chỉ khách hàng mới dùng được chức năng này')));
customerOnly.docRoles = ['CUSTOMER'];
export const requireCustomer = [requireAuth, customerOnly];
requireAuth.docRoles = ['ANY'];
