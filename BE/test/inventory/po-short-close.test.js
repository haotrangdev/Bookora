import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, rnd, newCustomer } from '../helpers.js';

const staff = () => ({ token: ctx.staffToken });
const today = new Date().toISOString().slice(0, 10);
let supplierId, edA, edB;

const mkPo = async () => {
  const r = await api('POST', '/api/purchase-orders', {
    ...staff(),
    body: {
      supplierId,
      lines: [
        { editionId: edA, quantity: 10 },
        { editionId: edB, quantity: 4 },
      ],
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.purchaseOrderId;
};
const receive = async (purchaseOrderId, lines) => {
  const d = await api('POST', '/api/import-vouchers', {
    ...staff(),
    body: { supplierId, purchaseOrderId, importDate: today, lines: lines.map(([editionId, quantity]) => ({ editionId, quantity, unitCost: 40_000 })) },
  });
  assert.equal(d.status, 201, JSON.stringify(d.data));
  const c = await api('POST', `/api/import-vouchers/${d.data.voucherId}/confirm`, { ...staff(), body: {} });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  return d.data;
};
const close = (id, body = { reason: 'NCC hết hàng, không giao nữa' }, token = ctx.staffToken) =>
  api('POST', `/api/purchase-orders/${id}/close`, { token, body });
const row = async (id) => (await query('SELECT status, closedAt, closeReason FROM PurchaseOrder WHERE purchaseOrderId = ?', [id]))[0];

before(async () => {
  await setup();
  const s = await api('POST', '/api/suppliers', { ...staff(), body: { name: `NCC đóng thiếu ${rnd}`, phone: '0901234567', address: '1 Lê Lợi' } });
  supplierId = s.data.supplierId;
  edA = await mkEdition('Sách đóng thiếu A', 100000, 0);
  edB = await mkEdition('Sách đóng thiếu B', 100000, 0);
});
after(teardown);

test('đóng thiếu: PO nhận một phần thì đóng được, ghi phần còn thiếu, không còn tính hàng đang đặt', async () => {
  const id = await mkPo();
  await receive(id, [[edA, 6]]);
  assert.equal((await row(id)).status, 'PARTIALLY_RECEIVED');

  const r = await close(id);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.status, 'SHORT_CLOSED');
  assert.equal(
    r.data.missing.reduce((n, m) => n + m.outstanding, 0),
    8,
  );
  const po = await row(id);
  assert.equal(po.status, 'SHORT_CLOSED');
  assert.ok(po.closedAt);
  assert.equal(po.closeReason, 'NCC hết hàng, không giao nữa');
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM AuditLog WHERE entityType = 'PURCHASE_ORDER' AND entityId = ? AND action = 'SHORT_CLOSE'`, [id]);
  assert.equal(n, 1);

  const again = await close(id);
  assert.equal(again.status, 409);
  assert.equal(again.data.error.code, 'PO_NOT_OPEN');
  const draft = await api('POST', '/api/import-vouchers', {
    ...staff(),
    body: { supplierId, purchaseOrderId: id, importDate: today, lines: [{ editionId: edA, quantity: 1, unitCost: 40_000 }] },
  });
  assert.equal(draft.status, 409);
  assert.equal(draft.data.error.code, 'PO_NOT_OPEN');
});

test('đóng thiếu bị chặn: PO chưa nhận gì, còn phiếu nháp, thiếu lý do, không đủ quyền', async () => {
  const fresh = await mkPo();
  const r = await close(fresh);
  assert.equal(r.status, 409);
  assert.equal(r.data.error.code, 'PO_NOTHING_RECEIVED');

  const id = await mkPo();
  await receive(id, [[edA, 3]]);
  const draft = await api('POST', '/api/import-vouchers', {
    ...staff(),
    body: { supplierId, purchaseOrderId: id, importDate: today, lines: [{ editionId: edA, quantity: 2, unitCost: 40_000 }] },
  });
  assert.equal(draft.status, 201);
  const blocked = await close(id);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.error.code, 'PO_HAS_DRAFT_VOUCHERS');
  await api('POST', `/api/import-vouchers/${draft.data.voucherId}/cancel`, { ...staff(), body: {} });

  assert.equal((await close(id, {})).status, 400);
  const customer = await newCustomer('poclose');
  assert.equal((await close(id, { reason: 'Thử đóng' }, customer.token)).status, 403);
  assert.equal((await close(id)).status, 200);
});
