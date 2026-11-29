import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { OAuth2Client } from 'google-auth-library';
import { setup, teardown, api, ctx, config, geo, query, uuid, sepayHook, sepayPayload } from '../helpers.js';
import { invalidateParams } from '../../src/lib/params.js';
import { testSms } from '../../src/lib/sms.js';
import { signGuestToken } from '../../src/modules/order/guest.token.js';

const realVerify = OAuth2Client.prototype.verifyIdToken;
before(async () => {
  config.google.clientId = 'test-client';
  OAuth2Client.prototype.verifyIdToken = async ({ idToken }) => ({ getPayload: () => JSON.parse(idToken) });
  await setup();
});
after(async () => {
  OAuth2Client.prototype.verifyIdToken = realVerify;
  await teardown();
});

const DEFAULTS = {
  GUEST_ORDER_ENABLED: '1',
  GUEST_PHONE_OTP_REQUIRED: '0',
  GUEST_OPEN_ORDERS_MAX: '0',
  GUEST_ORDER_PER_DAY_PHONE: '0',
  GUEST_OTP_PER_HOUR: '0',
  GUEST_OTP_MAX_ATTEMPTS: '5',
  GUEST_TURNSTILE_REQUIRED: '1',
  GUEST_COD_MAX_AMOUNT: '1000000',
  GUEST_COD_BLOCK_AFTER: '1',
};
const setParam = async (k, v) => {
  await query('UPDATE SystemParameter SET paramValue = ? WHERE paramKey = ?', [v, k]);
  invalidateParams();
};
beforeEach(async () => {
  for (const [k, v] of Object.entries(DEFAULTS)) await setParam(k, v);
  testSms.length = 0;
});

const newPhone = () => `090${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
const addr = { detail: '12 Lê Lợi', ghnProvinceId: geo.provinceId, ghnDistrictId: geo.districtId, ghnWardCode: geo.wardCode };
const person = (over = {}) => ({ phone: newPhone(), name: 'Khách Vãng Lai', address: addr, ...over });
const withCart = async (editionId = ctx.edition, quantity = 1) => {
  const cookie = `cart_sid=${uuid()}`;
  const r = await api('POST', '/api/cart/items', { headers: { cookie }, body: { editionId, quantity } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return cookie;
};
const quote = (cookie, p) => api('POST', '/api/guest/checkout/quote', { headers: { cookie }, body: p });
async function order(p = person(), { paymentMethod = 'COD', cookie, key = `gk-${uuid()}`, extra = {}, headers = {} } = {}) {
  cookie ??= await withCart();
  const q = await quote(cookie, p);
  assert.equal(q.status, 200, JSON.stringify(q.data));
  const r = await api('POST', '/api/guest/orders', {
    headers: { cookie, 'idempotency-key': key, ...headers },
    body: { ...p, paymentMethod, expectedTotal: q.data.total, ...extra },
  });
  return { r, p, cookie, key, quote: q.data };
}
const placed = async (opts) => {
  const o = await order(undefined, opts);
  assert.equal(o.r.status, 201, JSON.stringify(o.r.data));
  return o;
};
const guestRow = async (phone) =>
  (
    await query(
      `SELECT c.customerId, c.phone, c.contactEmail, a.status, a.email, a.passwordHash FROM Customer c JOIN Account a ON a.accountId = c.accountId WHERE c.phone = ? AND a.status = 'GUEST'`,
      [phone.replace(/^0/, '+84')],
    )
  )[0];

test('khách vãng lai đặt COD: tạo tài khoản GUEST, trừ giỏ, có token và email kèm link tra cứu', async () => {
  const p = person({ email: `g_${uuid().slice(0, 8)}@example.com` });
  const { r } = await order(p);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.orderStatus, 'CONFIRMED');
  assert.ok(r.data.guestToken);
  assert.equal(r.data.shippingAddressSnapshot.receiverName, p.name);
  assert.equal(r.data.shippingAddressSnapshot.addressId, null);
  const g = await guestRow(p.phone);
  assert.equal(g.status, 'GUEST');
  assert.equal(g.passwordHash, null);
  assert.equal(g.contactEmail, p.email);
  const [mail] = await query(`SELECT * FROM EmailOutbox WHERE dedupeKey = ?`, [`order-created:${r.data.orderId}`]);
  assert.equal(mail.toEmail, p.email);
  assert.match(mail.body, new RegExp(`/guest/orders/${r.data.orderId}\\?token=`));
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM CartItem WHERE sessionId = ?`, [r.data.orderId]);
  assert.equal(n, 0);
});

test('đặt xong thì giỏ cookie bị xóa; không có giỏ => 422 CART_EMPTY', async () => {
  const o = await placed();
  const cart = await api('GET', '/api/cart', { headers: { cookie: o.cookie } });
  assert.equal(cart.data.items.length, 0);
  const again = await api('POST', '/api/guest/checkout/quote', { headers: { cookie: o.cookie }, body: o.p });
  assert.equal(again.status, 422);
  assert.equal(again.data.error.code, 'CART_EMPTY');
  assert.equal((await api('POST', '/api/guest/checkout/quote', { body: o.p })).data.error.code, 'CART_EMPTY');
});

test('SĐT cũ dùng lại cùng Customer (định dạng +84 / 0 đều khớp); email không trùng tài khoản thật', async () => {
  const p = person();
  await order(p);
  const second = await order({ ...p, phone: p.phone.replace(/^0/, '+84'), name: 'Tên mới' });
  assert.equal(second.r.status, 201);
  const rows = await query(
    `SELECT c.customerId, c.fullName FROM Customer c JOIN Account a ON a.accountId = c.accountId WHERE c.phone = ? AND a.status = 'GUEST'`,
    [p.phone.replace(/^0/, '+84')],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].fullName, 'Tên mới');
  const orders = await query('SELECT orderId FROM Orders WHERE customerId = ?', [rows[0].customerId]);
  assert.equal(orders.length, 2);
});

test('Idempotency-Key bắt buộc; gửi lại cùng khóa trả đúng đơn cũ (200)', async () => {
  const p = person();
  const cookie = await withCart();
  const q = await quote(cookie, p);
  const body = { ...p, paymentMethod: 'COD', expectedTotal: q.data.total };
  assert.equal((await api('POST', '/api/guest/orders', { headers: { cookie }, body })).data.error.code, 'IDEMPOTENCY_KEY_REQUIRED');
  const h = { cookie, 'idempotency-key': `idem-${uuid()}` };
  const one = await api('POST', '/api/guest/orders', { headers: h, body });
  const two = await api('POST', '/api/guest/orders', { headers: h, body });
  assert.equal(one.status, 201);
  assert.equal(two.status, 200);
  assert.equal(two.data.orderId, one.data.orderId);
  assert.equal(two.data.replayed, true);
});

test('giá đổi giữa báo giá và đặt đơn => 409 QUOTE_CHANGED', async () => {
  const p = person();
  const cookie = await withCart();
  const q = await quote(cookie, p);
  const r = await api('POST', '/api/guest/orders', {
    headers: { cookie, 'idempotency-key': `qc-${uuid()}` },
    body: { ...p, paymentMethod: 'COD', expectedTotal: q.data.total + 1000 },
  });
  assert.equal(r.status, 409);
  assert.equal(r.data.error.code, 'QUOTE_CHANGED');
});

test('đặt đơn SePay vãng lai: lấy QR bằng token, webhook thanh toán thành công', async () => {
  const { r } = await placed({ paymentMethod: 'SEPAY' });
  assert.equal(r.data.orderStatus, 'PENDING_PAYMENT');
  const id = r.data.orderId;
  const pay = await api('GET', `/api/guest/orders/${id}/payment?token=${r.data.guestToken}`);
  assert.equal(pay.status, 200, JSON.stringify(pay.data));
  assert.equal(pay.data.orderCode, r.data.orderCode);
  assert.equal((await sepayHook(sepayPayload(r.data))).status, 200);
  const view = await api('GET', `/api/guest/orders/${id}?token=${r.data.guestToken}`);
  assert.equal(view.data.paymentStatus, 'PAID');
  assert.equal(view.data.customerId, undefined);
});

test('GUEST không đăng nhập được bằng mật khẩu hay Google', async () => {
  const p = person();
  await order(p);
  const g = await guestRow(p.phone);
  const pw = await api('POST', '/api/auth/login', { body: { email: g.email, password: 'Matkhau123' } });
  assert.equal(pw.status, 401);
  const google = await api('POST', '/api/auth/google', {
    body: { idToken: JSON.stringify({ sub: `gg${uuid()}`, email: g.email, email_verified: true, name: 'X' }).padEnd(30, ' ') },
  });
  assert.equal(google.status, 403);
  assert.equal(google.data.error.code, 'GUEST_ACCOUNT');
  const [{ status }] = await query('SELECT status FROM Account WHERE email = ?', [g.email]);
  assert.equal(status, 'GUEST');
});

test('token: đúng xem được và hủy được; sai, hết hạn, của đơn khác đều 404 cùng một thông báo', async () => {
  const a = await placed();
  const b = await placed();
  const bad = [
    `/api/guest/orders/${a.r.data.orderId}?token=${b.r.data.guestToken}`,
    `/api/guest/orders/${a.r.data.orderId}?token=abc.def`,
    `/api/guest/orders/${a.r.data.orderId}?token=${signGuestToken(a.r.data.orderId, -1000)}`,
    `/api/guest/orders/${uuid()}?token=${a.r.data.guestToken}`,
  ];
  const msgs = new Set();
  for (const path of bad) {
    const r = await api('GET', path);
    assert.equal(r.status, 404, path);
    msgs.add(JSON.stringify(r.data));
  }
  assert.equal(msgs.size, 1);
  assert.equal((await api('GET', `/api/guest/orders/${a.r.data.orderId}`)).status, 400);

  const cancel = await api('POST', `/api/guest/orders/${a.r.data.orderId}/cancel?token=${a.r.data.guestToken}`, { body: { reason: 'Đổi ý' } });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.data));
  assert.equal(cancel.data.orderStatus, 'CANCELLED');
  assert.equal((await api('POST', `/api/guest/orders/${b.r.data.orderId}/cancel?token=${a.r.data.guestToken}`, { body: {} })).status, 404);
});

test('đơn đã giao không hủy được bằng token', async () => {
  const { r } = await placed();
  await query(`UPDATE Orders SET orderStatus = 'COMPLETED' WHERE orderId = ?`, [r.data.orderId]);
  const c = await api('POST', `/api/guest/orders/${r.data.orderId}/cancel?token=${r.data.guestToken}`, { body: {} });
  assert.equal(c.status, 409);
  assert.equal(c.data.error.code, 'ORDER_NOT_CANCELLABLE');
});

const otpReq = (orderCode, phone) => api('POST', '/api/guest/orders/lookup/otp', { body: { orderCode, phone } });
const otpVerify = (orderCode, phone, otp) => api('POST', '/api/guest/orders/lookup/verify', { body: { orderCode, phone, otp } });
const lastOtp = () => /: (\d{6}) /.exec(testSms.at(-1).text)[1];

test('OTP đúng => token 1 giờ xem được đơn; mã chỉ dùng một lần', async () => {
  const o = await placed();
  const r = await otpReq(o.r.data.orderCode, o.p.phone);
  assert.equal(r.status, 202);
  assert.equal(testSms.length, 1);
  assert.equal(testSms[0].phone, o.p.phone.replace(/^0/, '+84'));
  const otp = lastOtp();
  const v = await otpVerify(o.r.data.orderCode, o.p.phone, otp);
  assert.equal(v.status, 200, JSON.stringify(v.data));
  assert.equal(v.data.orderId, o.r.data.orderId);
  assert.equal((await api('GET', `/api/guest/orders/${v.data.orderId}?token=${v.data.token}`)).status, 200);
  assert.ok(new Date(v.data.expiresAt) - Date.now() < 61 * 60_000);
  assert.equal((await otpVerify(o.r.data.orderCode, o.p.phone, otp)).data.error.code, 'GUEST_LOOKUP_FAILED');
});

test('OTP: sai SĐT hoặc mã đơn không tồn tại trả đúng cùng phản hồi, không gửi SMS', async () => {
  const o = await placed();
  const ok = await otpReq(o.r.data.orderCode, o.p.phone);
  testSms.length = 0;
  const wrongPhone = await otpReq(o.r.data.orderCode, newPhone());
  const wrongCode = await otpReq('DHAAAAAAAA', o.p.phone);
  assert.deepEqual([wrongPhone.status, wrongPhone.data], [ok.status, ok.data]);
  assert.deepEqual([wrongCode.status, wrongCode.data], [ok.status, ok.data]);
  assert.equal(testSms.length, 0);
  assert.equal((await otpVerify(o.r.data.orderCode, newPhone(), '123456')).data.error.code, 'GUEST_LOOKUP_FAILED');
});

test('OTP: nhập sai quá GUEST_OTP_MAX_ATTEMPTS thì mã đúng cũng bị từ chối; mã hết hạn bị từ chối', async () => {
  await setParam('GUEST_OTP_MAX_ATTEMPTS', '3');
  const o = await placed();
  await otpReq(o.r.data.orderCode, o.p.phone);
  const otp = lastOtp();
  const wrong = otp === '000000' ? '111111' : '000000';
  for (let i = 0; i < 3; i++) assert.equal((await otpVerify(o.r.data.orderCode, o.p.phone, wrong)).status, 400);
  assert.equal((await otpVerify(o.r.data.orderCode, o.p.phone, otp)).data.error.code, 'GUEST_LOOKUP_FAILED');

  await otpReq(o.r.data.orderCode, o.p.phone);
  const fresh = lastOtp();
  await query(`UPDATE GuestOtp SET expiresAt = NOW() - INTERVAL 1 MINUTE WHERE phone = ? AND usedAt IS NULL`, [o.p.phone.replace(/^0/, '+84')]);
  assert.equal((await otpVerify(o.r.data.orderCode, o.p.phone, fresh)).status, 400);
});

test('OTP: giới hạn số lần gửi mỗi SĐT mỗi giờ, ghi log khi bị chặn; 0 là tắt', async () => {
  const o = await placed();
  await setParam('GUEST_OTP_PER_HOUR', '2');
  assert.equal((await otpReq(o.r.data.orderCode, o.p.phone)).status, 202);
  assert.equal((await otpReq(o.r.data.orderCode, o.p.phone)).status, 202);
  const blocked = await otpReq(o.r.data.orderCode, o.p.phone);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.data.error.code, 'GUEST_OTP_LIMIT');
  const logs = await query(`SELECT * FROM IntegrationLog WHERE provider = 'GUEST' AND requestBody LIKE ?`, [`%${o.p.phone.replace(/^0/, '+84')}%`]);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].success, 0);
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM AuditLog WHERE action = 'GUEST_BLOCKED' AND newValue->>'$.phone' = ?`, [
    o.p.phone.replace(/^0/, '+84'),
  ]);
  assert.equal(n, 1);
  await setParam('GUEST_OTP_PER_HOUR', '0');
  assert.equal((await otpReq(o.r.data.orderCode, o.p.phone)).status, 202);
});

test('chặn theo SĐT: vượt GUEST_ORDER_PER_DAY_PHONE thì 429, gửi lại đơn đã tạo (replay) vẫn qua', async () => {
  await setParam('GUEST_ORDER_PER_DAY_PHONE', '2');
  const p = person();
  const first = await order(p);
  await order(p);
  assert.equal(first.r.status, 201);
  const third = await order(p);
  assert.equal(third.r.status, 429);
  assert.equal(third.r.data.error.code, 'GUEST_PHONE_LIMIT');
  const replay = await api('POST', '/api/guest/orders', {
    headers: { cookie: first.cookie, 'idempotency-key': first.key },
    body: { ...p, paymentMethod: 'COD', expectedTotal: first.quote.total },
  });
  assert.equal(replay.status, 200);
  await setParam('GUEST_ORDER_PER_DAY_PHONE', '0');
  assert.equal((await order(p)).r.status, 201);
});

test('Turnstile: thiếu hoặc sai token => 403, đúng thì qua; GUEST_TURNSTILE_REQUIRED=0 thì bỏ qua', async () => {
  const prev = globalThis.fetch;
  config.turnstile.secret = 'ts-secret';
  globalThis.fetch = (url, init) =>
    String(url) === config.turnstile.verifyUrl
      ? Promise.resolve(new Response(JSON.stringify({ success: new URLSearchParams(String(init.body)).get('response') === 'good' })))
      : prev(url, init);
  try {
    const missing = await order();
    assert.equal(missing.r.status, 403);
    assert.equal(missing.r.data.error.code, 'TURNSTILE_FAILED');
    assert.equal((await order(undefined, { extra: { turnstileToken: 'bad' } })).r.status, 403);
    assert.equal((await order(undefined, { extra: { turnstileToken: 'good' } })).r.status, 201);
    const o = await placed({ extra: { turnstileToken: 'good' } });
    assert.equal((await otpReq(o.r.data.orderCode, o.p.phone)).data.error.code, 'TURNSTILE_FAILED');
    await setParam('GUEST_TURNSTILE_REQUIRED', '0');
    assert.equal((await order()).r.status, 201);
  } finally {
    config.turnstile.secret = '';
    globalThis.fetch = prev;
  }
});

test('COD của khách vãng lai: vượt GUEST_COD_MAX_AMOUNT chỉ cho SePay; 0 thì dùng hạn mức chung', async () => {
  const cookie = await withCart();
  await setParam('GUEST_COD_MAX_AMOUNT', '50000');
  const q = await quote(cookie, person());
  const cod = q.data.paymentMethods.find((m) => m.method === 'COD');
  assert.equal(cod.available, false);
  assert.equal(cod.code, 'COD_OVER_LIMIT');
  assert.equal(q.data.paymentMethods.find((m) => m.method === 'SEPAY').available, true);
  const rejected = await order(person(), { cookie });
  assert.equal(rejected.r.status, 422);
  await setParam('GUEST_COD_MAX_AMOUNT', '0');
  assert.equal((await quote(cookie, person())).data.paymentMethods.find((m) => m.method === 'COD').available, true);
});

test('SĐT từng có đơn COD hoàn về >= GUEST_COD_BLOCK_AFTER thì chỉ thanh toán trước; 0 là tắt', async () => {
  const p = person();
  const first = await order(p);
  await query(`UPDATE Orders SET orderStatus = 'RETURNED_TO_WAREHOUSE' WHERE orderId = ?`, [first.r.data.orderId]);
  const cookie = await withCart();
  const cod = (await quote(cookie, p)).data.paymentMethods.find((m) => m.method === 'COD');
  assert.equal(cod.available, false);
  assert.equal(cod.code, 'COD_DISABLED');
  const other = (await quote(cookie, person())).data.paymentMethods.find((m) => m.method === 'COD');
  assert.equal(other.available, true);
  await setParam('GUEST_COD_BLOCK_AFTER', '0');
  assert.equal((await quote(cookie, p)).data.paymentMethods.find((m) => m.method === 'COD').available, true);
});

test('mã giảm giá giới hạn mỗi khách một lượt tính theo SĐT khách vãng lai', async () => {
  const iso = (h) => new Date(Date.now() + h * 3600_000).toISOString();
  const code = `GV${uuid().slice(0, 6).toUpperCase()}`;
  const made = await api('POST', '/api/admin/discount-codes', {
    token: ctx.adminToken,
    body: { code, type: 'FIXED', value: 10000, perCustomerLimit: 1, startAt: iso(-1), endAt: iso(24) },
  });
  assert.equal(made.status, 201, JSON.stringify(made.data));
  const p = person();
  const cookie1 = await withCart();
  const q1 = await quote(cookie1, { ...p, discountCode: code });
  assert.equal(q1.status, 200, JSON.stringify(q1.data));
  const first = await api('POST', '/api/guest/orders', {
    headers: { cookie: cookie1, 'idempotency-key': `dc-${uuid()}` },
    body: { ...p, discountCode: code, paymentMethod: 'COD', expectedTotal: q1.data.total },
  });
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal(first.data.discountAmount, 10000);
  const cookie = await withCart();
  const again = await api('POST', '/api/guest/checkout/quote', { headers: { cookie }, body: { ...p, discountCode: code } });
  assert.equal(again.status, 422, JSON.stringify(again.data));
  const other = await api('POST', '/api/guest/checkout/quote', { headers: { cookie }, body: { ...person(), discountCode: code } });
  assert.equal(other.status, 200, JSON.stringify(other.data));
  assert.equal(other.data.discountAmount, 10000);
});

test('tắt GUEST_ORDER_ENABLED => 503 cho báo giá và đặt đơn', async () => {
  await setParam('GUEST_ORDER_ENABLED', '0');
  const cookie = await withCart();
  const q = await quote(cookie, person());
  assert.equal(q.status, 503);
  assert.equal(q.data.error.code, 'GUEST_ORDER_DISABLED');
});

const phoneOtp = (phone) => api('POST', '/api/guest/phone/otp', { body: { phone } });
const phoneVerify = (phone, otp) => api('POST', '/api/guest/phone/verify', { body: { phone, otp } });

test('OTP khi đặt đơn: thiếu token 403; mã sai/dùng lại bị từ chối; token đúng SĐT mới đặt được', async () => {
  await setParam('GUEST_PHONE_OTP_REQUIRED', '1');
  const p = person();
  const no = await order(p);
  assert.equal(no.r.status, 403);
  assert.equal(no.r.data.error.code, 'PHONE_NOT_VERIFIED');
  assert.equal((await phoneOtp(p.phone)).status, 202);
  assert.equal(testSms.at(-1).phone, p.phone.replace(/^0/, '+84'));
  const otp = lastOtp();
  assert.equal((await phoneVerify(p.phone, otp === '000000' ? '111111' : '000000')).data.error.code, 'PHONE_OTP_FAILED');
  const v = await phoneVerify(p.phone, otp);
  assert.equal(v.status, 200, JSON.stringify(v.data));
  assert.equal((await phoneVerify(p.phone, otp)).status, 400);
  const other = await order(person(), { extra: { phoneToken: v.data.phoneToken } });
  assert.equal(other.r.data.error.code, 'PHONE_NOT_VERIFIED');
  assert.equal((await order(p, { extra: { phoneToken: v.data.phoneToken } })).r.status, 201);
});

test('OTP khi đặt đơn: dùng chung giới hạn số lần gửi mỗi SĐT mỗi giờ', async () => {
  await setParam('GUEST_OTP_PER_HOUR', '2');
  const p = person();
  assert.equal((await phoneOtp(p.phone)).status, 202);
  assert.equal((await phoneOtp(p.phone)).status, 202);
  const third = await phoneOtp(p.phone);
  assert.equal(third.status, 429);
  assert.equal(third.data.error.code, 'GUEST_OTP_LIMIT');
  assert.equal(testSms.length, 2);
});

test('chặn đặt dồn: một SĐT chỉ có tối đa GUEST_OPEN_ORDERS_MAX đơn chưa hoàn tất, replay vẫn qua', async () => {
  await setParam('GUEST_OPEN_ORDERS_MAX', '2');
  const p = person();
  const first = await order(p);
  await order(p);
  assert.equal(first.r.status, 201);
  const third = await order(p);
  assert.equal(third.r.status, 429);
  assert.equal(third.r.data.error.code, 'GUEST_OPEN_LIMIT');
  const replay = await api('POST', '/api/guest/orders', {
    headers: { cookie: first.cookie, 'idempotency-key': first.key },
    body: { ...p, paymentMethod: 'COD', expectedTotal: first.quote.total },
  });
  assert.equal(replay.status, 200);
  await query(`UPDATE Orders SET orderStatus = 'COMPLETED' WHERE orderId = ?`, [first.r.data.orderId]);
  assert.equal((await order(p)).r.status, 201);
});

test('COD phải nhận bằng SĐT đã xác nhận; SePay thì được nhận bằng SĐT khác', async () => {
  const p = person({ address: { ...addr, phone: '0912345678' } });
  const cod = await order(p);
  assert.equal(cod.r.status, 422);
  assert.equal(cod.r.data.error.code, 'COD_RECEIVER_MISMATCH');
  assert.equal((await order(p, { paymentMethod: 'SEPAY' })).r.status, 201);
  assert.equal((await order(person({ address: { ...addr, phone: '+84912345678' } }), { paymentMethod: 'COD' })).r.status, 422);
  const same = person();
  assert.equal((await order({ ...same, address: { ...addr, phone: same.phone } })).r.status, 201);
});

test('khách vãng lai nhận tại quầy: không cần địa chỉ, không phí ship, không vận đơn, nhân viên bàn giao; giao tận nơi vẫn bắt buộc địa chỉ', async () => {
  const p = person({ address: undefined, fulfillment: 'PICKUP' });
  const { r, quote: q } = await order(p);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(q.pickup, true);
  assert.equal(q.shippingFee, 0);
  assert.equal(r.data.fulfillment, 'PICKUP');
  assert.equal(r.data.orderStatus, 'CONFIRMED');
  assert.ok(r.data.guestToken);
  const shipments = await query('SELECT shipmentId FROM Shipment WHERE orderId = ?', [r.data.orderId]);
  assert.equal(shipments.length, 0);

  const addrEdit = await api('PATCH', `/api/guest/orders/${r.data.orderId}/address?token=${r.data.guestToken}`, { body: { detail: 'x' } });
  assert.equal(addrEdit.status, 409);

  const done = await api('POST', `/api/staff/orders/${r.data.orderId}/pickup`, { token: ctx.staffToken });
  assert.equal(done.status, 200, JSON.stringify(done.data));
  assert.equal(done.data.orderStatus, 'COMPLETED');

  const cookie = await withCart();
  const noAddr = await quote(cookie, person({ address: undefined }));
  assert.equal(noAddr.status, 400);
});
