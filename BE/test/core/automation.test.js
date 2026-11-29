import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, query, uuid, placeOrder, sepayHook, sepayPayload, mkEdition, newCustomer } from '../helpers.js';
import { invalidateParams } from '../../src/lib/params.js';
import { reconcileDaily } from '../../src/modules/reconcile/index.js';

const DEFAULTS = {
  RECONCILE_AUTO: '1',
  PAYMENT_AUTOASSIGN: '1',
  AUTOASSIGN_MAX_AMOUNT: '2000000',
};
const setParam = async (k, v) => {
  await query('UPDATE SystemParameter SET paramValue = ? WHERE paramKey = ?', [v, k]);
  invalidateParams();
};
const resetParams = async () => {
  for (const [k, v] of Object.entries(DEFAULTS)) await setParam(k, v);
};
const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

before(async () => {
  await setup();
  await resetParams();
});
after(async () => {
  await resetParams();
  await teardown();
});

test('T44 todo: chỉ ADMIN/STAFF, đủ nhóm, đếm đúng', async () => {
  assert.equal((await api('GET', '/api/admin/todo')).status, 401);
  const c = await newCustomer('todo');
  assert.equal((await api('GET', '/api/admin/todo', { token: c.token })).status, 403);
  const before = (await api('GET', '/api/admin/todo', { token: ctx.staffToken })).data;
  for (const k of ['exceptions', 'returns', 'refunds', 'packing', 'draftVouchers', 'lowStock', 'debtOverdue']) {
    assert.equal(typeof before[k].count, 'number', k);
    assert.ok(Array.isArray(before[k].items) && before[k].items.length <= 20, k);
  }
  await query(
    `INSERT INTO ExceptionItem (exceptionId, type, refType, refId, level, detail, dueAt, autoCloseAt) VALUES (?,?,?,?,?, 'todo test', NOW(), NOW() + INTERVAL 30 DAY)`,
    [uuid(), 'GHN_LOST', 'X', uuid(), null],
  );
  const after = (await api('GET', '/api/admin/todo', { token: ctx.adminToken })).data;
  assert.equal(after.exceptions.count, before.exceptions.count + 1);
  assert.ok(after.exceptions.items.every((i) => i.path.startsWith('/admin/exceptions/')));

  const ed = await mkEdition('Sách tồn thấp', 50000, 1);
  await query('UPDATE Inventory SET minStockLevel = 100000 WHERE editionId = ?', [ed]);
  const low = (await api('GET', '/api/admin/todo', { token: ctx.adminToken })).data.lowStock;
  assert.ok(low.count >= 1 && low.items.some((i) => i.id === ed));
});

test('T36 đối soát hằng ngày: đúng giờ, tạo ngoại lệ một lần dù chạy lại, tắt công tắc thì không chạy', async () => {
  const { order } = await placeOrder('SEPAY');
  await query(`UPDATE Orders SET paymentStatus = 'PAID' WHERE orderId = ?`, [order.orderId]);
  const at = new Date('2031-06-10T23:00:00Z');
  assert.equal((await reconcileDaily(new Date('2031-06-10T10:00:00Z'))).reason, 'NOT_HOUR');
  const r = await reconcileDaily(at);
  assert.equal(r.ran, true);
  assert.equal(r.day, '2031-06-10');
  const count = () =>
    query(`SELECT COUNT(*) AS n FROM ExceptionItem WHERE type = 'RECONCILE_MISMATCH' AND refId = ?`, [order.orderId]).then((x) => Number(x[0].n));
  assert.equal(await count(), 1);
  assert.equal((await reconcileDaily(at)).created, 0);
  assert.equal(await count(), 1);
  const [log] = await query(`SELECT 1 AS x FROM IntegrationLog WHERE endpoint = 'reconcile-daily' LIMIT 1`);
  assert.ok(log);

  await query(`UPDATE Orders SET paymentStatus = 'UNPAID' WHERE orderId = ?`, [order.orderId]);
  await setParam('RECONCILE_AUTO', '0');
  assert.deepEqual(await reconcileDaily(new Date('2031-06-11T23:00:00Z')), { ran: false, reason: 'OFF' });
  await resetParams();
});

const unknownHook = (order) => sepayHook(sepayPayload(order, { content: 'chuyen khoan khong ma' }));
const uniqueEdition = (n = 10) => mkEdition(`Sách giá lẻ ${uuid().slice(0, 4)}`, 100000 + Math.floor(Math.random() * 190000), n);

test('T37 tự gán: đúng một ứng viên thì tự xác nhận thanh toán, đóng ngoại lệ, audit hệ thống', async () => {
  const ed = await uniqueEdition();
  const { order } = await placeOrder('SEPAY', { editionId: ed });
  const r = await unknownHook(order);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const [o] = await query('SELECT orderStatus, paymentStatus FROM Orders WHERE orderId = ?', [order.orderId]);
  assert.equal(o.paymentStatus, 'PAID');
  const [e] = await query(`SELECT e.status FROM ExceptionItem e JOIN PaymentTransaction t ON t.transactionId = e.refId WHERE t.orderId = ?`, [order.orderId]);
  assert.equal(e.status, 'AUTO_RESOLVED');
  const [a] = await query(`SELECT actorId, newValue FROM AuditLog WHERE action = 'EXCEPTION_AUTOASSIGN' ORDER BY createdAt DESC LIMIT 1`);
  assert.equal(a.actorId, null);
  assert.equal(json(a.newValue).rule, 'PAYMENT_AUTOASSIGN');
});

test('T37 tự gán: hai ứng viên, công tắc tắt hoặc vượt hạn mức thì giữ cho người', async () => {
  const ed = await uniqueEdition();
  const a = await placeOrder('SEPAY', { editionId: ed });
  await placeOrder('SEPAY', { editionId: ed });
  assert.equal((await unknownHook(a.order)).status, 200);
  assert.equal((await query('SELECT paymentStatus FROM Orders WHERE orderId = ?', [a.order.orderId]))[0].paymentStatus, 'UNPAID');

  const ed2 = await uniqueEdition();
  const b = await placeOrder('SEPAY', { editionId: ed2 });
  await setParam('PAYMENT_AUTOASSIGN', '0');
  await unknownHook(b.order);
  assert.equal((await query('SELECT paymentStatus FROM Orders WHERE orderId = ?', [b.order.orderId]))[0].paymentStatus, 'UNPAID');
  await setParam('PAYMENT_AUTOASSIGN', '1');

  const ed3 = await uniqueEdition();
  const c = await placeOrder('SEPAY', { editionId: ed3 });
  await setParam('AUTOASSIGN_MAX_AMOUNT', '0');
  await unknownHook(c.order);
  assert.equal((await query('SELECT paymentStatus FROM Orders WHERE orderId = ?', [c.order.orderId]))[0].paymentStatus, 'UNPAID');
  const open = await query(
    `SELECT e.status FROM ExceptionItem e JOIN PaymentTransaction t ON t.transactionId = e.refId WHERE t.amount = ? AND e.type = 'UNKNOWN_SEPAY_TXN'`,
    [c.order.totalAmount],
  );
  assert.ok(open.length && open.every((x) => x.status === 'OPEN'));
  await resetParams();
});
