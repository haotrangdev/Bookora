import Bowser from 'bowser';
import { query } from '../../db.js';
import { notFound } from '../../utils/errors.js';

const device = (ua) => {
  if (!ua) return null;
  const { browser, os } = Bowser.parse(ua);
  return [browser.name, os.name].filter(Boolean).join(' · ') || null;
};

export async function listSessions(user) {
  const rows = await query(
    `SELECT sessionId, ipAddress, userAgent, createdAt, lastActiveAt, expiresAt FROM UserSession
      WHERE accountId = ? AND revokedAt IS NULL AND expiresAt > NOW() ORDER BY lastActiveAt DESC, createdAt DESC`,
    [user.accountId],
  );
  return rows.map(({ userAgent, ...r }) => ({ ...r, device: device(userAgent), current: r.sessionId === user.sessionId }));
}

export async function revokeSession(user, sessionId) {
  const res = await query('UPDATE UserSession SET revokedAt = NOW() WHERE sessionId = ? AND accountId = ? AND revokedAt IS NULL', [sessionId, user.accountId]);
  if (res.affectedRows !== 1) throw notFound('Không tìm thấy phiên đăng nhập');
  return { sessionId, current: sessionId === user.sessionId };
}

export async function revokeAll(user, { keepCurrent = false } = {}) {
  const res = await query(
    `UPDATE UserSession SET revokedAt = NOW() WHERE accountId = ? AND revokedAt IS NULL ${keepCurrent ? 'AND sessionId <> ?' : ''}`,
    keepCurrent ? [user.accountId, user.sessionId] : [user.accountId],
  );
  return { revoked: res.affectedRows, keptCurrent: keepCurrent };
}
