import jwt from 'jsonwebtoken';
import { query, withTx } from '../../db.js';
import { config } from '../../config.js';
import { badRequest } from '../../utils/errors.js';
import { uuid, sha256 } from '../../utils/security.js';
import { CONSENT, TERMS_VERSION } from '../../constants.js';

const recordConsent = (conn, accountId, purpose, granted, source, ip) =>
  query(
    'INSERT INTO ConsentLog (consentId, accountId, purpose, granted, version, source, ip) VALUES (?,?,?,?,?,?,?)',
    [uuid(), accountId, purpose, granted ? 1 : 0, purpose === CONSENT.TERMS ? TERMS_VERSION : null, source, ip ?? null],
    conn,
  );

export async function recordSignupConsents(conn, accountId, { marketingEmail = false, source, ip }) {
  await recordConsent(conn, accountId, CONSENT.TERMS, true, source, ip);
  if (marketingEmail) await recordConsent(conn, accountId, CONSENT.MARKETING_EMAIL, true, source, ip);
}

export async function getConsents(accountId) {
  const rows = await query('SELECT purpose, granted, version, createdAt FROM ConsentLog WHERE accountId = ? ORDER BY createdAt DESC', [accountId]);
  const by = (p) => rows.find((r) => r.purpose === p);
  const flag = (p) => ({ granted: !!by(p)?.granted, updatedAt: by(p)?.createdAt ?? null });
  return {
    terms: { version: by(CONSENT.TERMS)?.version ?? null, acceptedAt: by(CONSENT.TERMS)?.createdAt ?? null, currentVersion: TERMS_VERSION },
    marketingEmail: flag(CONSENT.MARKETING_EMAIL),
    marketingSms: flag(CONSENT.MARKETING_SMS),
  };
}

export async function setMarketingConsent(user, { marketingEmail, marketingSms }, ip) {
  const changes = [
    [CONSENT.MARKETING_EMAIL, marketingEmail],
    [CONSENT.MARKETING_SMS, marketingSms],
  ].filter(([, v]) => v !== undefined);
  await withTx(async (conn) => {
    const current = await getConsents(user.accountId);
    const now = { [CONSENT.MARKETING_EMAIL]: current.marketingEmail.granted, [CONSENT.MARKETING_SMS]: current.marketingSms.granted };
    for (const [purpose, granted] of changes) if (now[purpose] !== granted) await recordConsent(conn, user.accountId, purpose, granted, 'PROFILE', ip);
  });
  return getConsents(user.accountId);
}

const unsubSecret = () => sha256(`unsubscribe|${config.jwtSecret}`);

export const unsubscribeUrl = (accountId) => `${config.appUrl}/unsubscribe?token=${jwt.sign({ a: accountId }, unsubSecret(), { expiresIn: '400d' })}`;

export async function unsubscribe(token, ip) {
  let accountId;
  try {
    accountId = jwt.verify(token, unsubSecret()).a;
  } catch {
    throw badRequest('Liên kết hủy đăng ký không hợp lệ hoặc đã hết hạn', 'INVALID_UNSUBSCRIBE_TOKEN');
  }
  await withTx(async (conn) => {
    const [last] = await query(
      'SELECT granted FROM ConsentLog WHERE accountId = ? AND purpose = ? ORDER BY createdAt DESC LIMIT 1',
      [accountId, CONSENT.MARKETING_EMAIL],
      conn,
    );
    if (last?.granted) await recordConsent(conn, accountId, CONSENT.MARKETING_EMAIL, false, 'UNSUBSCRIBE', ip);
  });
  return { marketingEmail: { granted: false } };
}
