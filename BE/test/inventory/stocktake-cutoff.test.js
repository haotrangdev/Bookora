import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, uuid, rnd } from '../helpers.js';

const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString();
const onHand = async (ed) => (await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ?', [ed]))[0].qtyOnHand;
const move = (ed, type, qty, qtyAfter, hAgo = 1) =>
  query(`INSERT INTO StockMovement (movementId, editionId, movementType, quantity, qtyAfter, createdAt) VALUES (?,?,?,?,?, NOW() - INTERVAL ? HOUR)`, [
    uuid(),
    ed,
    type,
    qty,
    qtyAfter,
    hAgo,
  ]);
const count = (ed, actualQty, countedAt) =>
  api('POST', '/api/inventory/adjustments', { token: ctx.staffToken, body: { reason: 'Kiểm kê định kỳ', countedAt, lines: [{ editionId: ed, actualQty }] } });
const mk = async (title, stock) => mkEdition(`${title} kk`, 100000, stock);

before(setup);
after(teardown);

test('đếm đủ rồi có hàng bán sau thời điểm đếm: không ghi đè, tồn giữ theo hệ thống', async () => {
  const ed = await mk('Bán giữa chừng', 47);
  await move(ed, 'SALE', -3, 47);
  const r = await count(ed, 50, hoursAgo(2));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.lines[0].diff, 0);
  assert.equal(r.data.lines[0].expectedAtCount, 50);
  assert.equal(r.data.lines[0].movedSince, -3);
  assert.equal(await onHand(ed), 47, 'không có countedAt thì sẽ bị kéo lại 50 (lỗi cần tránh)');
});

test('đếm thiếu 2 cuốn: chênh lệch -2 áp lên tồn hiện tại, ghi nhật ký biến động', async () => {
  const ed = await mk('Thiếu hàng', 47);
  await move(ed, 'SALE', -3, 47);
  const r = await count(ed, 48, hoursAgo(2));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.lines[0].diff, -2);
  assert.equal(await onHand(ed), 45);
  const mv = await query(`SELECT quantity, qtyAfter FROM StockMovement WHERE editionId = ? AND movementType = 'ADJUST'`, [ed]);
  assert.deepEqual([mv[0].quantity, mv[0].qtyAfter], [-2, 45]);
});

test('hàng nhập sau thời điểm đếm được tính; hàng trả về chờ kiểm (RETURN_TO_WAREHOUSE) không làm đổi tồn thực nên bỏ qua', async () => {
  const ed = await mk('Nhập và trả', 57);
  await move(ed, 'IMPORT', 10, 57);
  await move(ed, 'RETURN_TO_WAREHOUSE', 5, 57);
  const r = await count(ed, 47, hoursAgo(2));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.lines[0].movedSince, 10);
  assert.equal(r.data.lines[0].diff, 0);
  assert.equal(await onHand(ed), 57);
});

test('không có countedAt: đặt tồn đúng bằng số đếm như trước', async () => {
  const ed = await mk('Đếm tức thời', 20);
  const r = await count(ed, 18);
  assert.equal(r.status, 201);
  assert.equal(r.data.lines[0].diff, -2);
  assert.equal(r.data.lines[0].expectedAtCount, undefined);
  assert.equal(await onHand(ed), 18);
});

test('số đếm thấp hơn hàng đã xuất sau thời điểm đếm => tồn mới âm => chặn cả đợt; thời điểm đếm tương lai/quá cũ bị từ chối', async () => {
  const ed = await mk('Âm tồn', 0);
  await move(ed, 'SALE', -10, 0);
  const neg = await count(ed, 0, hoursAgo(2));
  assert.equal(neg.status, 409);
  assert.equal(neg.data.error.code, 'ADJUST_REJECTED');
  assert.equal(neg.data.error.details[0].code, 'NEGATIVE_AFTER');
  assert.equal(await onHand(ed), 0);

  const future = await count(ed, 0, new Date(Date.now() + 3600_000).toISOString());
  assert.equal(future.status, 422);
  assert.equal(future.data.error.code, 'INVALID_COUNTED_AT');
  const old = await count(ed, 0, hoursAgo(48));
  assert.equal(old.status, 422);
  assert.equal(old.data.error.code, 'INVALID_COUNTED_AT');
});

test('xác nhận phiếu nhập từng phần: trả chênh lệch với đơn đặt (còn thiếu), nhận nốt thì hết thiếu, nhận vượt thì cảnh báo', async () => {
  const sup = await api('POST', '/api/suppliers', {
    token: ctx.staffToken,
    body: { name: `NCC kk ${rnd}`, phone: '0901234567', address: '12 Lê Lợi, Q1', leadTimeDays: 3 },
  });
  const supplierId = sup.data.supplierId;
  const [a, b] = [await mk('Dòng A', 0), await mk('Dòng B', 0)];
  const po = await api('POST', '/api/purchase-orders', {
    token: ctx.staffToken,
    body: {
      supplierId,
      lines: [
        { editionId: a, quantity: 10 },
        { editionId: b, quantity: 5 },
      ],
    },
  });
  assert.equal(po.status, 201, JSON.stringify(po.data));
  const receive = async (lines, confirmLines) => {
    const v = await api('POST', '/api/import-vouchers', {
      token: ctx.staffToken,
      body: { supplierId, purchaseOrderId: po.data.purchaseOrderId, importDate: '2026-01-07', lines },
    });
    assert.equal(v.status, 201, JSON.stringify(v.data));
    const c = await api('POST', `/api/import-vouchers/${v.data.voucherId}/confirm`, {
      token: ctx.staffToken,
      body: confirmLines ? { lines: confirmLines } : {},
    });
    assert.equal(c.status, 200, JSON.stringify(c.data));
    return c.data;
  };
  const first = await receive([{ editionId: a, quantity: 6, unitCost: 50000 }]);
  assert.equal(first.purchaseOrder.status, 'PARTIALLY_RECEIVED');
  const la = first.purchaseOrder.lines.find((l) => l.ordered === 10);
  assert.deepEqual([la.received, la.outstanding, la.over], [6, 4, 0]);
  assert.equal(first.purchaseOrder.lines.find((l) => l.ordered === 5).outstanding, 5);
  assert.deepEqual(first.purchaseOrder.warnings, []);

  const second = await receive([
    { editionId: a, quantity: 6, unitCost: 50000 },
    { editionId: b, quantity: 5, unitCost: 40000 },
  ]);
  assert.equal(second.purchaseOrder.status, 'RECEIVED');
  const over = second.purchaseOrder.warnings.find((w) => w.code === 'OVER_RECEIVED');
  assert.ok(over && over.over === 2, JSON.stringify(second.purchaseOrder));
  const log = await query(`SELECT newValue FROM AuditLog WHERE entityType = 'IMPORT_VOUCHER' AND action = 'CONFIRM' ORDER BY createdAt DESC LIMIT 1`);
  assert.ok(log.length);
});
