import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, rnd } from '../helpers.js';

let edition, supA, supB;
const staff = () => ({ token: ctx.staffToken });
const mkSupplier = async (extra = {}) => {
  const r = await api('POST', '/api/suppliers', {
    ...staff(),
    body: { name: `NCC giá ${rnd}${Math.random()}`, phone: '0901234567', address: '1 Nguyễn Huệ', ...extra },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.supplierId;
};
const preview = (supplierId, line) =>
  api('POST', '/api/import-vouchers/preview', { ...staff(), body: { supplierId, lines: [{ editionId: edition, quantity: 5, ...line }] } });

before(async () => {
  await setup();
  edition = await mkEdition('Sách bảng giá NCC', 100000, 0);
  supA = await mkSupplier({ defaultDiscountPct: 60 });
  supB = await mkSupplier();
});
after(teardown);

test('giá nhập: tự điền từ chiết khấu mặc định, giá riêng của ấn bản, rồi dòng nhập tay thắng', async () => {
  const d = await preview(supA, {});
  assert.equal(d.status, 200, JSON.stringify(d.data));
  assert.equal(d.data.valid[0].unitCost, 40000);

  assert.equal((await api('PUT', `/api/suppliers/${supA}/editions/${edition}`, { ...staff(), body: { discountPct: 70 } })).status, 200);
  assert.equal((await preview(supA, {})).data.valid[0].unitCost, 30000);

  assert.equal((await api('PUT', `/api/suppliers/${supA}/editions/${edition}`, { ...staff(), body: { unitCost: 25000 } })).status, 200);
  assert.equal((await preview(supA, {})).data.valid[0].unitCost, 25000);
  assert.equal((await preview(supA, { discountPercent: 50 })).data.valid[0].unitCost, 50000);
  assert.equal((await preview(supA, { unitCost: 12345 })).data.valid[0].unitCost, 12345);
});

test('NCC không có giá hay chiết khấu thì dòng thiếu giá bị báo lỗi, không tính nhầm giá bìa', async () => {
  const r = await preview(supB, {});
  assert.equal(r.status, 200);
  assert.equal(r.data.valid.length, 0);
  assert.equal(r.data.errors[0].code, 'INVALID_COST');
  const draft = await api('POST', '/api/import-vouchers', {
    ...staff(),
    body: { supplierId: supB, importDate: '2026-01-01', lines: [{ editionId: edition, quantity: 1 }] },
  });
  assert.equal(draft.status, 422);
});

test('so sánh giá giữa các NCC của một ấn bản, sắp từ rẻ đến đắt', async () => {
  assert.equal((await api('PUT', `/api/suppliers/${supB}/editions/${edition}`, { ...staff(), body: { discountPct: 55 } })).status, 200);
  const r = await api('GET', `/api/suppliers/by-edition/${edition}`, staff());
  assert.equal(r.status, 200);
  assert.deepEqual(
    r.data.map((x) => x.supplierId),
    [supA, supB],
  );
  assert.deepEqual(
    r.data.map((x) => x.agreedCost),
    [25000, 45000],
  );
  const list = await api('GET', `/api/suppliers/${supB}/editions`, staff());
  assert.equal(list.data.items[0].editionId, edition);
});

test('xác nhận dữ liệu: chiết khấu ngoài 0-100 bị từ chối; xóa NCC đã có bảng giá chỉ chuyển ngừng hợp tác', async () => {
  assert.equal((await api('PUT', `/api/suppliers/${supB}/editions/${edition}`, { ...staff(), body: { discountPct: 120 } })).status, 400);
  assert.equal((await api('PUT', `/api/suppliers/${supB}/editions/${edition}`, { ...staff(), body: {} })).status, 400);
  assert.equal((await api('PATCH', `/api/suppliers/${supB}`, { ...staff(), body: { defaultDiscountPct: -1 } })).status, 400);
  const del = await api('DELETE', `/api/suppliers/${supB}`, staff());
  assert.equal(del.data.deleted, false);
  assert.equal((await query('SELECT status FROM Supplier WHERE supplierId = ?', [supB]))[0].status, 'INACTIVE');
  assert.equal((await api('DELETE', `/api/suppliers/${supA}/editions/${edition}`, staff())).status, 200);
  assert.equal((await api('DELETE', `/api/suppliers/${supA}/editions/${edition}`, staff())).status, 404);
});
