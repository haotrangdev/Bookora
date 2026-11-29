import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { OAuth2Client } from 'google-auth-library';
import { setup, teardown, api, ctx, config, geo, query, uuid } from '../helpers.js';
import { invalidateParams } from '../../src/lib/params.js';

const realVerify = OAuth2Client.prototype.verifyIdToken;
let realFetch;
before(async () => {
  config.google.clientId = 'test-client';
  OAuth2Client.prototype.verifyIdToken = async ({ idToken }) => ({ getPayload: () => JSON.parse(idToken) });
  await setup();
  realFetch = globalThis.fetch;
  config.facebook.appId = 'test-app';
  config.facebook.appSecret = 'test-secret';
  globalThis.fetch = async (url, init) => {
    const u = new URL(String(url));
    if (u.origin !== new URL(config.facebook.graphUrl).origin) return realFetch(url, init);
    const respond = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const token = u.searchParams.get('input_token') ?? u.searchParams.get('access_token');
    const t = JSON.parse(token);
    if (u.pathname.endsWith('/debug_token')) return respond(200, { data: { is_valid: true, app_id: 'test-app', user_id: t.id } });
    return respond(200, { id: t.id, name: t.name, email: t.email });
  };
});
after(async () => {
  OAuth2Client.prototype.verifyIdToken = realVerify;
  globalThis.fetch = realFetch;
  await teardown();
});

const setParam = async (k, v) => {
  await query('UPDATE SystemParameter SET paramValue = ? WHERE paramKey = ?', [v, k]);
  invalidateParams();
};
beforeEach(async () => {
  for (const [k, v] of Object.entries({
    GUEST_ORDER_ENABLED: '1',
    GUEST_PHONE_OTP_REQUIRED: '0',
    GUEST_OPEN_ORDERS_MAX: '0',
    GUEST_UPGRADE_ENABLED: '1',
    GUEST_ORDER_PER_DAY_PHONE: '0',
    GUEST_TURNSTILE_REQUIRED: '0',
  }))
    await setParam(k, v);
});

const newPhone = () => `090${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
const e164 = (p) => p.replace(/^0/, '+84');
const newEmail = () => `gu_${uuid().slice(0, 8)}@example.com`;
const addr = { detail: '12 Lê Lợi', ghnProvinceId: geo.provinceId, ghnDistrictId: geo.districtId, ghnWardCode: geo.wardCode };
const PASS = 'Matkhau123';

async function guestOrder({ phone = newPhone(), email = newEmail() } = {}) {
  const cookie = `cart_sid=${uuid()}`;
  await api('POST', '/api/cart/items', { headers: { cookie }, body: { editionId: ctx.edition, quantity: 1 } });
  const p = { phone, email, name: 'Khách Cũ', address: addr };
  const q = await api('POST', '/api/guest/checkout/quote', { headers: { cookie }, body: p });
  const r = await api('POST', '/api/guest/orders', {
    headers: { cookie, 'idempotency-key': `gk-${uuid()}` },
    body: { ...p, paymentMethod: 'COD', expectedTotal: q.data.total },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { phone, email, orderId: r.data.orderId };
}
const accountOf = async (email) =>
  (await query(`SELECT a.*, c.customerId FROM Account a JOIN Customer c ON c.accountId = a.accountId WHERE a.email = ?`, [email]))[0];
const guestAccount = async (phone) =>
  (
    await query(`SELECT a.*, c.customerId FROM Account a JOIN Customer c ON c.accountId = a.accountId WHERE c.phone = ? AND a.status = 'GUEST'`, [e164(phone)])
  )[0];
const claimToken = async (email) => {
  const mails = await query(`SELECT body FROM EmailOutbox WHERE toEmail = ? AND body LIKE '%claim-account?token=%' ORDER BY createdAt DESC, emailId`, [email]);
  return mails.at(-1)?.body.match(/claim-account\?token=([a-f0-9]{64})/)?.[1];
};
const myOrders = async (token) => api('GET', '/api/orders', { headers: { authorization: `Bearer ${token}` } });
const login = (email, password = PASS) => api('POST', '/api/auth/login', { body: { email, password } });

test('email xác nhận đơn vãng lai có link tạo mật khẩu; đơn thứ hai không làm link cũ mất hiệu lực', async () => {
  const email = newEmail();
  const a = await guestOrder({ email });
  const first = await claimToken(email);
  assert.ok(first);
  await guestOrder({ phone: a.phone, email });
  const claim = await api('POST', '/api/auth/claim-account', { body: { token: first, password: PASS, acceptTerms: true } });
  assert.equal(claim.status, 200, JSON.stringify(claim.data));
});

test('claim: nâng cấp GUEST thành ACTIVE, đăng nhập được và thấy lại đơn cũ; token dùng một lần', async () => {
  const { phone, email, orderId } = await guestOrder();
  const before = await guestAccount(phone);
  const token = await claimToken(email);
  const body = { token, password: PASS, acceptTerms: true };
  assert.equal((await api('POST', '/api/auth/claim-account', { body: { ...body, acceptTerms: false } })).status, 400);
  assert.equal((await api('POST', '/api/auth/claim-account', { body })).status, 200);
  assert.equal((await api('POST', '/api/auth/claim-account', { body })).status, 400);
  const acc = await accountOf(email);
  assert.equal(acc.status, 'ACTIVE');
  assert.equal(acc.accountId, before.accountId);
  assert.equal(acc.customerId, before.customerId);
  assert.ok(acc.emailVerifiedAt);
  const l = await login(email);
  assert.equal(l.status, 200, JSON.stringify(l.data));
  const orders = await myOrders(l.data.token);
  assert.ok(JSON.stringify(orders.data).includes(orderId));
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM AuditLog WHERE action = 'GUEST_UPGRADED' AND entityId = ?`, [acc.accountId]);
  assert.equal(n, 1);
});

test('claim: token sai hoặc hết hạn bị từ chối, tài khoản vẫn GUEST', async () => {
  const { phone, email } = await guestOrder();
  const token = await claimToken(email);
  assert.equal((await api('POST', '/api/auth/claim-account', { body: { token: 'a'.repeat(64), password: PASS, acceptTerms: true } })).status, 400);
  await query(`UPDATE AuthToken SET expiresAt = NOW() - INTERVAL 1 MINUTE WHERE tokenType = 'CLAIM_GUEST' AND accountId = ?`, [
    (await guestAccount(phone)).accountId,
  ]);
  assert.equal((await api('POST', '/api/auth/claim-account', { body: { token, password: PASS, acceptTerms: true } })).status, 400);
  assert.equal((await guestAccount(phone)).status, 'GUEST');
});

test('đăng ký cùng email với GUEST: không tạo tài khoản mới, gửi link, claim xong thấy đơn cũ', async () => {
  const { phone, email, orderId } = await guestOrder();
  const before = await guestAccount(phone);
  const r = await api('POST', '/api/auth/register', { body: { email, password: PASS, fullName: 'Tên Mới', acceptTerms: true } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await accountOf(email)) ?? null, null);
  assert.equal((await guestAccount(phone)).status, 'GUEST');
  const token = await claimToken(email);
  assert.equal((await api('POST', '/api/auth/claim-account', { body: { token, password: PASS, acceptTerms: true } })).status, 200);
  const l = await login(email);
  assert.equal(l.status, 200);
  assert.ok(JSON.stringify((await myOrders(l.data.token)).data).includes(orderId));
  assert.equal((await accountOf(email)).customerId, before.customerId);
});

test('Google cùng email đã xác minh: nâng cấp GUEST, giữ đơn cũ; email chưa xác minh không nâng cấp', async () => {
  const { phone, email, orderId } = await guestOrder();
  const idToken = (o) => JSON.stringify({ sub: `gg${uuid()}`, email, email_verified: true, name: 'G', ...o }).padEnd(30, ' ');
  const bad = await api('POST', '/api/auth/google', { body: { idToken: idToken({ email_verified: false }) } });
  assert.equal(bad.status, 403);
  assert.equal((await guestAccount(phone)).status, 'GUEST');
  const ok = await api('POST', '/api/auth/google', { body: { idToken: idToken() } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const acc = await accountOf(email);
  assert.equal(acc.status, 'ACTIVE');
  assert.ok(acc.googleId);
  assert.ok(JSON.stringify((await myOrders(ok.data.token)).data).includes(orderId));
});

test('Facebook cùng email GUEST: không nâng cấp ngay (email Facebook chưa xác minh), gửi link claim', async () => {
  const { phone, email } = await guestOrder();
  const r = await api('POST', '/api/auth/facebook', { body: { accessToken: JSON.stringify({ id: `f${uuid()}`, email, name: 'F' }).padEnd(40, ' ') } });
  assert.equal(r.status, 403);
  assert.equal(r.data.error.code, 'EMAIL_NOT_VERIFIED');
  assert.equal((await guestAccount(phone)).status, 'GUEST');
  assert.ok(await claimToken(email));
});

test('SĐT trùng nhưng email khác: không gộp, tạo ngoại lệ GUEST_PHONE_CONFLICT một lần', async () => {
  const { phone } = await guestOrder();
  const guest = await guestAccount(phone);
  const email = newEmail();
  for (let i = 0; i < 2; i++) {
    const other = i ? newEmail() : email;
    const r = await api('POST', '/api/auth/register', { body: { email: other, password: PASS, fullName: 'Người Khác', phone, acceptTerms: true } });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  }
  assert.equal((await guestAccount(phone)).customerId, guest.customerId);
  assert.equal((await accountOf(email)).status, 'UNVERIFIED');
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM ExceptionItem WHERE type = 'GUEST_PHONE_CONFLICT' AND refId = ?`, [guest.customerId]);
  assert.equal(n, 1);
});

test('khách vãng lai mới trùng SĐT với tài khoản đã đăng ký: tạo GUEST riêng và ghi ngoại lệ', async () => {
  const phone = newPhone();
  const email = newEmail();
  await api('POST', '/api/auth/register', { body: { email, password: PASS, fullName: 'Thành Viên', phone, acceptTerms: true } });
  await guestOrder({ phone });
  const guest = await guestAccount(phone);
  assert.ok(guest);
  assert.notEqual(guest.customerId, (await accountOf(email)).customerId);
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM ExceptionItem WHERE type = 'GUEST_PHONE_CONFLICT' AND refId = ?`, [guest.customerId]);
  assert.equal(n, 1);
  await guestOrder({ phone });
  const [{ m }] = await query(`SELECT COUNT(*) AS m FROM ExceptionItem WHERE type = 'GUEST_PHONE_CONFLICT' AND refId = ?`, [guest.customerId]);
  assert.equal(m, 1);
});

test('email đã thuộc tài khoản thật: đăng ký trả EMAIL_TAKEN dù có GUEST cùng contactEmail; claim cũ bị chặn', async () => {
  const { phone, email } = await guestOrder();
  const token = await claimToken(email);
  const reg = await api('POST', '/api/auth/register', { body: { email: newEmail(), password: PASS, fullName: 'A', acceptTerms: true } });
  assert.equal(reg.status, 201);
  await query(`INSERT INTO Account (accountId, email, passwordHash, role, status) VALUES (?,?,'x','CUSTOMER','ACTIVE')`, [uuid(), email]);
  const claim = await api('POST', '/api/auth/claim-account', { body: { token, password: PASS, acceptTerms: true } });
  assert.equal(claim.status, 409);
  assert.equal(claim.data.error.code, 'EMAIL_TAKEN');
  assert.equal((await guestAccount(phone)).status, 'GUEST');
  const again = await api('POST', '/api/auth/register', { body: { email, password: PASS, fullName: 'A', acceptTerms: true } });
  assert.equal(again.status, 409);
});

test('tắt GUEST_UPGRADE_ENABLED: đăng ký và Google tạo tài khoản riêng, GUEST giữ nguyên, email đơn không có link claim', async () => {
  await setParam('GUEST_UPGRADE_ENABLED', '0');
  const a = await guestOrder();
  const [mail] = await query(`SELECT body FROM EmailOutbox WHERE toEmail = ? AND dedupeKey LIKE 'order-created:%'`, [a.email]);
  assert.doesNotMatch(mail.body, /claim-account/);
  const reg = await api('POST', '/api/auth/register', { body: { email: a.email, password: PASS, fullName: 'Riêng', acceptTerms: true } });
  assert.equal(reg.status, 201);
  assert.equal((await accountOf(a.email)).status, 'UNVERIFIED');
  assert.equal((await guestAccount(a.phone)).status, 'GUEST');
  const b = await guestOrder();
  const g = await api('POST', '/api/auth/google', {
    body: { idToken: JSON.stringify({ sub: `gg${uuid()}`, email: b.email, email_verified: true, name: 'G' }).padEnd(30, ' ') },
  });
  assert.equal(g.status, 200);
  assert.equal((await guestAccount(b.phone)).status, 'GUEST');
  assert.notEqual((await accountOf(b.email)).customerId, (await guestAccount(b.phone)).customerId);
});
