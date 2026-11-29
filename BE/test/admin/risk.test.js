import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, resetGhn, api, ctx, newCustomer, query, uuid } from '../helpers.js';
import { randomOrderCode } from '../../src/utils/security.js';
import { invalidateParams } from '../../src/lib/params.js';
import { reviewRisk } from '../../src/modules/admin/index.js';

before(setup);
beforeEach(resetGhn);
after(teardown);

const admin = () => ({ token: ctx.adminToken });

async function param(key, value) {
  await query('UPDATE SystemParameter SET paramValue = ? WHERE paramKey = ?', [String(value), key]);
  invalidateParams();
}
const flag = async (c) => Boolean((await query('SELECT riskFlag FROM Customer WHERE customerId = ?', [c.customerId]))[0].riskFlag);
const audits = (c, action) => query('SELECT * FROM AuditLog WHERE entityType = ? AND entityId = ? AND action = ?', ['CUSTOMER', c.customerId, action]);

const insertOrder = (c, status = 'RETURNED_TO_WAREHOUSE', method = 'COD') => {
  const orderId = uuid();
  return query(
    `INSERT INTO Orders (orderId, orderCode, customerId, orderStatus, paymentStatus, shippingStatus, subtotal, totalAmount, paymentMethod, shippingAddressSnapshot)
     VALUES (?,?,?,?, 'UNPAID','RETURNED', 100000,100000,?,'{}')`,
    [orderId, randomOrderCode(), c.customerId, status, method],
  ).then(() => orderId);
};
const insertReturn = async (c, status) => {
  const orderId = await insertOrder(c, 'COMPLETED', 'SEPAY');
  await query(`INSERT INTO ReturnRequest (returnId, orderId, customerId, reason, status) VALUES (?,?,?, 'DEFECT', ?)`, [uuid(), orderId, c.customerId, status]);
};

test('job: đủ số đơn COD hoàn về thì gắn cờ một lần, ghi AuditLog hệ thống; chưa đủ thì không gắn', async () => {
  const few = await newCustomer('rk');
  await insertOrder(few);
  const many = await newCustomer('rk');
  await insertOrder(many);
  await insertOrder(many);
  await reviewRisk();
  assert.equal(await flag(few), false);
  assert.equal(await flag(many), true);
  const [log] = await audits(many, 'SET_RISK_FLAG');
  assert.equal(log.newValue.actor, 'SYSTEM');
  assert.equal(log.actorId, null);
  assert.match(log.reason, /2 đơn COD hoàn về/);
  await reviewRisk();
  assert.equal((await audits(many, 'SET_RISK_FLAG')).length, 1);
});

test('job: đơn COD hoàn do khách đổi trả (có ReturnRequest) không bị tính là từ chối nhận hàng', async () => {
  const c = await newCustomer('rk');
  for (let i = 0; i < 2; i++) {
    const id = await insertOrder(c);
    await query(`INSERT INTO ReturnRequest (returnId, orderId, customerId, reason, status) VALUES (?,?,?, 'DEFECT', 'COMPLETED')`, [uuid(), id, c.customerId]);
  }
  await reviewRisk();
  assert.equal(await flag(c), false);
});

test('job: quy tắc đổi trả nhiều, bỏ qua yêu cầu bị từ chối; 0 là tắt quy tắc', async () => {
  const a = await newCustomer('rk');
  await insertReturn(a, 'COMPLETED');
  await insertReturn(a, 'REJECTED');
  const b = await newCustomer('rk');
  await insertReturn(b, 'COMPLETED');
  await insertReturn(b, 'APPROVED');
  const off = await newCustomer('rk');
  await insertReturn(off, 'COMPLETED');
  await insertReturn(off, 'PENDING');
  try {
    await param('RISK_RETURN_REQUESTS_90D', 0);
    await reviewRisk();
    assert.equal(await flag(off), false);
    await param('RISK_RETURN_REQUESTS_90D', 2);
    await reviewRisk();
    assert.deepEqual([await flag(a), await flag(b), await flag(off)], [false, true, true]);
    assert.match((await audits(b, 'SET_RISK_FLAG'))[0].reason, /2 yêu cầu đổi trả/);
  } finally {
    await param('RISK_RETURN_REQUESTS_90D', 5);
  }
});

test('công tắc RISK_AUTO = 0: job không gắn cờ', async () => {
  const c = await newCustomer('rk');
  await insertOrder(c);
  await insertOrder(c);
  try {
    await param('RISK_AUTO', 0);
    assert.equal(await reviewRisk(), 0);
    assert.equal(await flag(c), false);
  } finally {
    await param('RISK_AUTO', 1);
  }
  await reviewRisk();
  assert.equal(await flag(c), true);
});

test('nhân viên đặt / gỡ cờ thủ công: cần quyền, ghi lý do; gỡ rồi job chỉ tính sự kiện mới', async () => {
  const c = await newCustomer('rk');
  const put = (body, token = ctx.adminToken) => api('PUT', `/api/admin/customers/${c.customerId}/risk`, { token, body });

  assert.equal((await put({ riskFlag: true, reason: 'Nghi lạm dụng mã' }, ctx.staffToken)).status, 403);
  assert.equal((await put({ riskFlag: true })).status, 400);
  assert.equal((await api('PUT', `/api/admin/customers/${uuid()}/risk`, { ...admin(), body: { riskFlag: true, reason: 'Không có khách' } })).status, 404);

  assert.equal((await put({ riskFlag: true, reason: 'Nghi lạm dụng mã' })).status, 200);
  assert.equal(await flag(c), true);
  assert.equal((await put({ riskFlag: true, reason: 'Nghi lạm dụng mã' })).data.error.code, 'RISK_FLAG_UNCHANGED');
  const list = await api('GET', '/api/admin/customers?risk=1', admin());
  assert.ok(list.data.items.some((x) => x.customerId === c.customerId));
  assert.equal((await api('GET', `/api/admin/customers/${c.customerId}`, admin())).data.riskFlag, 1);

  await insertOrder(c);
  await insertOrder(c);
  assert.equal((await put({ riskFlag: false, reason: 'Đã gọi xác minh' })).status, 200);
  assert.equal(await flag(c), false);
  assert.equal((await audits(c, 'CLEAR_RISK_FLAG')).length, 1);

  await reviewRisk();
  assert.equal(await flag(c), false);

  await query('UPDATE Customer SET riskReviewedAt = NOW() - INTERVAL 1 HOUR WHERE customerId = ?', [c.customerId]);
  await reviewRisk();
  assert.equal(await flag(c), true);
});

test('RISK_BLOCK_COD: cờ rủi ro chỉ chặn COD khi bật; thanh toán trực tuyến vẫn dùng được', async () => {
  const c = await newCustomer('rk');
  await api('POST', '/api/cart/items', { token: c.token, body: { editionId: ctx.edition, quantity: 1 } });
  await api('PUT', `/api/admin/customers/${c.customerId}/risk`, { ...admin(), body: { riskFlag: true, reason: 'Thử chặn COD' } });
  const quote = async () => (await api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId } })).data;
  const cod = (q) => q.paymentMethods.find((m) => m.method === 'COD');
  try {
    assert.equal(cod(await quote()).available, true);
    await param('RISK_BLOCK_COD', 1);
    const q = await quote();
    assert.deepEqual([cod(q).available, cod(q).code], [false, 'COD_DISABLED']);
    const o = await api('POST', '/api/orders', {
      token: c.token,
      headers: { 'idempotency-key': `k-${uuid()}` },
      body: { addressId: c.addressId, paymentMethod: 'COD', expectedTotal: q.total },
    });
    assert.equal(o.data.error.code, 'COD_DISABLED');
    assert.equal(q.paymentMethods.find((m) => m.method === 'SEPAY').available, true);
  } finally {
    await param('RISK_BLOCK_COD', 0);
  }
});

test('báo cáo tài khoản dùng chung SĐT / địa chỉ', async () => {
  const a = await newCustomer('sh');
  const b = await newCustomer('sh');
  const phone = `09${String(Date.now()).slice(-8)}`;
  const addr = `Số ${Date.now()} đường Chung`;
  await query('UPDATE Address SET phone = ? WHERE customerId IN (?, ?)', ['0900000000', a.customerId, b.customerId]);
  for (const c of [a, b]) {
    await query(`INSERT INTO Address (addressId, customerId, receiverName, phone, province, ward, detail) VALUES (?,?, 'X', ?, 'Hà Nội', 'Phường A', ?)`, [
      uuid(),
      c.customerId,
      phone,
      addr,
    ]);
  }
  for (const type of ['PHONE', 'ADDRESS']) {
    const r = await api('GET', `/api/admin/customers-shared-contacts?type=${type}`, admin());
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const g = r.data.items.find((i) => i.value === (type === 'PHONE' ? phone : addr.toLowerCase().concat(' | phường a | hà nội')));
    assert.ok(g, type);
    assert.deepEqual(g.customers.map((x) => x.customerId).sort(), [a.customerId, b.customerId].sort());
  }
  assert.equal((await api('GET', '/api/admin/customers-shared-contacts?minAccounts=1', admin())).status, 400);
});
