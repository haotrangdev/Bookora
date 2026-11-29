import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, newStaff } from '../helpers.js';

before(setup);
after(teardown);

const pos = (s, method, path, body) => api(method, `/api/staff/pos${path}`, { token: s.token, body });
const cashier = async (tag) => {
  const s = await newStaff(tag);
  await pos(s, 'POST', '/shifts/open', { openingCash: 100000 });
  return s;
};
const grant = (s, jobRole) => api('PUT', `/api/admin/staff/${s.staffId}/permissions`, { token: ctx.adminToken, body: { jobRole, grant: [], deny: [] } });

test('chia thanh toán: tổng phải khớp, ca tách theo phương thức, trả hàng chia tiền mặt theo tỷ lệ', async () => {
  const s = await cashier('split');
  const id = await mkEdition('Sách chia TT', 100000, 20);
  const lines = [{ editionId: id, quantity: 2 }];
  const bad = await pos(s, 'POST', '/sales', {
    lines,
    payments: [
      { method: 'CASH', amount: 50000 },
      { method: 'CARD', amount: 100000 },
    ],
  });
  assert.equal(bad.status, 422);
  assert.equal(bad.data.error.code, 'PAYMENT_MISMATCH');
  const both = await pos(s, 'POST', '/sales', { lines, paymentMethod: 'CASH', payments: [{ method: 'CASH', amount: 200000 }] });
  assert.equal(both.status, 400);
  const ok = await pos(s, 'POST', '/sales', {
    lines,
    payments: [
      { method: 'CASH', amount: 50000 },
      { method: 'CARD', amount: 150000 },
    ],
  });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(ok.data.paymentMethod, 'MIXED');
  assert.deepEqual(ok.data.payments, [
    { method: 'CARD', amount: 150000 },
    { method: 'CASH', amount: 50000 },
  ]);
  const cur = await pos(s, 'GET', '/shifts/current');
  assert.deepEqual(cur.data.totals, { sales: 1, cash: 50000, transfer: 0, card: 150000, refundCash: 0, refundTotal: 0 });
  const r1 = await pos(s, 'POST', `/sales/${ok.data.saleId}/return`, { reason: 'Trả 1 cuốn', lines: [{ editionId: id, quantity: 1 }] });
  assert.equal(r1.status, 200, JSON.stringify(r1.data));
  assert.equal(r1.data.returns[0].amount, 100000);
  assert.equal(r1.data.returns[0].cashAmount, 25000);
  const r2 = await pos(s, 'POST', `/sales/${ok.data.saleId}/return`, { reason: 'Trả nốt', lines: [{ editionId: id, quantity: 1 }] });
  assert.equal(r2.data.returns[1].cashAmount, 25000);
  const end = await pos(s, 'GET', '/shifts/current');
  assert.equal(end.data.totals.refundCash, 50000);
  assert.equal(end.data.totals.refundTotal, 200000);
  assert.equal(end.data.expectedCash, 100000);
});

test('hóa đơn một phương thức vẫn có một dòng thanh toán', async () => {
  const s = await cashier('single');
  const id = await mkEdition('Sách một TT', 70000, 10);
  const r = await pos(s, 'POST', '/sales', { lines: [{ editionId: id, quantity: 1 }], paymentMethod: 'TRANSFER' });
  assert.equal(r.status, 201);
  assert.deepEqual(r.data.payments, [{ method: 'TRANSFER', amount: 70000 }]);
});

test('giảm giá tay: cần quyền pos.discount, tối đa theo %, ghi lý do, hoàn tiền phân bổ theo giá sau giảm', async () => {
  const s = await cashier('disc');
  const id = await mkEdition('Sách giảm tay', 100000, 10);
  const body = { lines: [{ editionId: id, quantity: 2 }], paymentMethod: 'CASH', discount: { amount: 20000, reason: 'Khách quen' } };
  const denied = await pos(s, 'POST', '/sales', body);
  assert.equal(denied.status, 403);
  assert.equal(denied.data.error.code, 'PERMISSION_DENIED');
  assert.equal((await pos(s, 'GET', '/discount-policy')).status, 403);
  assert.equal((await grant(s, 'MANAGER')).status, 200);
  assert.equal((await pos(s, 'GET', '/discount-policy')).data.maxPercent, 10);
  const over = await pos(s, 'POST', '/sales', { ...body, discount: { amount: 20001, reason: 'Quá mức' } });
  assert.equal(over.status, 422);
  assert.equal(over.data.error.code, 'DISCOUNT_OVER_LIMIT');
  const noReason = await pos(s, 'POST', '/sales', { ...body, discount: { amount: 1000 } });
  assert.equal(noReason.status, 400);
  const ok = await pos(s, 'POST', '/sales', body);
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(ok.data.totalAmount, 180000);
  assert.equal(ok.data.manualDiscount, 20000);
  assert.equal(ok.data.discountAmount, 20000);
  assert.equal(ok.data.discountReason, 'Khách quen');
  const ret = await pos(s, 'POST', `/sales/${ok.data.saleId}/return`, { reason: 'Trả 1', lines: [{ editionId: id, quantity: 1 }] });
  assert.equal(ret.data.returns[0].amount, 90000);
});
