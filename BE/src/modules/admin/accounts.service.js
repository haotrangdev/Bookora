import bcrypt from 'bcrypt';
import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { enqueueEmail } from '../../lib/mailer.js';
import { conflict, forbidden, notFound } from '../../utils/errors.js';
import { normalizeEmail } from '../../utils/text.js';
import { randomToken, uuid } from '../../utils/security.js';
import { issueSetPasswordLink } from '../auth/index.js';
import { ROLE, ACCOUNT_STATUS } from '../../constants.js';
import { resetStaffPermissions } from './permission.service.js';

async function assertNotLastAdmin(conn, accountId) {
  const admins = await query(`SELECT accountId FROM Account WHERE role = 'ADMIN' AND status = 'ACTIVE' ORDER BY accountId FOR UPDATE`, [], conn);
  if (!admins.some((a) => a.accountId !== accountId)) throw conflict('Không thể thực hiện với quản trị viên hoạt động cuối cùng', 'LAST_ADMIN');
}

const revokeSessions = (conn, accountId) => query('UPDATE UserSession SET revokedAt = NOW() WHERE accountId = ? AND revokedAt IS NULL', [accountId], conn);

export async function lockAccount(actor, accountId, reason) {
  if (actor.accountId === accountId) throw forbidden('Không thể tự khóa tài khoản của mình', 'CANNOT_LOCK_SELF');
  return withTx(async (conn) => {
    const [a] = await query('SELECT accountId, role, status, email FROM Account WHERE accountId = ? FOR UPDATE', [accountId], conn);
    if (!a) throw notFound('Không tìm thấy tài khoản');
    if (a.status === ACCOUNT_STATUS.LOCKED) throw conflict('Tài khoản đã bị khóa', 'ALREADY_LOCKED');
    if (a.role === ROLE.ADMIN) await assertNotLastAdmin(conn, accountId);
    await query(`UPDATE Account SET status = 'LOCKED', lockReason = ? WHERE accountId = ?`, [reason, accountId], conn);
    await revokeSessions(conn, accountId);
    await enqueueEmail(conn, {
      dedupeKey: `account-locked:${accountId}:${Date.now()}`,
      to: a.email,
      subject: 'Tài khoản của bạn đã bị khóa',
      body: `Tài khoản của bạn đã bị khóa. Lý do: ${reason}`,
    });
    await audit(conn, {
      actorId: actor.accountId,
      action: 'LOCK',
      entityType: 'ACCOUNT',
      entityId: accountId,
      oldValue: { status: a.status },
      newValue: { status: 'LOCKED' },
      reason,
    });
    return { accountId, status: 'LOCKED' };
  });
}

export async function unlockAccount(actor, accountId, reason) {
  return withTx(async (conn) => {
    const [a] = await query('SELECT accountId, status, emailVerifiedAt FROM Account WHERE accountId = ? FOR UPDATE', [accountId], conn);
    if (!a) throw notFound('Không tìm thấy tài khoản');
    if (a.status !== ACCOUNT_STATUS.LOCKED) throw conflict('Tài khoản không bị khóa', 'NOT_LOCKED');
    const status = a.emailVerifiedAt ? 'ACTIVE' : 'UNVERIFIED';
    await query('UPDATE Account SET status = ?, lockReason = NULL WHERE accountId = ?', [status, accountId], conn);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'UNLOCK',
      entityType: 'ACCOUNT',
      entityId: accountId,
      oldValue: { status: 'LOCKED' },
      newValue: { status },
      reason,
    });
    return { accountId, status };
  });
}

export async function createStaff(actor, d) {
  const email = normalizeEmail(d.email);
  const hash = await bcrypt.hash(randomToken(), 10);
  return withTx(async (conn) => {
    const accountId = uuid(),
      staffId = uuid();
    try {
      await query(
        `INSERT INTO Account (accountId, email, passwordHash, role, status, emailVerifiedAt) VALUES (?,?,?,?, 'ACTIVE', NOW())`,
        [accountId, email, hash, d.role],
        conn,
      );
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') throw conflict('Email đã được sử dụng', 'EMAIL_TAKEN');
      throw e;
    }
    await query(
      'INSERT INTO Staff (staffId, accountId, fullName, phone, position, jobRole) VALUES (?,?,?,?,?,?)',
      [staffId, accountId, d.fullName, d.phone ?? null, d.position, d.role === ROLE.ADMIN ? 'GENERAL' : (d.jobRole ?? 'GENERAL')],
      conn,
    );
    await issueSetPasswordLink(conn, accountId, email, d.fullName);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'CREATE',
      entityType: 'STAFF',
      entityId: staffId,
      newValue: { email, role: d.role, position: d.position, jobRole: d.jobRole ?? 'GENERAL' },
    });
    return { staffId, accountId, email, role: d.role };
  });
}

export async function updateStaff(actor, staffId, d) {
  return withTx(async (conn) => {
    const [s] = await query(
      `SELECT s.*, a.role, a.email FROM Staff s JOIN Account a ON a.accountId = s.accountId WHERE s.staffId = ? FOR UPDATE`,
      [staffId],
      conn,
    );
    if (!s) throw notFound('Không tìm thấy nhân viên');
    const roleChanged = d.role && d.role !== s.role;
    if (roleChanged && s.role === ROLE.ADMIN) await assertNotLastAdmin(conn, s.accountId);
    await query(
      'UPDATE Staff SET fullName = ?, phone = ?, position = ? WHERE staffId = ?',
      [d.fullName ?? s.fullName, d.phone === undefined ? s.phone : d.phone, d.position ?? s.position, staffId],
      conn,
    );
    if (roleChanged) {
      await query('UPDATE Account SET role = ? WHERE accountId = ?', [d.role, s.accountId], conn);
      await resetStaffPermissions(conn, staffId);
      await revokeSessions(conn, s.accountId);
    }
    await audit(conn, {
      actorId: actor.accountId,
      action: roleChanged ? 'CHANGE_ROLE' : 'UPDATE',
      entityType: 'STAFF',
      entityId: staffId,
      oldValue: { fullName: s.fullName, phone: s.phone, position: s.position, role: s.role },
      newValue: d,
    });
    return { staffId, role: d.role ?? s.role };
  });
}

export async function resetStaffTotp(actor, staffId) {
  return withTx(async (conn) => {
    const [s] = await query(
      `SELECT s.staffId, a.accountId, a.totpEnabledAt FROM Staff s JOIN Account a ON a.accountId = s.accountId WHERE s.staffId = ? FOR UPDATE`,
      [staffId],
      conn,
    );
    if (!s) throw notFound('Không tìm thấy nhân viên');
    if (s.accountId === actor.accountId) throw forbidden('Hãy tự tắt 2FA bằng mã xác thực của bạn', 'CANNOT_RESET_OWN_TOTP');
    if (!s.totpEnabledAt) throw conflict('Nhân viên chưa bật xác thực 2 lớp', 'TOTP_NOT_ENABLED');
    await query('UPDATE Account SET totpSecret = NULL, totpEnabledAt = NULL WHERE accountId = ?', [s.accountId], conn);
    await revokeSessions(conn, s.accountId);
    await audit(conn, { actorId: actor.accountId, action: 'TOTP_RESET', entityType: 'ACCOUNT', entityId: s.accountId });
    return { staffId, enabled: false };
  });
}

export async function resendStaffLink(actor, staffId) {
  return withTx(async (conn) => {
    const [s] = await query(
      `SELECT s.fullName, a.accountId, a.email FROM Staff s JOIN Account a ON a.accountId = s.accountId WHERE s.staffId = ?`,
      [staffId],
      conn,
    );
    if (!s) throw notFound('Không tìm thấy nhân viên');
    await query(
      `UPDATE AuthToken SET revokedAt = NOW() WHERE accountId = ? AND tokenType = 'SET_PASSWORD' AND usedAt IS NULL AND revokedAt IS NULL`,
      [s.accountId],
      conn,
    );
    await issueSetPasswordLink(conn, s.accountId, s.email, s.fullName);
    return { sent: true };
  });
}
