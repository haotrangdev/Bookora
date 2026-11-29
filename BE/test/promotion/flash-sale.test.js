import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, newCustomer, query, uuid } from '../helpers.js';
import { applyPromotions } from '../../src/modules/promotion/index.js';

before(setup);
after(teardown);

const buy = async (editionId, quantity) => {
  const c = await newCustomer('fs');
  await api('POST', '/api/cart/items', { token: c.token, body: { editionId, quantity } });
  const q = await api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId } });
  const o = await api('POST', '/api/orders', {
    token: c.token,
    headers: { 'idempotency-key': `k-${uuid()}` },
    body: { addressId: c.addressId, paymentMethod: 'COD', expectedTotal: q.data.total },
  });
  assert.equal(o.status, 201, JSON.stringify(o.data));
  return o.data;
};

test('flash sale: hết suất thì tự gỡ giá KM, hủy đơn thì trả suất', async () => {
  const e = await mkEdition('Flash', 100000, 50);
  const create = await api('POST', '/api/admin/promotions', {
    token: ctx.adminToken,
    body: {
      name: `Flash ${uuid().slice(0, 6)}`,
      scopeType: 'EDITION',
      discountType: 'PERCENT',
      discountValue: 30,
      startAt: new Date(Date.now() - 3600_000).toISOString(),
      endAt: new Date(Date.now() + 86400_000).toISOString(),
      targets: [e],
      maxQty: 3,
    },
  });
  assert.equal(create.status, 201, JSON.stringify(create.data));
  const { promotionId } = create.data;
  const sale = async () => (await query('SELECT salePrice, salePromotionId FROM Edition WHERE editionId = ?', [e]))[0];
  assert.equal((await sale()).salePrice, 70000);

  const running = async () => (await api('GET', '/api/promotions/running')).data.find((p) => p.promotionId === promotionId);
  assert.equal((await running()).remainingQty, 3);
  assert.ok((await running()).endsInSeconds > 0);

  const o1 = await buy(e, 2);
  assert.equal((await query('SELECT promotionId FROM OrderItem WHERE orderId = ?', [o1.orderId]))[0].promotionId, promotionId);
  assert.equal((await running()).remainingQty, 1);
  assert.equal((await sale()).salePrice, 70000);

  const o2 = await buy(e, 1);
  assert.equal((await sale()).salePrice, null);
  assert.equal(await running(), undefined);

  await query(`UPDATE Orders SET orderStatus = 'CANCELLED' WHERE orderId = ?`, [o2.orderId]);
  await applyPromotions();
  assert.equal((await sale()).salePrice, 70000);
  assert.equal((await running()).remainingQty, 1);

  const patch = await api('PATCH', `/api/admin/promotions/${promotionId}`, { token: ctx.adminToken, body: { maxQty: 2 } });
  assert.equal(patch.status, 200, JSON.stringify(patch.data));
  assert.equal((await sale()).salePrice, null);
  const full = await api('GET', `/api/admin/promotions/${promotionId}`, { token: ctx.adminToken });
  assert.equal(full.data.soldQty, 2);
  assert.equal(full.data.maxQty, 2);
});

test('maxQty không hợp lệ bị từ chối', async () => {
  const e = await mkEdition('Flash2', 100000, 5);
  const r = await api('POST', '/api/admin/promotions', {
    token: ctx.adminToken,
    body: {
      name: 'x',
      scopeType: 'EDITION',
      discountType: 'PERCENT',
      discountValue: 10,
      startAt: new Date().toISOString(),
      endAt: new Date(Date.now() + 86400_000).toISOString(),
      targets: [e],
      maxQty: 0,
    },
  });
  assert.equal(r.status, 400);
});
