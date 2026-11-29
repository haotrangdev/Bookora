import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, newCustomer, rnd } from '../helpers.js';
import { applyBundles } from '../../src/modules/bundle/bundle.pricing.js';

const b = (bundleId, bundlePrice, ...items) => ({
  bundleId,
  name: bundleId,
  bundlePrice,
  items: items.map(([editionId, quantity]) => ({ editionId, quantity })),
});
const line = (editionId, quantity, unitPrice) => ({ editionId, quantity, unitPrice });

test('hàm thuần: giảm = tổng giá lẻ - giá combo, nhân số bộ đủ', () => {
  const r = applyBundles([line('a', 3, 100), line('b', 1, 200)], [b('x', 250, ['a', 1], ['b', 1])]);
  assert.equal(r.amount, 50);
  assert.deepEqual(
    r.applied.map((x) => x.sets),
    [1],
  );
  assert.equal(applyBundles([line('a', 2, 100), line('b', 2, 200)], [b('x', 250, ['a', 1], ['b', 1])]).amount, 100);
});

test('hàm thuần: thiếu thành phần, combo không rẻ hơn, hoặc trùng ấn bản thì chia theo mức giảm lớn nhất', () => {
  assert.equal(applyBundles([line('a', 1, 100)], [b('x', 50, ['a', 1], ['b', 1])]).amount, 0);
  assert.equal(applyBundles([line('a', 1, 100), line('b', 1, 100)], [b('x', 200, ['a', 1], ['b', 1])]).amount, 0);
  const r = applyBundles(
    [line('a', 1, 100), line('b', 1, 100), line('c', 1, 100)],
    [b('small', 180, ['a', 1], ['b', 1]), b('big', 240, ['a', 1], ['b', 1], ['c', 1])],
  );
  assert.deepEqual(
    r.applied.map((x) => x.bundleId),
    ['big'],
  );
  assert.equal(r.amount, 60);
});

let c, e1, e2, bundleId;
before(async () => {
  await setup();
  c = await newCustomer('bd');
  e1 = await mkEdition('Combo A', 100000, 5);
  e2 = await mkEdition('Combo B', 150000, 5);
});
after(teardown);

test('admin tạo combo; giá combo phải thấp hơn tổng giá lẻ', async () => {
  const items = [
    { editionId: e1, quantity: 1 },
    { editionId: e2, quantity: 1 },
  ];
  const bad = await api('POST', '/api/admin/bundles', { token: ctx.adminToken, body: { name: `Combo ${rnd}`, bundlePrice: 250000, items } });
  assert.equal(bad.status, 422);
  assert.equal((await api('POST', '/api/admin/bundles', { token: c.token, body: { name: 'x', bundlePrice: 1, items } })).status, 403);
  const ok = await api('POST', '/api/admin/bundles', { token: ctx.adminToken, body: { name: `Combo ${rnd}`, bundlePrice: 200000, items } });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  bundleId = ok.data.bundleId;
  assert.equal(ok.data.saving, 50000);
  const list = await api('GET', '/api/bundles');
  assert.ok(list.data.some((x) => x.bundleId === bundleId));
});

test('thêm combo vào giỏ → giỏ và báo giá trừ phần giảm combo, đặt đơn đúng số tiền', async () => {
  const add = await api('POST', `/api/cart/bundles/${bundleId}`, { token: c.token, body: { sets: 1 } });
  assert.equal(add.status, 201, JSON.stringify(add.data));
  assert.equal(add.data.comboAmount, 50000);
  const q = await api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId } });
  assert.equal(q.status, 200, JSON.stringify(q.data));
  assert.equal(q.data.comboAmount, 50000);
  assert.equal(q.data.total, q.data.subtotal - 50000 + q.data.shippingFee);
  const o = await api('POST', '/api/orders', {
    token: c.token,
    headers: { 'Idempotency-Key': `bd-${rnd}` },
    body: { addressId: c.addressId, paymentMethod: 'COD', expectedTotal: q.data.total },
  });
  assert.equal(o.status, 201, JSON.stringify(o.data));
});

test('hết hàng một thành phần thì không thêm được combo', async () => {
  const r = await api('POST', `/api/cart/bundles/${bundleId}`, { token: c.token, body: { sets: 9 } });
  assert.equal(r.status, 409);
});
