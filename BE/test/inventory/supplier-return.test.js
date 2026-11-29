import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, rnd } from '../helpers.js';
import { isoDateVN } from '../../src/utils/date.js';

const staff = () => ({ token: ctx.staffToken });
let supplierId, edition;

const mkSupplier = async (tag) => {
  const r = await api('POST', '/api/suppliers', { ...staff(), body: { name: `NCC ${tag} ${rnd}`, phone: '0901234567', address: '1 Nguyễn Huệ, Q1' } });
  assert.equal(r.status, 201);
  return r.data.supplierId;
};
async function confirmed(sup, ed, { importDate = isoDateVN(), qty, unitCost }) {
  const r = await api('POST', '/api/import-vouchers', {
    ...staff(),
    body: { supplierId: sup, importDate, lines: [{ editionId: ed, quantity: qty, unitCost }] },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await api('POST', `/api/import-vouchers/${r.data.voucherId}/confirm`, { ...staff(), body: {} })).status, 200);
  return r.data.voucherId;
}
const draft = (body) => api('POST', '/api/supplier-returns', { ...staff(), body: { reason: 'Lỗi in', ...body } });
const confirm = (id) => api('POST', `/api/supplier-returns/${id}/confirm`, { ...staff(), body: {} });
const voucherRow = async (id) => (await query('SELECT * FROM ImportVoucher WHERE voucherId = ?', [id]))[0];
const onHand = async (ed) => (await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ?', [ed]))[0].qtyOnHand;

before(async () => {
  await setup();
  supplierId = await mkSupplier('trả hàng');
  edition = await mkEdition('Sách trả NCC', 100000, 0);
});
after(teardown);

test('trả hàng: trừ tồn, ghi nhật ký kho, trừ công nợ phiếu nhập cũ nhất trước, giá vốn giữ nguyên', async () => {
  const a = await confirmed(supplierId, edition, { importDate: '2026-01-01', qty: 10, unitCost: 50_000 });
  const b = await confirmed(supplierId, edition, { importDate: '2026-01-05', qty: 10, unitCost: 60_000 });
  const [{ costPrice }] = await query('SELECT costPrice FROM Edition WHERE editionId = ?', [edition]);
  assert.equal(Number(costPrice), 55_000);

  const d = await draft({ supplierId, lines: [{ editionId: edition, quantity: 4 }] });
  assert.equal(d.status, 201, JSON.stringify(d.data));
  assert.equal(d.data.totalAmount, 220_000);
  assert.equal(await onHand(edition), 20);

  const c = await confirm(d.data.returnId);
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal(c.data.creditApplied, 220_000);
  assert.equal(c.data.refundDue, 0);
  assert.equal(await onHand(edition), 16);
  assert.equal(Number((await voucherRow(a)).paidAmount), 220_000);
  assert.equal(Number((await voucherRow(b)).paidAmount), 0);
  const [{ costPrice: after }] = await query('SELECT costPrice FROM Edition WHERE editionId = ?', [edition]);
  assert.equal(Number(after), 55_000);

  const [m] = await query(`SELECT * FROM StockMovement WHERE referenceType = 'SUPPLIER_RETURN' AND referenceId = ?`, [d.data.returnId]);
  assert.equal(m.movementType, 'SUPPLIER_RETURN');
  assert.equal(m.quantity, -4);
  assert.equal(m.qtyAfter, 16);

  const detail = await api('GET', `/api/supplier-returns/${d.data.returnId}`, staff());
  assert.equal(detail.status, 200);
  assert.equal(detail.data.status, 'CONFIRMED');
  assert.equal(detail.data.credits.length, 1);
  const debts = await api('GET', `/api/suppliers/${supplierId}/debts`, staff());
  assert.equal(debts.data.owed, 500_000 + 600_000 - 220_000);
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM AuditLog WHERE entityType='SUPPLIER_RETURN' AND entityId=? AND action IN ('CREATE','CONFIRM')`, [
    d.data.returnId,
  ]);
  assert.equal(n, 2);
});

test('trừ nợ dồn sang phiếu kế tiếp khi phiếu cũ không đủ nợ; chỉ định voucherId thì chỉ trừ phiếu đó', async () => {
  const sup = await mkSupplier('dồn nợ');
  const ed = await mkEdition('Sách dồn nợ', 100000, 0);
  const a = await confirmed(sup, ed, { importDate: '2026-02-01', qty: 2, unitCost: 10_000 });
  const b = await confirmed(sup, ed, { importDate: '2026-02-02', qty: 8, unitCost: 10_000 });
  const d = await draft({ supplierId: sup, lines: [{ editionId: ed, quantity: 5, unitCost: 10_000 }] });
  const c = await confirm(d.data.returnId);
  assert.equal(c.data.creditApplied, 50_000);
  assert.equal(Number((await voucherRow(a)).paidAmount), 20_000);
  assert.equal(Number((await voucherRow(b)).paidAmount), 30_000);

  const d2 = await draft({ supplierId: sup, voucherId: b, lines: [{ editionId: ed, quantity: 1, unitCost: 10_000 }] });
  await confirm(d2.data.returnId);
  assert.equal(Number((await voucherRow(b)).paidAmount), 40_000);
});

test('hết nợ để trừ: phần dư ghi vào refundDue (NCC phải hoàn tiền)', async () => {
  const sup = await mkSupplier('hoàn tiền');
  const ed = await mkEdition('Sách hoàn tiền', 100000, 0);
  const v = await confirmed(sup, ed, { qty: 5, unitCost: 10_000 });
  const pay = await api('POST', `/api/suppliers/${sup}/payments`, { ...staff(), body: { voucherId: v, amount: 40_000 } });
  assert.equal(pay.status, 201);
  const d = await draft({ supplierId: sup, lines: [{ editionId: ed, quantity: 3, unitCost: 10_000 }] });
  const c = await confirm(d.data.returnId);
  assert.equal(c.data.creditApplied, 10_000);
  assert.equal(c.data.refundDue, 20_000);
  assert.equal(Number((await voucherRow(v)).paidAmount), 50_000);
  const list = await api('GET', `/api/suppliers/${sup}/payments`, staff());
  assert.equal(list.data.items.filter((p) => p.returnId === d.data.returnId).length, 1);
});

test('không đủ tồn khả dụng (tính cả số đang giữ cho đơn): 409, không đổi gì', async () => {
  const sup = await mkSupplier('thiếu tồn');
  const ed = await mkEdition('Sách thiếu tồn', 100000, 5);
  await query('UPDATE Inventory SET qtyReserved = 3 WHERE editionId = ?', [ed]);
  const d = await draft({ supplierId: sup, lines: [{ editionId: ed, quantity: 3, unitCost: 1000 }] });
  const c = await confirm(d.data.returnId);
  assert.equal(c.status, 409);
  assert.equal(c.data.error.code, 'INSUFFICIENT_STOCK');
  assert.equal(await onHand(ed), 5);
  assert.equal((await query('SELECT status FROM SupplierReturn WHERE returnId = ?', [d.data.returnId]))[0].status, 'DRAFT');
  assert.equal((await query(`SELECT COUNT(*) AS n FROM StockMovement WHERE referenceId = ?`, [d.data.returnId]))[0].n, 0);
});

test('trạng thái: hủy nháp được, xác nhận/hủy lại bị chặn', async () => {
  const sup = await mkSupplier('trạng thái');
  const ed = await mkEdition('Sách trạng thái', 100000, 10);
  const d1 = await draft({ supplierId: sup, lines: [{ editionId: ed, quantity: 1, unitCost: 1000 }] });
  const x = await api('POST', `/api/supplier-returns/${d1.data.returnId}/cancel`, { ...staff(), body: { reason: 'Nhập nhầm' } });
  assert.equal(x.status, 200);
  assert.equal((await confirm(d1.data.returnId)).data.error.code, 'RETURN_NOT_CONFIRMABLE');

  const d2 = await draft({ supplierId: sup, lines: [{ editionId: ed, quantity: 1, unitCost: 1000 }] });
  assert.equal((await confirm(d2.data.returnId)).status, 200);
  assert.equal((await confirm(d2.data.returnId)).status, 409);
  const again = await api('POST', `/api/supplier-returns/${d2.data.returnId}/cancel`, { ...staff(), body: {} });
  assert.equal(again.data.error.code, 'RETURN_NOT_CANCELLABLE');
  assert.equal(await onHand(ed), 9);

  const list = await api('GET', `/api/supplier-returns?supplierId=${sup}&status=CONFIRMED`, staff());
  assert.equal(list.data.items.length, 1);
});

test('kiểm tra đầu vào: phiếu nhập NCC khác, NCC/ấn bản không tồn tại, dòng trùng', async () => {
  const other = await mkSupplier('khác');
  const ed = await mkEdition('Sách đầu vào', 100000, 0);
  const v = await confirmed(supplierId, ed, { qty: 1, unitCost: 1000 });
  const bad = await draft({ supplierId: other, voucherId: v, lines: [{ editionId: ed, quantity: 1 }] });
  assert.equal(bad.status, 422);
  assert.equal(bad.data.error.code, 'VOUCHER_SUPPLIER_MISMATCH');
  const nosup = await draft({ supplierId: '00000000-0000-4000-8000-000000000001', lines: [{ editionId: ed, quantity: 1 }] });
  assert.equal(nosup.status, 404);
  const dup = await draft({
    supplierId,
    lines: [
      { editionId: ed, quantity: 1 },
      { editionId: ed, quantity: 1 },
    ],
  });
  assert.equal(dup.status, 422);
  assert.equal(dup.data.error.code, 'INVALID_LINES');
  assert.equal((await draft({ supplierId, lines: [] })).status, 400);
});

test('hoàn nhập cả phiếu nhập nhầm theo SKU: tồn về cũ, công nợ phiếu về 0 còn phải trả', async () => {
  const sup = await mkSupplier('hoàn nhập');
  const ed = await mkEdition('Sách hoàn nhập', 100000, 0);
  const [{ sku }] = await query('SELECT sku FROM Edition WHERE editionId = ?', [ed]);
  const before = await onHand(ed);
  const v = await confirmed(sup, ed, { qty: 6, unitCost: 20_000 });
  assert.equal(await onHand(ed), before + 6);
  const d = await draft({ supplierId: sup, voucherId: v, reason: 'Nhập nhầm', lines: [{ sku: sku.toLowerCase(), quantity: 6, unitCost: 20_000 }] });
  assert.equal(d.status, 201, JSON.stringify(d.data));
  const c = await confirm(d.data.returnId);
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal(c.data.creditApplied, 120_000);
  assert.equal(c.data.refundDue, 0);
  assert.equal(await onHand(ed), before);
  const row = await voucherRow(v);
  assert.equal(Number(row.paidAmount), Number(row.totalAmount));
});

test('trả hàng theo phiếu nhập: không vượt số đã nhận, không trả sách ngoài phiếu, tính cả phiếu trả nháp trước đó', async () => {
  const sup = await mkSupplier('giới hạn trả');
  const ed = await mkEdition('Sách giới hạn trả', 100000, 0);
  const other = await mkEdition('Sách ngoài phiếu', 100000, 5);
  const v = await confirmed(sup, ed, { qty: 5, unitCost: 20_000 });
  const line = (editionId, quantity) => ({ editionId, quantity, unitCost: 20_000 });

  const over = await draft({ supplierId: sup, voucherId: v, lines: [line(ed, 6)] });
  assert.equal(over.status, 422);
  assert.equal(over.data.error.code, 'INVALID_RETURN_LINES');
  const foreign = await draft({ supplierId: sup, voucherId: v, lines: [line(other, 1)] });
  assert.equal(foreign.status, 422);
  assert.equal(foreign.data.error.code, 'INVALID_RETURN_LINES');

  const first = await draft({ supplierId: sup, voucherId: v, lines: [line(ed, 3)] });
  assert.equal(first.status, 201, JSON.stringify(first.data));
  const again = await draft({ supplierId: sup, voucherId: v, lines: [line(ed, 3)] });
  assert.equal(again.status, 422, 'phiếu nháp trước đó đã chiếm 3 cuốn');
  assert.equal(again.data.error.code, 'INVALID_RETURN_LINES');
  const rest = await draft({ supplierId: sup, voucherId: v, lines: [line(ed, 2)] });
  assert.equal(rest.status, 201, JSON.stringify(rest.data));

  assert.equal((await api('POST', `/api/supplier-returns/${rest.data.returnId}/cancel`, { ...staff(), body: { reason: 'Hủy thử' } })).status, 200);
  const retry = await draft({ supplierId: sup, voucherId: v, lines: [line(ed, 2)] });
  assert.equal(retry.status, 201, 'phiếu đã hủy không còn chiếm số lượng');
});

test('trả hàng theo phiếu nhập: trừ đúng lô của phiếu đó, không trừ lô hết hạn sớm của NCC khác', async () => {
  const sup1 = await mkSupplier('lô A');
  const sup2 = await mkSupplier('lô B');
  const ed = await mkEdition('Sách trừ đúng lô', 100000, 0);
  const imp = async (sup, quantity, lotCode) => {
    const r = await api('POST', '/api/import-vouchers', {
      ...staff(),
      body: { supplierId: sup, importDate: isoDateVN(), confirm: true, lines: [{ editionId: ed, quantity, unitCost: 20_000, lotCode }] },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.voucherId;
  };
  const va = await imp(sup1, 10, `LA-${rnd}`);
  const vb = await imp(sup2, 6, `LB-${rnd}`);
  const remaining = async (v) => Number((await query('SELECT qtyRemaining FROM StockLot WHERE voucherId = ?', [v]))[0].qtyRemaining);

  const d = await draft({ supplierId: sup1, voucherId: va, lines: [{ editionId: ed, quantity: 4, unitCost: 20_000 }] });
  assert.equal(d.status, 201, JSON.stringify(d.data));
  assert.equal((await confirm(d.data.returnId)).status, 200);
  assert.equal(await remaining(va), 6, 'lô của phiếu bị trả giảm 4');
  assert.equal(await remaining(vb), 6, 'lô của NCC khác giữ nguyên');
  assert.equal(await onHand(ed), 12);
});

test('NCC hoàn tiền: ghi nhận từng đợt, không vượt phần còn phải thu, chỉ với phiếu đã xác nhận', async () => {
  const sup = await mkSupplier('hoàn tiền đợt');
  const ed = await mkEdition('Sách hoàn tiền đợt', 100000, 0);
  const v = await confirmed(sup, ed, { qty: 5, unitCost: 10_000 });
  assert.equal((await api('POST', `/api/suppliers/${sup}/payments`, { ...staff(), body: { voucherId: v, amount: 40_000 } })).status, 201);
  const d = await draft({ supplierId: sup, lines: [{ editionId: ed, quantity: 3, unitCost: 10_000 }] });
  const refund = (id, body) => api('POST', `/api/supplier-returns/${id}/refunds`, { ...staff(), body });

  const early = await refund(d.data.returnId, { amount: 1000 });
  assert.equal(early.status, 409);
  assert.equal(early.data.error.code, 'RETURN_NOT_CONFIRMED');

  const c = await confirm(d.data.returnId);
  assert.equal(c.data.refundDue, 20_000);
  const r1 = await refund(d.data.returnId, { amount: 5000, note: 'Chuyển khoản đợt 1' });
  assert.equal(r1.status, 201, JSON.stringify(r1.data));
  assert.equal(r1.data.outstanding, 15_000);
  const over = await refund(d.data.returnId, { amount: 20_000 });
  assert.equal(over.status, 422);
  assert.equal(over.data.error.code, 'REFUND_EXCEEDS_DUE');
  assert.equal((await refund(d.data.returnId, { amount: 15_000 })).status, 201);
  const done = await refund(d.data.returnId, { amount: 1 });
  assert.equal(done.status, 422);

  const detail = await api('GET', `/api/supplier-returns/${d.data.returnId}`, staff());
  assert.equal(detail.data.refundedAmount, 20_000);
  assert.equal(detail.data.refundOutstanding, 0);
  assert.equal(detail.data.refunds.length, 2);
});
