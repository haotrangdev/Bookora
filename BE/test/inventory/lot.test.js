import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, rnd } from '../helpers.js';

const staff = () => ({ token: ctx.staffToken });
const day = (n) => new Date(Date.now() + n * 86400_000).toISOString().slice(0, 10);
const onHand = async (ed) => (await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ?', [ed]))[0].qtyOnHand;
const lot = async (code) => (await query('SELECT * FROM StockLot WHERE lotCode = ?', [code]))[0];
let ed, isbn, sup1, sup2;
const A = `LA-${rnd}`,
  B = `LB-${rnd}`;
const imp = (supplierId, line, extra = {}) =>
  api('POST', '/api/import-vouchers', {
    ...staff(),
    body: { supplierId, importDate: day(0), confirm: true, lines: [{ isbn, unitCost: 40000, ...line }], ...extra },
  });

before(async () => {
  await setup();
  ed = await mkEdition('Sách theo lô', 100000, 3);
  [{ isbn }] = await query('SELECT isbn FROM Edition WHERE editionId = ?', [ed]);
  const mk = async (n) =>
    (await api('POST', '/api/suppliers', { ...staff(), body: { name: `NCC lô ${n} ${rnd}`, phone: '0901234567', address: '1 Lê Lợi', leadTimeDays: 3 } })).data
      .supplierId;
  [sup1, sup2] = [await mk(1), await mk(2)];
});
after(teardown);

test('nhập có mã lô tạo lô gắn NCC và phiếu; không ghi mã lô thì lấy mã phiếu', async () => {
  const a = await imp(sup1, { quantity: 10, lotCode: A });
  assert.equal(a.status, 201, JSON.stringify(a.data));
  const b = await imp(sup2, { quantity: 6, lotCode: B });
  assert.equal(b.status, 201, JSON.stringify(b.data));
  const la = await lot(A);
  assert.equal(la.receivedQty, 10);
  assert.equal(la.qtyRemaining, 10);
  assert.equal(la.supplierId, sup1);
  assert.equal(la.voucherId, a.data.voucherId);
  const c = await imp(sup1, { quantity: 2 });
  const lc = (await query('SELECT * FROM StockLot WHERE voucherId = ?', [c.data.voucherId]))[0];
  assert.equal(lc.lotCode, c.data.voucherCode);
  const v = await api('GET', `/api/import-vouchers/${a.data.voucherId}`, staff());
  assert.equal(v.data.details[0].lotCode, A);
});

test('nhận thiếu thì lô theo số thực nhận', async () => {
  const d = await imp(sup1, { quantity: 5, lotCode: `P-${rnd}` }, { confirm: false });
  const detailId = (await api('GET', `/api/import-vouchers/${d.data.voucherId}`, staff())).data.details[0].detailId;
  const ok = await api('POST', `/api/import-vouchers/${d.data.voucherId}/confirm`, { ...staff(), body: { lines: [{ detailId, receivedQty: 4 }] } });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal((await lot(`P-${rnd}`)).receivedQty, 4);
});

test('trừ tồn bất kỳ (bán, xuất...) tự lấy lô nhập trước (FIFO)', async () => {
  await query('UPDATE StockLot SET receivedAt = ? WHERE lotCode = ?', [day(-3), A]);
  await query('UPDATE StockLot SET receivedAt = ? WHERE lotCode = ?', [day(-2), B]);
  assert.equal(await onHand(ed), 3 + 10 + 6 + 2 + 4);
  await query('UPDATE Inventory SET qtyOnHand = qtyOnHand - 11 WHERE editionId = ?', [ed]);
  assert.equal((await lot(A)).qtyRemaining, 2, 'lô A nhập trước bị trừ trước');
  assert.equal((await lot(B)).qtyRemaining, 6, 'lô B nhập sau giữ nguyên');
  const r = await api('POST', '/api/stock-issues', {
    ...staff(),
    body: { issueType: 'DISPOSAL', reasonCode: 'DAMAGED', note: 'Hỏng nước', lines: [{ isbn, quantity: 2 }] },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await lot(A)).qtyRemaining, 0);
  assert.equal((await lot(B)).qtyRemaining, 6);
});

test('tồn tăng không qua nhập (kiểm kê thừa) không tạo lô; phần chưa gắn lô hiển thị riêng', async () => {
  const before = await onHand(ed);
  const t = await api('POST', '/api/inventory/adjustments', { ...staff(), body: { reason: 'Kiểm kê thừa', lines: [{ isbn, actualQty: before + 3 }] } });
  assert.equal(t.status, 201);
  const inv = await api('GET', `/api/inventory/${ed}`, staff());
  const lots = inv.data.lots;
  assert.equal(
    inv.data.qtyInLots,
    lots.reduce((s, l) => s + l.qtyRemaining, 0),
  );
  assert.equal(inv.data.qtyNoLot, inv.data.qtyOnHand - inv.data.qtyInLots);
  assert.equal(inv.data.qtyNoLot, 3, '3 cuốn kiểm kê thừa (tồn đầu kỳ 3 cuốn đã bị trừ trước vì chưa gắn lô)');
  assert.ok(lots.every((l) => l.qtyRemaining > 0));
});

test('truy vết và bộ lọc: theo NCC, mã lô, trạng thái, ISBN', async () => {
  const by = (qs) => api('GET', `/api/lots?isbn=${isbn}&${qs}`, staff());
  assert.equal((await by(`supplierId=${sup2}`)).data.total, 1);
  assert.equal((await by(`supplierId=${sup1}`)).data.total, 3);
  const s = await by(`q=${A}`);
  assert.equal(s.data.total, 1);
  assert.equal(s.data.items[0].supplierName, `NCC lô 1 ${rnd}`);
  assert.equal((await by('status=DEPLETED')).data.items.map((l) => l.lotCode)[0], A);
  const one = await api('GET', `/api/lots/${s.data.items[0].lotId}`, staff());
  assert.equal(one.data.soldOrUsed, one.data.receivedQty - one.data.qtyRemaining);
  assert.equal((await api('GET', `/api/lots/${ctx.edition}`, staff())).status, 404);
});
