import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, placeOrder, orderRow, sepayHook, sepayPayload, query } from '../helpers.js';

before(setup);
after(teardown);

const admin = () => ({ token: ctx.adminToken });
const today = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

test('chỉ admin được đối soát', async () => {
  assert.equal((await api('GET', '/api/admin/reconcile/anomalies', { token: ctx.staffToken })).status, 403);
});

test('so khớp sao kê: khớp, lệch tiền, thiếu trong hệ thống; replay bù webhook bị mất', async () => {
  const paid = await placeOrder('SEPAY');
  const paidTxn = sepayPayload(paid.order);
  await sepayHook(paidTxn);
  const lost = await placeOrder('SEPAY');
  const lostTxn = sepayPayload(lost.order);
  const wrong = { ...paidTxn, id: paidTxn.id, transferAmount: paidTxn.transferAmount + 1000 };

  const body = (rows) => ({ body: { transactions: rows }, ...admin() });
  const ok = await api('POST', '/api/admin/reconcile/sepay/compare', body([paidTxn, lostTxn]));
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.matched, 1);
  assert.deepEqual(
    ok.data.missingInSystem.map((m) => m.id),
    [String(lostTxn.id)],
  );
  assert.equal(ok.data.missingInSystem[0].payload, undefined);

  const mismatch = await api('POST', '/api/admin/reconcile/sepay/compare', body([wrong]));
  assert.equal(mismatch.data.amountMismatch.length, 1);
  assert.equal(mismatch.data.amountMismatch[0].systemAmount, paidTxn.transferAmount);

  assert.equal((await orderRow(lost.order.orderId)).paymentStatus, 'UNPAID');
  const replay = await api('POST', '/api/admin/reconcile/sepay/replay', body([paidTxn, lostTxn]));
  assert.equal(replay.data.replayed, 1);
  assert.equal(replay.data.results[0].result, 'PAID');
  assert.equal((await orderRow(lost.order.orderId)).paymentStatus, 'PAID');

  const again = await api('POST', '/api/admin/reconcile/sepay/compare', body([paidTxn, lostTxn]));
  assert.equal(again.data.matched, 2);
  assert.equal(again.data.missingInSystem.length, 0);
  assert.equal((await api('POST', '/api/admin/reconcile/sepay/replay', body([paidTxn, lostTxn]))).data.replayed, 0);
});

test('tổng hợp theo ngày và phát hiện bất thường', async () => {
  const sum = await api('GET', `/api/admin/reconcile/summary?from=${today()}&to=${today()}`, admin());
  assert.equal(sum.status, 200);
  assert.ok(sum.data.groups.some((g) => g.source === 'ORDER' && g.state === 'APPLIED'));
  assert.equal(sum.data.received, sum.data.applied + sum.data.refundDue + sum.data.unmatched);

  const { order } = await placeOrder('SEPAY');
  await query(`UPDATE Orders SET paymentStatus = 'PAID' WHERE orderId = ?`, [order.orderId]);
  const stray = sepayPayload({ totalAmount: 12345, orderCode: 'KHONGCO' });
  await sepayHook(stray);

  const a = await api('GET', '/api/admin/reconcile/anomalies', admin());
  assert.equal(a.data.ok, false);
  assert.ok(a.data.orderMismatch.some((o) => o.orderId === order.orderId));
  assert.ok(a.data.unmatched.some((u) => u.providerTxnId === String(stray.id)));
  assert.deepEqual(Object.keys(a.data.counts).sort(), ['orderMismatch', 'unmatched']);
});
