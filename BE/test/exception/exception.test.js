import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, placeOrder, sepayHook, sepayPayload, api, ctx, query, uuid } from '../helpers.js';
import { autoCloseExceptions } from '../../src/modules/exception/exception.service.js';

before(setup);
after(teardown);

test('giao dịch SePay lạ tạo ngoại lệ: admin xem, xử lý một lần; nhân viên bị chặn', async () => {
  const { order } = await placeOrder('SEPAY');
  await sepayHook(sepayPayload(order, { content: 'chuyen tien khong ma' }));
  const list = await api('GET', '/api/admin/exceptions?status=OPEN&type=UNKNOWN_SEPAY_TXN', { token: ctx.adminToken });
  assert.equal(list.status, 200);
  const ex = list.data.items[0];
  assert.ok(ex);
  assert.equal(ex.overdue, false);

  assert.equal((await api('GET', '/api/admin/exceptions', { token: ctx.staffToken })).status, 403);
  assert.equal((await api('POST', `/api/admin/exceptions/${ex.exceptionId}/resolve`, { token: ctx.adminToken, body: {} })).status, 400);
  const ok = await api('POST', `/api/admin/exceptions/${ex.exceptionId}/resolve`, {
    token: ctx.adminToken,
    body: { resolution: 'Đã liên hệ khách, hoàn tay' },
  });
  assert.equal(ok.status, 200);
  assert.equal((await api('POST', `/api/admin/exceptions/${ex.exceptionId}/resolve`, { token: ctx.adminToken, body: { resolution: 'lần hai' } })).status, 409);
  assert.equal((await api('POST', `/api/admin/exceptions/${uuid()}/resolve`, { token: ctx.adminToken, body: { resolution: 'không có' } })).status, 404);
  const [row] = await query('SELECT status, resolvedBy FROM ExceptionItem WHERE exceptionId = ?', [ex.exceptionId]);
  assert.equal(row.status, 'RESOLVED');
  assert.ok(row.resolvedBy);
});

test('job tự đóng: chỉ ngoại lệ quá autoCloseAt và chưa xử lý', async () => {
  const mk = (autoClose) => {
    const id = uuid();
    return query(
      `INSERT INTO ExceptionItem (exceptionId, type, detail, dueAt, autoCloseAt) VALUES (?, 'GHN_LOST', 'test', NOW() - INTERVAL 40 DAY, NOW() ${autoClose})`,
      [id],
    ).then(() => id);
  };
  const old = await mk('- INTERVAL 1 DAY'),
    fresh = await mk('+ INTERVAL 5 DAY');
  await autoCloseExceptions();
  const st = async (id) => (await query('SELECT status FROM ExceptionItem WHERE exceptionId = ?', [id]))[0].status;
  assert.equal(await st(old), 'AUTO_RESOLVED');
  assert.equal(await st(fresh), 'OPEN');
  const open = await api('GET', '/api/admin/exceptions?status=OPEN', { token: ctx.adminToken });
  assert.ok(open.data.items.some((i) => i.exceptionId === fresh && i.overdue === true));
});

const unknownTxn = async (amount) => {
  const p = sepayPayload({ totalAmount: amount }, { content: `chuyen tien khong ma ${uuid()}` });
  assert.equal((await sepayHook(p)).status, 200);
  const [t] = await query('SELECT transactionId FROM PaymentTransaction WHERE providerTxnId = ?', [String(p.id)]);
  const [e] = await query(`SELECT exceptionId FROM ExceptionItem WHERE refId = ?`, [t.transactionId]);
  return { ...t, ...e };
};
const admin = () => ({ token: ctx.adminToken });
const assign = (id, body) => api('POST', `/api/admin/exceptions/${id}/assign`, { ...admin(), body });

test('gán giao dịch lạ cho đơn: đúng số tiền thì xác nhận thanh toán, gán lần hai bị chặn', async () => {
  const { order } = await placeOrder('SEPAY');
  const { exceptionId } = await unknownTxn(order.totalAmount);
  const cand = await api('GET', `/api/admin/exceptions/${exceptionId}/candidates`, admin());
  assert.equal(cand.status, 200);
  assert.ok(cand.data.candidates.some((c) => c.type === 'ORDER' && c.refId === order.orderId && c.code === order.orderCode));
  assert.equal((await api('GET', `/api/admin/exceptions/${exceptionId}/candidates`, { token: ctx.staffToken })).status, 403);

  const ok = await assign(exceptionId, { type: 'ORDER', refId: order.orderId });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const [o] = await query('SELECT orderStatus, paymentStatus FROM Orders WHERE orderId = ?', [order.orderId]);
  assert.equal(o.paymentStatus, 'PAID');
  assert.equal(o.orderStatus, 'CONFIRMED');
  const [t] = await query('SELECT orderId, status FROM PaymentTransaction WHERE orderId = ?', [order.orderId]);
  assert.equal(t.status, 'SUCCESS');
  const [e] = await query('SELECT status, resolvedBy FROM ExceptionItem WHERE exceptionId = ?', [exceptionId]);
  assert.equal(e.status, 'RESOLVED');
  assert.ok(e.resolvedBy);
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM AuditLog WHERE action = 'EXCEPTION_ASSIGN' AND entityId = ?`, [exceptionId]);
  assert.equal(n, 1);
  assert.equal((await assign(exceptionId, { type: 'ORDER', refId: order.orderId })).status, 409);
});

test('gán sai số tiền hoặc sai loại bị từ chối, giao dịch vẫn chưa gán', async () => {
  const { order } = await placeOrder('SEPAY');
  const { exceptionId } = await unknownTxn(order.totalAmount + 1000);
  const bad = await assign(exceptionId, { type: 'ORDER', refId: order.orderId });
  assert.equal(bad.status, 422);
  assert.equal(bad.data.error.code, 'ASSIGN_NOT_CANDIDATE');
  assert.equal((await assign(exceptionId, { type: 'BLAH', refId: order.orderId })).status, 400);
  assert.equal((await assign(exceptionId, { type: 'ORDER', refId: 'x' })).status, 400);
  const [o] = await query('SELECT paymentStatus FROM Orders WHERE orderId = ?', [order.orderId]);
  assert.notEqual(o.paymentStatus, 'PAID');
  const [e] = await query('SELECT status FROM ExceptionItem WHERE exceptionId = ?', [exceptionId]);
  assert.equal(e.status, 'OPEN');
});

test('hoàn tiền giao dịch lạ: tạo Refund UNKNOWN_TXN, đóng ngoại lệ, không gán được nữa', async () => {
  const { order } = await placeOrder('SEPAY');
  const { exceptionId, transactionId } = await unknownTxn(order.totalAmount);
  assert.equal((await api('POST', `/api/admin/exceptions/${exceptionId}/refund`, { ...admin(), body: { accountNumber: 'abc' } })).status, 400);
  const ok = await api('POST', `/api/admin/exceptions/${exceptionId}/refund`, {
    ...admin(),
    body: { bankName: 'Vietcombank', accountNumber: '0123456789', accountHolderName: 'nguyen van a' },
  });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const [rf] = await query(
    'SELECT source, amount, status, transactionId, accountHolderName, (accountNumberEnc IS NOT NULL) AS hasAcc FROM Refund WHERE refundId = ?',
    [ok.data.refundId],
  );
  assert.equal(rf.source, 'UNKNOWN_TXN');
  assert.equal(Number(rf.amount), order.totalAmount);
  assert.equal(rf.transactionId, transactionId);
  assert.equal(rf.accountHolderName, 'NGUYEN VAN A');
  assert.equal(rf.hasAcc, 1);
  assert.equal((await api('POST', `/api/admin/exceptions/${exceptionId}/refund`, { ...admin(), body: {} })).status, 409);
  assert.equal((await assign(exceptionId, { type: 'ORDER', refId: order.orderId })).status, 409);
});
