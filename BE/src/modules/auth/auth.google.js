import { OAuth2Client } from 'google-auth-library';
import { config } from '../../config.js';
import { query, withTx } from '../../db.js';
import { AppError, forbidden, unauthorized } from '../../utils/errors.js';
import { normalizeEmail } from '../../utils/text.js';
import { createSocialCustomer, findGuestByEmail, startSession, upgradeGuest } from './auth.service.js';
import { ROLE, ACCOUNT_STATUS } from '../../constants.js';

let client;

export async function verifyGoogleToken(idToken) {
  if (!config.google.clientId) throw new AppError(503, 'GOOGLE_NOT_CONFIGURED', 'Chưa cấu hình GOOGLE_CLIENT_ID');
  client ??= new OAuth2Client(config.google.clientId);
  try {
    const ticket = await client.verifyIdToken({ idToken, audience: config.google.clientId });
    return ticket.getPayload();
  } catch {
    throw unauthorized('Google ID token không hợp lệ', 'INVALID_GOOGLE_TOKEN');
  }
}

export async function googleLogin({ idToken, ip, userAgent, cartSessionId }) {
  const g = await verifyGoogleToken(idToken);
  if (!g.email || !g.email_verified) throw forbidden('Email Google chưa được xác thực', 'GOOGLE_EMAIL_NOT_VERIFIED');
  const email = normalizeEmail(g.email);

  return withTx(async (conn) => {
    let [acc] = await query('SELECT * FROM Account WHERE (googleId = ? OR email = ?) AND deletedAt IS NULL FOR UPDATE', [g.sub, email], conn);
    if (!acc) {
      const guest = await findGuestByEmail(conn, email);
      if (guest) {
        await upgradeGuest(conn, guest.accountId, { email, googleId: g.sub });
        [acc] = await query('SELECT * FROM Account WHERE accountId = ?', [guest.accountId], conn);
      }
    }
    if (acc && acc.role !== ROLE.CUSTOMER) throw forbidden('Tài khoản nhân viên không đăng nhập bằng Google', 'GOOGLE_NOT_ALLOWED');
    if (acc?.status === ACCOUNT_STATUS.GUEST)
      throw forbidden('Email này gắn với đơn hàng đặt không cần tài khoản, chưa thể đăng nhập bằng Google', 'GUEST_ACCOUNT');
    if (acc?.status === ACCOUNT_STATUS.LOCKED) throw forbidden('Tài khoản đã bị khóa', 'ACCOUNT_LOCKED');
    if (acc?.googleId && acc.googleId !== g.sub) throw forbidden('Email này đã liên kết với tài khoản Google khác', 'GOOGLE_ACCOUNT_MISMATCH');

    if (!acc) {
      const accountId = await createSocialCustomer(conn, { idColumn: 'googleId', socialId: g.sub, email, name: g.name, verified: true });
      [acc] = await query('SELECT * FROM Account WHERE accountId = ?', [accountId], conn);
    } else if (!acc.googleId || acc.status === ACCOUNT_STATUS.UNVERIFIED) {
      await query(
        `UPDATE Account SET passwordHash = IF(status = 'UNVERIFIED', NULL, passwordHash), googleId = ?, status = 'ACTIVE', emailVerifiedAt = COALESCE(emailVerifiedAt, NOW()) WHERE accountId = ?`,
        [g.sub, acc.accountId],
        conn,
      );
      if (acc.status === ACCOUNT_STATUS.UNVERIFIED)
        await query(`UPDATE AuthToken SET revokedAt = NOW() WHERE accountId = ? AND usedAt IS NULL AND revokedAt IS NULL`, [acc.accountId], conn);
    }

    return startSession(conn, acc, { ip, userAgent, cartSessionId });
  });
}
