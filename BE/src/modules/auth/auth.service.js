import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { config } from '../../config.js';
import { query, withTx } from '../../db.js';
import { badRequest, conflict, forbidden, notFound, tooMany, unauthorized } from '../../utils/errors.js';
import { normalizeEmail, toE164VN } from '../../utils/text.js';
import { randomToken, sha256, uuid } from '../../utils/security.js';
import { getInt } from '../../lib/params.js';
import { enqueueEmail } from '../../lib/mailer.js';
import { auditSystem } from '../../lib/audit.js';
import { mergeGuestCart } from '../cart/index.js';
import { ROLE, ACCOUNT_STATUS } from '../../constants.js';
import { checkTotp } from './auth.totp.js';
import { recordSignupConsents } from './auth.consent.js';
import { DAY_MS, HOUR_MS, MINUTE_MS } from '../../utils/date.js';
import { raiseException } from '../../lib/exception.js';

const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 10);

async function createAuthToken(conn, accountId, type, ttlMs, { fresh = false, keep = false, email = null } = {}) {
  if (!fresh && !keep) {
    const old = await query(
      `SELECT tokenId FROM AuthToken WHERE accountId=? AND tokenType=? AND usedAt IS NULL AND revokedAt IS NULL`,
      [accountId, type],
      conn,
    );
    if (old.length) await query(`UPDATE AuthToken SET revokedAt=NOW() WHERE tokenId IN (?)`, [old.map((t) => t.tokenId)], conn);
  }
  const raw = randomToken();
  await query(
    `INSERT INTO AuthToken (tokenId, accountId, tokenType, tokenHash, expiresAt, email) VALUES (?,?,?,?,?,?)`,
    [uuid(), accountId, type, sha256(raw), new Date(Date.now() + ttlMs), email],
    conn,
  );
  return raw;
}

async function consumeAuthToken(conn, raw, type) {
  const [t] = await query(`SELECT * FROM AuthToken WHERE tokenHash=? AND tokenType=? FOR UPDATE`, [sha256(raw), type], conn);
  if (!t || t.usedAt || t.revokedAt || t.expiresAt <= new Date()) throw badRequest('Liên kết không hợp lệ hoặc đã hết hạn', 'INVALID_TOKEN');
  await query(`UPDATE AuthToken SET usedAt=NOW() WHERE tokenId=?`, [t.tokenId], conn);
  return t;
}

const revokeAllSessions = (conn, accountId) => query(`UPDATE UserSession SET revokedAt=NOW() WHERE accountId=? AND revokedAt IS NULL`, [accountId], conn);

export async function sendVerifyEmail(conn, accountId, email, { fresh = false } = {}) {
  const raw = await createAuthToken(conn, accountId, 'VERIFY_EMAIL', (await getInt('VERIFY_LINK_HOURS')) * HOUR_MS, { fresh });
  await enqueueEmail(conn, {
    dedupeKey: `VERIFY_EMAIL:${sha256(raw).slice(0, 16)}`,
    to: email,
    subject: 'Xác thực email tài khoản nhà sách',
    body: `Vui lòng mở liên kết sau để xác thực email (hiệu lực ${await getInt('VERIFY_LINK_HOURS')} giờ, dùng một lần):\n${config.appUrl}/verify-email?token=${raw}`,
  });
}

export async function sendVerifyEmailIfDue(conn, accountId, email) {
  const [last] = await query(
    `SELECT createdAt FROM AuthToken WHERE accountId=? AND tokenType='VERIFY_EMAIL' ORDER BY createdAt DESC LIMIT 1`,
    [accountId],
    conn,
  );
  if (last && Date.now() - last.createdAt.getTime() < MINUTE_MS) return false;
  await sendVerifyEmail(conn, accountId, email);
  return true;
}

export async function findGuestByEmail(conn, email) {
  if (!(await getInt('GUEST_UPGRADE_ENABLED'))) return null;
  const rows = await query(
    `SELECT c.customerId, a.accountId FROM Customer c JOIN Account a ON a.accountId = c.accountId
     WHERE c.contactEmail = ? AND a.status = 'GUEST' AND NOT EXISTS (SELECT 1 FROM Account x WHERE x.email = ?) LIMIT 2 FOR UPDATE`,
    [email, email],
    conn,
  );
  return rows.length === 1 ? rows[0] : null;
}

export async function upgradeGuest(conn, accountId, { email, passwordHash = null, googleId = null, facebookId = null }) {
  const [taken] = await query('SELECT accountId FROM Account WHERE email = ? AND accountId <> ?', [email, accountId], conn);
  if (taken) throw conflict('Email đã được sử dụng', 'EMAIL_TAKEN');
  await query(
    `UPDATE Account SET email=?, passwordHash=?, googleId=?, facebookId=?, status='ACTIVE', emailVerifiedAt=NOW(), termsAcceptedAt=COALESCE(termsAcceptedAt, NOW()) WHERE accountId=? AND status='GUEST'`,
    [email, passwordHash, googleId, facebookId, accountId],
    conn,
  );
  await query(`UPDATE AuthToken SET revokedAt=NOW() WHERE accountId=? AND tokenType='CLAIM_GUEST' AND usedAt IS NULL AND revokedAt IS NULL`, [accountId], conn);
  await auditSystem(conn, { rule: 'GUEST_UPGRADE', action: 'GUEST_UPGRADED', entityType: 'ACCOUNT', entityId: accountId, newValue: { email } });
}

async function claimUrl(conn, accountId, email) {
  const hours = await getInt('GUEST_CLAIM_LINK_HOURS');
  const raw = await createAuthToken(conn, accountId, 'CLAIM_GUEST', hours * HOUR_MS, { keep: true, email });
  return `${config.appUrl}/claim-account?token=${raw}`;
}

export async function sendClaimEmail(conn, accountId, email) {
  const url = await claimUrl(conn, accountId, email);
  await enqueueEmail(conn, {
    dedupeKey: `CLAIM_GUEST:${sha256(url).slice(0, 16)}`,
    to: email,
    subject: 'Tạo mật khẩu để xem lại đơn hàng của bạn',
    body: `Bạn từng đặt hàng không cần tài khoản bằng email này. Mở liên kết để tạo mật khẩu, đơn cũ sẽ nằm trong tài khoản (hiệu lực ${await getInt('GUEST_CLAIM_LINK_HOURS')} giờ):\n${url}`,
  });
}

export async function guestClaimUrl(conn, customerId) {
  const [c] = await query('SELECT contactEmail FROM Customer WHERE customerId = ?', [customerId], conn);
  if (!c?.contactEmail) return null;
  const g = await findGuestByEmail(conn, c.contactEmail);
  return g?.customerId === customerId ? claimUrl(conn, g.accountId, c.contactEmail) : null;
}

export async function claimGuest(token, newPassword, { marketingEmail = false, ip } = {}) {
  const hash = await bcrypt.hash(newPassword, 10);
  await withTx(async (conn) => {
    const t = await consumeAuthToken(conn, token, 'CLAIM_GUEST');
    const [acc] = await query('SELECT status FROM Account WHERE accountId = ? FOR UPDATE', [t.accountId], conn);
    if (acc?.status !== ACCOUNT_STATUS.GUEST) throw badRequest('Liên kết không hợp lệ hoặc đã hết hạn', 'INVALID_TOKEN');
    await upgradeGuest(conn, t.accountId, { email: t.email, passwordHash: hash });
    await recordSignupConsents(conn, t.accountId, { marketingEmail, source: 'CLAIM', ip });
  });
}

const phoneForms = (phone) => {
  const e164 = toE164VN(phone);
  return e164 ? [e164, `0${e164.slice(3)}`] : [];
};

const openPhoneConflict = (conn, guestCustomerId, detail) =>
  raiseException(conn, { type: 'GUEST_PHONE_CONFLICT', refType: 'CUSTOMER', refId: guestCustomerId, detail, skipIfOpen: true });

export async function flagGuestPhoneConflict(conn, guestCustomerId, phone) {
  const forms = phoneForms(phone);
  if (!forms.length) return;
  const [other] = await query(
    `SELECT c.customerId FROM Customer c JOIN Account a ON a.accountId = c.accountId WHERE c.phone IN (?) AND a.status <> 'GUEST' AND c.customerId <> ? LIMIT 1`,
    [forms, guestCustomerId],
    conn,
  );
  if (other)
    await openPhoneConflict(
      conn,
      guestCustomerId,
      `SĐT ${forms[0]} của khách vãng lai trùng tài khoản đã đăng ký ${other.customerId}; chưa xác minh SĐT nên không gộp`,
    );
}

async function flagMemberPhoneConflict(conn, memberCustomerId, phone) {
  const forms = phoneForms(phone);
  if (!forms.length) return;
  const guests = await query(
    `SELECT c.customerId FROM Customer c JOIN Account a ON a.accountId = c.accountId WHERE c.phone IN (?) AND a.status = 'GUEST'`,
    [forms],
    conn,
  );
  for (const g of guests)
    await openPhoneConflict(
      conn,
      g.customerId,
      `Tài khoản đăng ký ${memberCustomerId} dùng SĐT ${forms[0]} trùng khách vãng lai; chưa xác minh SĐT nên không gộp`,
    );
}

export async function register({ email, password, fullName, phone }, { marketingEmail = false, ip } = {}) {
  email = normalizeEmail(email);
  const hash = await bcrypt.hash(password, 10);
  await withTx(async (conn) => {
    const guest = await findGuestByEmail(conn, email);
    if (guest) return sendClaimEmail(conn, guest.accountId, email);
    const accountId = uuid();
    try {
      await query(
        `INSERT INTO Account (accountId, email, passwordHash, role, status, termsAcceptedAt) VALUES (?,?,?,'CUSTOMER','UNVERIFIED',NOW())`,
        [accountId, email, hash],
        conn,
      );
    } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') throw conflict('Email đã được sử dụng', 'EMAIL_TAKEN');
      throw e;
    }
    const customerId = uuid();
    await query(
      `INSERT INTO Customer (customerId, accountId, fullName, phone) VALUES (?,?,?,?)`,
      [customerId, accountId, fullName.trim(), phone ?? null],
      conn,
    );
    if (phone) await flagMemberPhoneConflict(conn, customerId, phone);
    await recordSignupConsents(conn, accountId, { marketingEmail, source: 'REGISTER', ip });
    await sendVerifyEmail(conn, accountId, email, { fresh: true });
  });
}

export async function verifyEmail(token) {
  await withTx(async (conn) => {
    const t = await consumeAuthToken(conn, token, 'VERIFY_EMAIL');
    await query(`UPDATE Account SET status='ACTIVE', emailVerifiedAt=NOW() WHERE accountId=? AND status='UNVERIFIED'`, [t.accountId], conn);
  });
}

export async function resendVerification(email) {
  email = normalizeEmail(email);
  await withTx(async (conn) => {
    const [acc] = await query(`SELECT accountId, status FROM Account WHERE email=? FOR UPDATE`, [email], conn);
    if (!acc || acc.status !== ACCOUNT_STATUS.UNVERIFIED) return;
    const [last] = await query(
      `SELECT createdAt FROM AuthToken WHERE accountId=? AND tokenType='VERIFY_EMAIL' ORDER BY createdAt DESC LIMIT 1`,
      [acc.accountId],
      conn,
    );
    if (last && Date.now() - last.createdAt.getTime() < MINUTE_MS) throw tooMany('Vui lòng đợi 1 phút trước khi yêu cầu gửi lại', 'RESEND_TOO_SOON');
    await sendVerifyEmail(conn, acc.accountId, email);
  });
}

const ANY_IP = '*';
const EMAIL_FAIL_FACTOR = 4;

async function recordFailure(email, ip) {
  const [maxFails, lockMin] = [await getInt('MAX_LOGIN_FAILS'), await getInt('LOGIN_LOCK_MINUTES')];
  for (const [key, max] of [
    [ip, maxFails],
    [ANY_IP, maxFails * EMAIL_FAIL_FACTOR],
  ])
    await query(
      `INSERT INTO LoginAttempt (email, ipAddress, failedCount) VALUES (?,?,1)
       ON DUPLICATE KEY UPDATE
         lockedUntil = IF(failedCount + 1 >= ?, NOW() + INTERVAL ? MINUTE, lockedUntil),
         failedCount = IF(failedCount + 1 >= ?, 0, failedCount + 1)`,
      [email, key, max, lockMin, max],
    );
}

async function createSession(conn, account, { ip, userAgent }) {
  const sessionId = uuid();
  const ttlMs = account.role === ROLE.CUSTOMER ? (await getInt('CUSTOMER_SESSION_DAYS')) * DAY_MS : (await getInt('STAFF_SESSION_IDLE_MINUTES')) * MINUTE_MS;
  await query(
    `INSERT INTO UserSession (sessionId, accountId, ipAddress, userAgent, expiresAt) VALUES (?,?,?,?,?)`,
    [sessionId, account.accountId, ip?.slice(0, 45) ?? null, userAgent?.slice(0, 255) ?? null, new Date(Date.now() + ttlMs)],
    conn,
  );
  const token = jwt.sign({ sid: sessionId, sub: account.accountId }, config.jwtSecret);
  return { token, expiresAt: new Date(Date.now() + ttlMs) };
}

export async function login({ email, password, otp, ip, userAgent, cartSessionId }) {
  email = normalizeEmail(email);
  const attempts = await query(`SELECT lockedUntil FROM LoginAttempt WHERE email=? AND ipAddress IN (?,?)`, [email, ip, ANY_IP]);
  if (attempts.some((a) => a.lockedUntil && a.lockedUntil > new Date())) throw tooMany('Đăng nhập sai quá nhiều lần, vui lòng thử lại sau', 'LOGIN_LOCKED');

  const [acc] = await query(`SELECT * FROM Account WHERE email=? AND deletedAt IS NULL`, [email]);
  const ok = await bcrypt.compare(password, acc?.passwordHash || DUMMY_HASH);
  if (!acc || !acc.passwordHash || !ok) {
    await recordFailure(email, ip);
    throw unauthorized('Email hoặc mật khẩu không đúng', 'INVALID_CREDENTIALS');
  }
  if (acc.status === ACCOUNT_STATUS.UNVERIFIED) throw forbidden('Vui lòng xác thực email trước khi đăng nhập', 'EMAIL_NOT_VERIFIED');
  if (acc.status === ACCOUNT_STATUS.LOCKED) throw forbidden('Tài khoản đã bị khóa', 'ACCOUNT_LOCKED');
  if (acc.totpEnabledAt) {
    if (!otp) throw unauthorized('Cần mã xác thực 2 lớp', 'OTP_REQUIRED');
    if (!checkTotp(acc, otp)) {
      await recordFailure(email, ip);
      throw unauthorized('Mã xác thực không đúng', 'INVALID_OTP');
    }
  }

  return withTx(async (conn) => {
    await query(`DELETE FROM LoginAttempt WHERE email=? AND ipAddress=?`, [email, ip], conn);
    return startSession(conn, acc, { ip, userAgent, cartSessionId });
  });
}

export async function startSession(conn, acc, { ip, userAgent, cartSessionId }) {
  await query(`UPDATE Account SET lastLoginAt=NOW() WHERE accountId=?`, [acc.accountId], conn);
  const session = await createSession(conn, acc, { ip, userAgent });
  if (acc.role === ROLE.CUSTOMER) {
    const [c] = await query(`SELECT customerId FROM Customer WHERE accountId=?`, [acc.accountId], conn);
    await mergeGuestCart(conn, cartSessionId, c?.customerId);
  }
  return { ...session, role: acc.role };
}

export async function createSocialCustomer(conn, { idColumn, socialId, email, name, verified }) {
  const accountId = uuid();
  await query(
    `INSERT INTO Account (accountId, email, passwordHash, role, status, emailVerifiedAt, ${idColumn}, termsAcceptedAt) VALUES (?,?,NULL,'CUSTOMER',?,${verified ? 'NOW()' : 'NULL'},?,NOW())`,
    [accountId, email, verified ? ACCOUNT_STATUS.ACTIVE : ACCOUNT_STATUS.UNVERIFIED, socialId],
    conn,
  );
  await query('INSERT INTO Customer (customerId, accountId, fullName) VALUES (?,?,?)', [uuid(), accountId, (name || email.split('@')[0]).slice(0, 100)], conn);
  return accountId;
}

export const logout = (sessionId) => query(`UPDATE UserSession SET revokedAt=NOW() WHERE sessionId=? AND revokedAt IS NULL`, [sessionId]);

export async function forgotPassword(email) {
  email = normalizeEmail(email);
  await withTx(async (conn) => {
    const [acc] = await query(`SELECT accountId, status FROM Account WHERE email=? AND deletedAt IS NULL FOR UPDATE`, [email], conn);
    if (!acc || acc.status !== ACCOUNT_STATUS.ACTIVE) return;
    const mins = await getInt('RESET_LINK_MINUTES');
    const raw = await createAuthToken(conn, acc.accountId, 'RESET_PASSWORD', mins * MINUTE_MS);
    await enqueueEmail(conn, {
      dedupeKey: `RESET_PASSWORD:${sha256(raw).slice(0, 16)}`,
      to: email,
      subject: 'Đặt lại mật khẩu',
      body: `Mở liên kết để đặt lại mật khẩu (hiệu lực ${mins} phút, dùng một lần):\n${config.appUrl}/reset-password?token=${raw}`,
    });
  });
}

export async function resetPassword(token, newPassword) {
  const hash = await bcrypt.hash(newPassword, 10);
  await withTx(async (conn) => {
    const t = await consumeAuthToken(conn, token, 'RESET_PASSWORD');
    await query(`UPDATE Account SET passwordHash=? WHERE accountId=?`, [hash, t.accountId], conn);
    await revokeAllSessions(conn, t.accountId);
  });
}

export async function changePassword(user, { currentPassword, newPassword }) {
  const [acc] = await query('SELECT passwordHash FROM Account WHERE accountId=?', [user.accountId]);
  if (!acc?.passwordHash || !(await bcrypt.compare(currentPassword, acc.passwordHash))) throw badRequest('Mật khẩu hiện tại không đúng', 'WRONG_PASSWORD');
  if (currentPassword === newPassword) throw badRequest('Mật khẩu mới phải khác mật khẩu hiện tại', 'SAME_PASSWORD');
  const hash = await bcrypt.hash(newPassword, 10);
  await withTx(async (conn) => {
    await query('UPDATE Account SET passwordHash=? WHERE accountId=?', [hash, user.accountId], conn);
    await revokeAllSessions(conn, user.accountId);
  });
}

export async function setPassword(token, newPassword) {
  const hash = await bcrypt.hash(newPassword, 10);
  await withTx(async (conn) => {
    const t = await consumeAuthToken(conn, token, 'SET_PASSWORD');
    await query(`UPDATE Account SET passwordHash=? WHERE accountId=?`, [hash, t.accountId], conn);
  });
}

export const issueSetPasswordLink = async (conn, accountId, email, fullName) => {
  const hours = await getInt('SET_PASSWORD_LINK_HOURS');
  const raw = await createAuthToken(conn, accountId, 'SET_PASSWORD', hours * HOUR_MS, { fresh: true });
  await enqueueEmail(conn, {
    dedupeKey: `SET_PASSWORD:${sha256(raw).slice(0, 16)}`,
    to: email,
    subject: 'Đặt mật khẩu tài khoản nhân viên',
    body: `Xin chào ${fullName},\n\nMở liên kết để đặt mật khẩu (hiệu lực ${hours} giờ, dùng một lần):\n${config.appUrl}/set-password?token=${raw}`,
  });
};

export async function getMe(user) {
  const [acc] = await query(`SELECT accountId, email, role, status, emailVerifiedAt, createdAt, totpEnabledAt FROM Account WHERE accountId=?`, [
    user.accountId,
  ]);
  if (!acc) throw notFound();
  const { totpEnabledAt, ...account } = acc;
  const [profile] = user.customerId
    ? await query(`SELECT customerId, fullName, phone, dateOfBirth, gender FROM Customer WHERE customerId=?`, [user.customerId])
    : await query(`SELECT staffId, fullName, phone, position, jobRole FROM Staff WHERE staffId=?`, [user.staffId]);
  return { ...account, totpEnabled: !!totpEnabledAt, profile, permissions: [...user.perms].sort() };
}

export async function updateProfile(user, { fullName, phone, dateOfBirth, gender }) {
  if (!user.customerId) throw forbidden();
  await query(
    `UPDATE Customer SET fullName=COALESCE(?,fullName), phone=COALESCE(?,phone), dateOfBirth=COALESCE(?,dateOfBirth), gender=COALESCE(?,gender) WHERE customerId=?`,
    [fullName ?? null, phone ?? null, dateOfBirth ?? null, gender ?? null, user.customerId],
  );
  return getMe(user);
}

export async function createStaffAccount({ email, password, fullName, role = 'ADMIN', position = 'Quản trị viên' }) {
  const hash = await bcrypt.hash(password, 10);
  return withTx(async (conn) => {
    const accountId = uuid();
    await query(
      `INSERT INTO Account (accountId, email, passwordHash, role, status, emailVerifiedAt) VALUES (?,?,?,?, 'ACTIVE', NOW())`,
      [accountId, normalizeEmail(email), hash, role],
      conn,
    );
    const staffId = uuid();
    await query(`INSERT INTO Staff (staffId, accountId, fullName, position) VALUES (?,?,?,?)`, [staffId, accountId, fullName, position], conn);
    return { accountId, staffId };
  });
}
