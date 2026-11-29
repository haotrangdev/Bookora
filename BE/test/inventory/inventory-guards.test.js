import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, rnd } from '../helpers.js';
import { isoDateVN } from '../../src/utils/date.js';

const staff = () => ({ token: ctx.staffToken });
const admin = () => ({ token: ctx.adminToken });
let supplierId;

const confirmedVoucher = async (ed, qty, unitCost) => {
  const r = await api('POST', '/api/import-vouchers', {
    ...staff(),
    body: { supplierId, importDate: isoDateVN(), lines: [{ editionId: ed, quantity: qty, unitCost }] },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await api('POST', `/api/import-vouchers/${r.data.voucherId}/confirm`, { ...staff(), body: {} })).status, 200);
  return r.data.voucherId;
};
const voucherRow = async (id) => (await query('SELECT * FROM ImportVoucher WHERE voucherId = ?', [id]))[0];

before(async () => {
  await setup();
  const r = await api('POST', '/api/suppliers', { ...staff(), body: { name: `NCC guard ${rnd}`, phone: '0901234567', address: '1 Lê Lợi' } });
  supplierId = r.data.supplierId;
});
after(teardown);

test('trả NCC theo phiếu nhập: giá mặc định là giá trên phiếu, không phải giá vốn bình quân', async () => {
  const ed = await mkEdition('Sách trả theo phiếu', 100000, 0);
  await confirmedVoucher(ed, 10, 50_000);
  const b = await confirmedVoucher(ed, 10, 60_000);
  const [{ costPrice }] = await query('SELECT costPrice FROM Edition WHERE editionId = ?', [ed]);
  assert.equal(Number(costPrice), 55_000);
  const d = await api('POST', '/api/supplier-returns', {
    ...staff(),
    body: { supplierId, voucherId: b, reason: 'Lỗi in', lines: [{ editionId: ed, quantity: 4 }] },
  });
  assert.equal(d.status, 201, JSON.stringify(d.data));
  assert.equal(d.data.totalAmount, 240_000);
  const c = await api('POST', `/api/supplier-returns/${d.data.returnId}/confirm`, { ...staff(), body: {} });
  assert.equal(c.data.creditApplied, 240_000);
  assert.equal(Number((await voucherRow(b)).paidAmount), 240_000);
});

test('điều chỉnh giá nhập: đổi công nợ phiếu (chỉ phần chưa trả NCC) và giá lô; không để tổng thấp hơn số đã trả', async () => {
  const ed = await mkEdition('Sách chỉnh giá', 100000, 0);
  const v = await confirmedVoucher(ed, 10, 50_000);
  const { details } = (await api('GET', `/api/import-vouchers/${v}`, staff())).data;
  const d = await api('POST', '/api/supplier-returns', {
    ...staff(),
    body: { supplierId, voucherId: v, reason: 'Lỗi in', lines: [{ editionId: ed, quantity: 4 }] },
  });
  assert.equal(d.data.totalAmount, 200_000);
  await api('POST', `/api/supplier-returns/${d.data.returnId}/confirm`, { ...staff(), body: {} });

  const adj = await api('POST', `/api/import-vouchers/${v}/cost-adjustments`, {
    ...admin(),
    body: { detailId: details[0].detailId, newUnitCost: 40_000, reason: 'NCC đổi hóa đơn' },
  });
  assert.equal(adj.status, 201, JSON.stringify(adj.data));
  assert.equal(adj.data.totalAmount, 440_000);
  const row = await voucherRow(v);
  assert.equal(Number(row.totalAmount) - Number(row.paidAmount), 240_000);
  const [lot] = await query('SELECT unitCost FROM StockLot WHERE voucherId = ?', [v]);
  assert.equal(Number(lot.unitCost), 40_000);

  const ed2 = await mkEdition('Sách chỉnh giá thấp', 100000, 0);
  const v2 = await confirmedVoucher(ed2, 5, 10_000);
  await query('UPDATE ImportVoucher SET paidAmount = 40000 WHERE voucherId = ?', [v2]);
  const det2 = (await api('GET', `/api/import-vouchers/${v2}`, staff())).data.details[0];
  const bad = await api('POST', `/api/import-vouchers/${v2}/cost-adjustments`, {
    ...admin(),
    body: { detailId: det2.detailId, newUnitCost: 5_000, reason: 'NCC giảm giá' },
  });
  assert.equal(bad.status, 422);
  assert.equal(bad.data.error.code, 'ADJUST_BELOW_PAID');
  assert.equal(Number((await voucherRow(v2)).totalAmount), 50_000);
});

test('vị trí ngừng sử dụng: không ngừng được khi còn hàng, và không nhận hàng nữa', async () => {
  const loc = `WL-${rnd}`;
  const created = await api('POST', '/api/locations', { ...staff(), body: { code: loc } });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const ed = await mkEdition('Sách vị trí ngừng', 100000, 5);
  const [{ isbn }] = await query('SELECT isbn FROM Edition WHERE editionId = ?', [ed]);
  const move = (body) => api('POST', '/api/locations/transfers', { ...staff(), body: { isbn, quantity: 2, ...body } });
  const off = () => api('PATCH', `/api/locations/${created.data.locationId}`, { ...staff(), body: { status: 'INACTIVE' } });
  assert.equal((await move({ toLocationCode: loc })).status, 201);
  const blocked = await off();
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.error.code, 'LOCATION_NOT_EMPTY');
  assert.equal((await move({ fromLocationCode: loc })).status, 201);
  assert.equal((await off()).status, 200);
  const r = await move({ toLocationCode: loc });
  assert.equal(r.status, 422);
  assert.equal(r.data.error.code, 'LOCATION_INACTIVE');
});

test('xuất kho thủ công khi bật duyệt: luôn lưu nháp, người tạo không có quyền duyệt thì không xác nhận được, admin duyệt xong mới trừ tồn', async () => {
  const { invalidateParams } = await import('../../src/lib/params.js');
  const setFlag = async (v) => {
    await query(`UPDATE SystemParameter SET paramValue = ? WHERE paramKey = 'STOCK_ISSUE_REQUIRE_APPROVAL'`, [v]);
    invalidateParams();
  };
  const ed = await mkEdition('Sách xuất duyệt', 100000, 5);
  const [{ isbn }] = await query('SELECT isbn FROM Edition WHERE editionId = ?', [ed]);
  const onHand = async () => (await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ?', [ed]))[0].qtyOnHand;
  await setFlag('1');
  try {
    const c = await api('POST', '/api/stock-issues', { ...staff(), body: { issueType: 'GIFT', lines: [{ isbn, quantity: 2 }] } });
    assert.equal(c.status, 201, JSON.stringify(c.data));
    assert.equal(c.data.status, 'DRAFT');
    assert.equal(await onHand(), 5);
    const denied = await api('POST', `/api/stock-issues/${c.data.issueId}/confirm`, { ...staff(), body: {} });
    assert.equal(denied.status, 403);
    assert.equal(denied.data.error.code, 'PERMISSION_DENIED');
    const ok = await api('POST', `/api/stock-issues/${c.data.issueId}/confirm`, { ...admin(), body: {} });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(await onHand(), 3);
  } finally {
    await setFlag('0');
  }
});
