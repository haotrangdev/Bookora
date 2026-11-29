import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, rnd, inv } from '../helpers.js';
import { runInventoryJobs } from '../../src/modules/inventory/inventory.jobs.js';
import { movedSince } from '../../src/modules/inventory/inventory.service.js';

const staff = () => ({ token: ctx.staffToken });
const today = new Date().toISOString().slice(0, 10);
let supplierId, otherSupplierId, edA, edB;

const mkSupplier = async (tag) => {
  const r = await api('POST', '/api/suppliers', { ...staff(), body: { name: `NCC ${tag} ${rnd}`, phone: '0901234567', address: '1 Lê Lợi', leadTimeDays: 3 } });
  assert.equal(r.status, 201);
  return r.data.supplierId;
};
const mkPo = async (sid, ed, quantity = 5) => {
  const r = await api('POST', '/api/purchase-orders', { ...staff(), body: { supplierId: sid, lines: [{ editionId: ed, quantity }] } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.purchaseOrderId;
};
const mkDraft = async (sid, ed, purchaseOrderId, quantity = 5) => {
  const r = await api('POST', '/api/import-vouchers', {
    ...staff(),
    body: { supplierId: sid, ...(purchaseOrderId ? { purchaseOrderId } : {}), importDate: today, lines: [{ editionId: ed, quantity, unitCost: 40_000 }] },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const po = async (id) => (await query('SELECT status, closedAt FROM PurchaseOrder WHERE purchaseOrderId = ?', [id]))[0];
const received = async (id) => Number((await query('SELECT SUM(qtyReceived) AS n FROM PurchaseOrderDetail WHERE purchaseOrderId = ?', [id]))[0].n);
const onHand = async (ed) => (await inv(ed)).qtyOnHand;

before(async () => {
  await setup();
  supplierId = await mkSupplier('A');
  otherSupplierId = await mkSupplier('B');
  edA = await mkEdition('Sách PO link A', 100000, 0);
  edB = await mkEdition('Sách PO link B', 100000, 0);
});
after(teardown);

test('hủy PO khi còn phiếu nhập nháp: bị chặn và báo mã phiếu; hủy nháp xong thì hủy PO được', async () => {
  const poId = await mkPo(supplierId, edA);
  const draft = await mkDraft(supplierId, edA, poId);
  const blocked = await api('POST', `/api/purchase-orders/${poId}/cancel`, { ...staff(), body: {} });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.error.code, 'PO_HAS_DRAFT_VOUCHERS');
  assert.ok(blocked.data.error.message.includes(draft.voucherCode));
  assert.equal((await po(poId)).status, 'OPEN');

  assert.equal((await api('POST', `/api/import-vouchers/${draft.voucherId}/cancel`, { ...staff(), body: {} })).status, 200);
  assert.equal((await api('POST', `/api/purchase-orders/${poId}/cancel`, { ...staff(), body: {} })).status, 200);
});

test('xác nhận phiếu nháp khi PO đã đóng: bị chặn, tồn và qtyReceived không đổi', async () => {
  const poId = await mkPo(supplierId, edA);
  const draft = await mkDraft(supplierId, edA, poId);
  await query(`UPDATE PurchaseOrder SET status = 'CANCELLED', closedAt = NOW() WHERE purchaseOrderId = ?`, [poId]);
  const before = await onHand(edA);
  const r = await api('POST', `/api/import-vouchers/${draft.voucherId}/confirm`, { ...staff(), body: {} });
  assert.equal(r.status, 409);
  assert.equal(r.data.error.code, 'PO_NOT_OPEN');
  assert.equal(await onHand(edA), before);
  assert.equal(await received(poId), 0);
  assert.equal((await query('SELECT status FROM ImportVoucher WHERE voucherId = ?', [draft.voucherId]))[0].status, 'DRAFT');
});

test('PATCH chỉ đổi purchaseOrderId vẫn kiểm tra PO: sai NCC, sai đầu sách bị chặn; PO hợp lệ thì gắn được', async () => {
  const poOther = await mkPo(otherSupplierId, edA);
  const poOwnB = await mkPo(supplierId, edB);
  const poOwn = await mkPo(supplierId, edA);
  const draft = await mkDraft(supplierId, edA, null);
  const patch = (body) => api('PATCH', `/api/import-vouchers/${draft.voucherId}`, { ...staff(), body });

  const wrongSupplier = await patch({ purchaseOrderId: poOther });
  assert.equal(wrongSupplier.status, 422);
  assert.equal(wrongSupplier.data.error.code, 'PO_SUPPLIER_MISMATCH');
  const wrongLine = await patch({ purchaseOrderId: poOwnB });
  assert.equal(wrongLine.status, 422);
  assert.equal(wrongLine.data.error.code, 'PO_LINE_MISMATCH');
  assert.equal((await query('SELECT purchaseOrderId FROM ImportVoucher WHERE voucherId = ?', [draft.voucherId]))[0].purchaseOrderId, null);

  assert.equal((await patch({ purchaseOrderId: poOwn })).status, 200);
  assert.equal((await query('SELECT purchaseOrderId FROM ImportVoucher WHERE voucherId = ?', [draft.voucherId]))[0].purchaseOrderId, poOwn);
});

test('job tự đóng PO quá hạn bỏ qua PO còn phiếu nháp, đóng lại khi hết nháp', async () => {
  const poId = await mkPo(supplierId, edA);
  const draft = await mkDraft(supplierId, edA, poId);
  await query(`UPDATE PurchaseOrder SET createdAt = NOW() - INTERVAL 400 DAY WHERE purchaseOrderId = ?`, [poId]);
  await runInventoryJobs();
  assert.equal((await po(poId)).status, 'OPEN');

  await api('POST', `/api/import-vouchers/${draft.voucherId}/cancel`, { ...staff(), body: {} });
  await runInventoryJobs();
  assert.equal((await po(poId)).status, 'AUTO_CLOSED');
});

test('xác nhận phiếu nháp sau khi NCC ngừng hợp tác: bị chặn, không nhập kho', async () => {
  const sid = await mkSupplier('C');
  const draft = await mkDraft(sid, edB, null);
  await query(`UPDATE Supplier SET status = 'INACTIVE' WHERE supplierId = ?`, [sid]);
  const before = await onHand(edB);
  const r = await api('POST', `/api/import-vouchers/${draft.voucherId}/confirm`, { ...staff(), body: {} });
  assert.equal(r.status, 422);
  assert.equal(r.data.error.code, 'SUPPLIER_INACTIVE');
  assert.equal(await onHand(edB), before);
});

test('kiểm hàng hoàn: hàng tốt và hỏng cùng mã kiểm, hỏng ghi WRITE_OFF, tồn chỉ cộng phần tốt', async () => {
  const ed = await mkEdition('Sách kiểm hoàn', 100000, 10);
  await query('UPDATE Inventory SET qtyPendingInspection = 3 WHERE editionId = ?', [ed]);
  const at = new Date(Date.now() - 60_000);
  const r = await api('POST', `/api/inventory/${ed}/inspections`, { ...staff(), body: { goodQty: 1, damagedQty: 2 } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.ok(r.data.inspectionId);
  assert.equal(r.data.qtyOnHand, 11);
  assert.equal(r.data.qtyPendingInspection, 0);

  const rows = await query(
    `SELECT movementType, quantity, qtyAfter, referenceType, referenceId FROM StockMovement WHERE editionId = ? AND referenceType = 'INSPECTION' ORDER BY movementType`,
    [ed],
  );
  assert.deepEqual(
    rows.map((m) => [m.movementType, m.quantity, m.qtyAfter, m.referenceType, m.referenceId]),
    [
      ['RESTORE', 1, 11, 'INSPECTION', r.data.inspectionId],
      ['WRITE_OFF', -2, 11, 'INSPECTION', r.data.inspectionId],
    ],
  );
  assert.equal(await movedSince(undefined, ed, at), 1, 'WRITE_OFF không tính vào chênh lệch kiểm kê');
  assert.equal((await inv(ed)).qtyOnHand, 11);
});

test('kiểm hàng hoàn: chỉ hỏng thì chỉ có WRITE_OFF, tồn giữ nguyên, vẫn chặn vượt số chờ kiểm', async () => {
  const ed = await mkEdition('Sách hỏng hết', 100000, 4);
  await query('UPDATE Inventory SET qtyPendingInspection = 2 WHERE editionId = ?', [ed]);
  const over = await api('POST', `/api/inventory/${ed}/inspections`, { ...staff(), body: { goodQty: 0, damagedQty: 3 } });
  assert.equal(over.status, 422);
  assert.equal(over.data.error.code, 'EXCEEDS_PENDING');

  const r = await api('POST', `/api/inventory/${ed}/inspections`, { ...staff(), body: { goodQty: 0, damagedQty: 2, reason: 'Ướt nước' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const rows = await query(`SELECT movementType, quantity, qtyAfter, reason FROM StockMovement WHERE editionId = ? AND referenceId = ?`, [
    ed,
    r.data.inspectionId,
  ]);
  assert.deepEqual(
    rows.map((m) => [m.movementType, m.quantity, m.qtyAfter, m.reason]),
    [['WRITE_OFF', -2, 4, 'Ướt nước']],
  );
  assert.equal((await inv(ed)).qtyOnHand, 4);
});

test('liên kết chứng từ: PO liệt kê phiếu nhập, phiếu nhập liệt kê phiếu trả NCC, biến động kho có mã chứng từ gốc', async () => {
  const sid = await mkSupplier('D');
  const ed = await mkEdition('Sách liên kết', 100000, 0);
  const poId = await mkPo(sid, ed, 5);
  const draft = await mkDraft(sid, ed, poId, 5);
  assert.equal((await api('POST', `/api/import-vouchers/${draft.voucherId}/confirm`, { ...staff(), body: {} })).status, 200);

  const sr = await api('POST', '/api/supplier-returns', {
    ...staff(),
    body: { supplierId: sid, voucherId: draft.voucherId, reason: 'Lỗi in', lines: [{ editionId: ed, quantity: 1, unitCost: 40_000 }] },
  });
  assert.equal(sr.status, 201, JSON.stringify(sr.data));
  assert.equal((await api('POST', `/api/supplier-returns/${sr.data.returnId}/confirm`, { ...staff(), body: {} })).status, 200);

  const poDetail = (await api('GET', `/api/purchase-orders/${poId}`, staff())).data;
  assert.deepEqual(
    poDetail.vouchers.map((v) => [v.voucherId, v.voucherCode, v.status]),
    [[draft.voucherId, draft.voucherCode, 'CONFIRMED']],
  );
  const voucher = (await api('GET', `/api/import-vouchers/${draft.voucherId}`, staff())).data;
  assert.equal(voucher.purchaseOrderId, poId);
  assert.deepEqual(
    voucher.supplierReturns.map((r) => [r.returnId, r.returnCode]),
    [[sr.data.returnId, sr.data.returnCode]],
  );

  const moves = (await api('GET', `/api/inventory/${ed}/movements`, staff())).data.items;
  const byType = Object.fromEntries(moves.map((m) => [m.movementType, m]));
  assert.deepEqual([byType.IMPORT.referenceType, byType.IMPORT.referenceCode], ['IMPORT_VOUCHER', draft.voucherCode]);
  assert.deepEqual([byType.SUPPLIER_RETURN.referenceType, byType.SUPPLIER_RETURN.referenceCode], ['SUPPLIER_RETURN', sr.data.returnCode]);
});
