import { generateSecret, generateURI, verifySync } from 'otplib';
import { query } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { badRequest, conflict, unauthorized } from '../../utils/errors.js';
import { decryptText, encryptText } from '../../utils/security.js';

const ISSUER = 'Bookora';

const load = async (accountId) => {
  const [acc] = await query('SELECT accountId, email, totpSecret, totpEnabledAt FROM Account WHERE accountId = ?', [accountId]);
  return acc;
};

export const checkTotp = (acc, token) =>
  !!acc.totpSecret && verifySync({ secret: decryptText(acc.totpSecret), token: String(token), epochTolerance: 30 }).valid;

export async function setupTotp(user) {
  const acc = await load(user.accountId);
  if (acc.totpEnabledAt) throw conflict('Đã bật xác thực 2 lớp', 'TOTP_ALREADY_ENABLED');
  const secret = generateSecret();
  await query('UPDATE Account SET totpSecret = ? WHERE accountId = ?', [encryptText(secret), acc.accountId]);
  return { secret, otpauthUrl: generateURI({ issuer: ISSUER, label: acc.email, secret }) };
}

export async function enableTotp(user, code) {
  const acc = await load(user.accountId);
  if (acc.totpEnabledAt) throw conflict('Đã bật xác thực 2 lớp', 'TOTP_ALREADY_ENABLED');
  if (!acc.totpSecret) throw badRequest('Hãy gọi bước thiết lập trước', 'TOTP_NOT_SETUP');
  if (!checkTotp(acc, code)) throw unauthorized('Mã xác thực không đúng', 'INVALID_OTP');
  await query('UPDATE Account SET totpEnabledAt = NOW() WHERE accountId = ?', [acc.accountId]);
  await audit(undefined, { actorId: acc.accountId, action: 'TOTP_ENABLE', entityType: 'ACCOUNT', entityId: acc.accountId });
  return { enabled: true };
}

export async function disableTotp(user, code) {
  const acc = await load(user.accountId);
  if (!acc.totpEnabledAt) throw conflict('Chưa bật xác thực 2 lớp', 'TOTP_NOT_ENABLED');
  if (!checkTotp(acc, code)) throw unauthorized('Mã xác thực không đúng', 'INVALID_OTP');
  await query('UPDATE Account SET totpSecret = NULL, totpEnabledAt = NULL WHERE accountId = ?', [acc.accountId]);
  await audit(undefined, { actorId: acc.accountId, action: 'TOTP_DISABLE', entityType: 'ACCOUNT', entityId: acc.accountId });
  return { enabled: false };
}
