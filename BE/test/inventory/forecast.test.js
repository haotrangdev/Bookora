import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, newCustomer, query, uuid, rnd } from '../helpers.js';
import { forecastReorder } from '../../src/modules/inventory/costing.js';

const base = { sold: 30, days: 30, leadTimeDays: 5, safetyStock: 2, horizonDays: 30 };
const forecast = (qs = '') => api('GET', `/api/inventory/forecast${qs}`, { token: ctx.staffToken });
const find = (r, ed) => r.data.items.find((i) => i.editionId === ed);
let supplierId;
const sell = (ed, qty) =>
  query(`INSERT INTO StockMovement (movementId, editionId, movementType, quantity, qtyAfter) VALUES (?,?, 'SALE', ?, 0)`, [uuid(), ed, -qty]);

before(async () => {
  await setup();
  const s = await api('POST', '/api/suppliers', {
    token: ctx.staffToken,
    body: { name: `NCC dự báo ${rnd}`, phone: '0901234567', address: '12 Lê Lợi, Q1', leadTimeDays: 5 },
  });
  assert.equal(s.status, 201);
  supplierId = s.data.supplierId;
});
after(teardown);

test('hàm thuần: gợi ý = nhu cầu (giao + chu kỳ) + tồn an toàn - vị thế; mức khẩn theo ngày tồn so với thời gian giao', () => {
  const r = forecastReorder({ ...base, qtyAvailable: 10 });
  assert.equal(r.avgDaily, 1);
  assert.equal(r.target, 37);
  assert.equal(r.suggestedQty, 27);
  assert.equal(r.reorderPoint, 7);
  assert.equal(r.daysOfCover, 10);
  assert.equal(r.urgency, 'OK');
  assert.equal(forecastReorder({ ...base, qtyAvailable: 3 }).urgency, 'CRITICAL');
  assert.equal(forecastReorder({ ...base, qtyAvailable: 6 }).urgency, 'SOON');
  assert.equal(forecastReorder({ ...base, qtyAvailable: 3, onOrder: 40 }).suggestedQty, 0, 'hàng đang đặt được trừ khỏi gợi ý');
  const none = forecastReorder({ ...base, sold: 0, qtyAvailable: 0 });
  assert.deepEqual([none.suggestedQty, none.daysOfCover, none.urgency], [0, null, 'OK'], 'không có doanh số thì không gợi ý');
});

test('API: cần quyền xem kho; ấn bản bán nhanh sắp hết xuất hiện CRITICAL kèm NCC, gom theo NCC; không bán thì không có', async () => {
  assert.equal((await api('GET', '/api/inventory/forecast')).status, 401);
  const c = await newCustomer('fc');
  assert.equal((await api('GET', '/api/inventory/forecast', { token: c.token })).status, 403);
  assert.equal((await forecast('?limit=0')).status, 400);

  const hot = await mkEdition('Sách bán chạy', 100000, 5);
  const cold = await mkEdition('Sách ế', 100000, 5);
  await query('UPDATE Inventory SET defaultSupplierId = ? WHERE editionId IN (?)', [supplierId, [hot, cold]]);
  await sell(hot, 60);

  const r = await forecast(`?supplierId=${supplierId}`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const item = find(r, hot);
  assert.ok(item, 'sách bán chạy có gợi ý');
  assert.equal(item.urgency, 'CRITICAL');
  assert.equal(item.suggestedQty, 67);
  assert.equal(item.supplierName, `NCC dự báo ${rnd}`);
  assert.equal(find(r, cold), undefined, 'không có doanh số thì không gợi ý');
  const g = r.data.bySupplier.find((x) => x.supplierId === supplierId);
  assert.ok(g && g.totalQty >= 67 && g.lines >= 1);
  assert.equal(r.data.items[0].urgency, 'CRITICAL');

  const wide = await forecast(`?supplierId=${supplierId}&horizonDays=60`);
  assert.equal(find(wide, hot).suggestedQty, 127, 'chu kỳ dài hơn => gợi ý nhiều hơn');
});

test('phiếu đặt NCC đang mở được trừ khỏi gợi ý; hủy phiếu thì gợi ý quay lại', async () => {
  const ed = await mkEdition('Sách đã đặt', 100000, 5);
  await query('UPDATE Inventory SET defaultSupplierId = ? WHERE editionId = ?', [supplierId, ed]);
  await sell(ed, 60);
  assert.ok(find(await forecast(`?supplierId=${supplierId}`), ed));
  const po = await api('POST', '/api/purchase-orders', { token: ctx.staffToken, body: { supplierId, lines: [{ editionId: ed, quantity: 70 }] } });
  assert.equal(po.status, 201, JSON.stringify(po.data));
  assert.equal(find(await forecast(`?supplierId=${supplierId}`), ed), undefined, '5 + 70 >= 72: đủ');
  const c = await api('POST', `/api/purchase-orders/${po.data.purchaseOrderId}/cancel`, { token: ctx.staffToken, body: { reason: 'test dự báo' } });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.ok(find(await forecast(`?supplierId=${supplierId}`), ed), 'phiếu hủy không còn tính là hàng đang đặt');
});
