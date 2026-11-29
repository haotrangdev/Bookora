import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, newCustomer, uuid } from '../helpers.js';

before(setup);
after(teardown);

const quote = async (c, editionId, quantity) => {
  await api('POST', '/api/cart/items', { token: c.token, body: { editionId, quantity } });
  return api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId } });
};

test('nhóm khách sỉ: giá nhóm vào comboAmount, đặt được đơn, gỡ nhóm trở lại giá thường', async () => {
  const code = `S${uuid().slice(0, 6).replace(/-/g, '')}`.toUpperCase();
  const g = await api('POST', '/api/admin/customer-groups', { token: ctx.adminToken, body: { groupCode: code, name: 'Đại lý', discountPercent: 20 } });
  assert.equal(g.status, 201, JSON.stringify(g.data));
  assert.equal(
    (await api('POST', '/api/admin/customer-groups', { token: ctx.adminToken, body: { groupCode: code, name: 'x', discountPercent: 5 } })).status,
    409,
  );
  assert.equal(
    (await api('POST', '/api/admin/customer-groups', { token: ctx.adminToken, body: { groupCode: 'BAD1', name: 'x', discountPercent: 90 } })).status,
    422,
  );

  const e = await mkEdition('Sỉ', 100000, 50);
  const c = await newCustomer('grp');
  const { customerId } = c;
  const plain = await quote(c, e, 3);
  assert.equal(plain.data.groupDiscount, null);

  const set = await api('PUT', `/api/admin/customer-groups/customers/${customerId}`, { token: ctx.adminToken, body: { groupCode: code } });
  assert.equal(set.status, 200, JSON.stringify(set.data));
  const q = await api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId } });
  assert.equal(q.data.groupDiscount.amount, 60000);
  assert.equal(q.data.comboAmount, 60000);
  assert.equal(q.data.total, plain.data.total - 60000 + (q.data.shippingFee - plain.data.shippingFee));

  const o = await api('POST', '/api/orders', {
    token: c.token,
    headers: { 'idempotency-key': `k-${uuid()}` },
    body: { addressId: c.addressId, paymentMethod: 'COD', expectedTotal: q.data.total },
  });
  assert.equal(o.status, 201, JSON.stringify(o.data));

  await api('PATCH', `/api/admin/customer-groups/${code}`, { token: ctx.adminToken, body: { status: 'INACTIVE' } });
  assert.equal((await api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId } })).data.groupDiscount ?? null, null);
});
