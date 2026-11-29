import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, newCustomer, query, uuid } from '../helpers.js';

before(setup);
after(teardown);

const rule = (giftEditionId, o) => api('POST', '/api/admin/gifts', { token: ctx.adminToken, body: { name: `Quà ${uuid().slice(0, 5)}`, giftEditionId, ...o } });

const order = async (editionId, quantity) => {
  const c = await newCustomer('gift');
  await api('POST', '/api/cart/items', { token: c.token, body: { editionId, quantity } });
  const q = await api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId } });
  assert.equal(q.status, 200, JSON.stringify(q.data));
  const o = await api('POST', '/api/orders', {
    token: c.token,
    headers: { 'idempotency-key': `k-${uuid()}` },
    body: { addressId: c.addressId, paymentMethod: 'COD', expectedTotal: q.data.total },
  });
  assert.equal(o.status, 201, JSON.stringify(o.data));
  return { quote: q.data, order: o.data, c };
};
const reserved = async (id) => (await query('SELECT qtyReserved FROM Inventory WHERE editionId = ?', [id]))[0].qtyReserved;

test('mua 2 cuốn X tặng 1 cuốn Y: quà 0đ, giữ kho, ngân sách quà, hủy trả kho', async () => {
  const x = await mkEdition('Mua', 100000, 20);
  const y = await mkEdition('Quà', 30000, 3);
  const created = await rule(y, { triggerEditionId: x, triggerQty: 2, maxGifts: 1 });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(
    (await api('GET', '/api/gifts/running')).data.some((g) => g.giftRuleId === created.data.giftRuleId),
    true,
  );

  const one = await order(x, 1);
  assert.equal(one.quote.gifts.length, 0);

  const two = await order(x, 2);
  assert.equal(two.quote.gifts.length, 1);
  assert.equal(two.quote.total, two.quote.subtotal + two.quote.shippingFee - two.quote.discountAmount - two.quote.comboAmount);
  const items = (await api('GET', `/api/orders/${two.order.orderId}`, { token: two.c.token })).data.items;
  const gift = items.find((i) => i.editionId === y);
  assert.equal(gift.unitPrice, 0);
  assert.equal(Boolean(gift.isGift), true);
  assert.equal(await reserved(y), 1);

  const again = await order(x, 2);
  assert.equal(again.quote.gifts.length, 0);

  const cancel = await api('POST', `/api/orders/${two.order.orderId}/cancel`, { token: two.c.token, body: {} });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.data));
  assert.equal(await reserved(y), 0);
  assert.equal((await order(x, 2)).quote.gifts.length, 1);
});

test('quà hết hàng thì bỏ qua, không chặn đặt đơn; tắt quy tắc', async () => {
  const x = await mkEdition('Mua2', 100000, 20);
  const y = await mkEdition('Quà2', 30000, 0);
  const created = await rule(y, { minSubtotal: 50000 });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal((await order(x, 1)).quote.gifts.length, 0);
  await query('UPDATE Inventory SET qtyOnHand = 5 WHERE editionId = ?', [y]);
  assert.equal((await order(x, 1)).quote.gifts.length, 1);
  const off = await api('PATCH', `/api/admin/gifts/${created.data.giftRuleId}`, { token: ctx.adminToken, body: { status: 'INACTIVE' } });
  assert.equal(off.status, 200);
  assert.equal((await order(x, 1)).quote.gifts.length, 0);
});

test('quy tắc thiếu điều kiện bị từ chối', async () => {
  const y = await mkEdition('Quà3', 30000, 3);
  assert.equal((await rule(y, {})).status, 400);
});

test('quà trùng ấn bản với sách mua: không giữ quá tồn khả dụng, đặt đơn vẫn thành công', async () => {
  const x = await mkEdition('Mua trùng quà', 100000, 1);
  const created = await rule(x, { minSubtotal: 50000 });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const r = await order(x, 1);
  assert.equal(await reserved(x), 1);
  const items = (await api('GET', `/api/orders/${r.order.orderId}`, { token: r.c.token })).data.items;
  assert.equal(items.filter((i) => i.editionId === x).length, 1);
  await api('PATCH', `/api/admin/gifts/${created.data.giftRuleId}`, { token: ctx.adminToken, body: { status: 'INACTIVE' } });
});
