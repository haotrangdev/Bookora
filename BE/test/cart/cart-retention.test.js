import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, mkEdition, query, newCustomer } from '../helpers.js';
import { invalidateParams } from '../../src/lib/params.js';
import { remindAbandonedCarts } from '../../src/modules/cart/index.js';

before(setup);
after(async () => {
  await query(`UPDATE SystemParameter SET paramValue = '24' WHERE paramKey = 'ABANDONED_CART_HOURS'`);
  await teardown();
});

const mails = (email) => query("SELECT subject, body FROM EmailOutbox WHERE toEmail = ? AND dedupeKey LIKE 'abandoned-cart:%'", [email]);

test('mua lại đơn cũ: thêm vào giỏ, bỏ dòng hết hàng / ngừng bán, cắt theo tồn; chỉ chủ đơn dùng được', async () => {
  const ok = await mkEdition('Mua lại A', 50000, 10);
  const low = await mkEdition('Mua lại B', 50000, 10);
  const gone = await mkEdition('Mua lại C', 50000, 10);
  const c = await newCustomer('ro');
  for (const [id, q] of [
    [ok, 2],
    [low, 3],
    [gone, 1],
  ])
    await api('POST', '/api/cart/items', { token: c.token, body: { editionId: id, quantity: q } });
  const q = await api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId } });
  const o = await api('POST', '/api/orders', {
    token: c.token,
    headers: { 'idempotency-key': `re-${Date.now()}-abcdef` },
    body: { addressId: c.addressId, paymentMethod: 'COD', expectedTotal: q.data.total },
  });
  assert.equal(o.status, 201, JSON.stringify(o.data));

  await query('UPDATE Inventory SET qtyOnHand = 1, qtyReserved = 0 WHERE editionId = ?', [low]);
  await query(`UPDATE Edition SET businessStatus = 'HIDDEN' WHERE editionId = ?`, [gone]);

  const r = await api('POST', `/api/orders/${o.data.orderId}/reorder`, { token: c.token });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(
    r.data.added.map((x) => [x.editionId, x.quantity]).sort(),
    [
      [ok, 2],
      [low, 1],
    ].sort(),
  );
  assert.deepEqual(
    r.data.skipped.map((x) => [x.editionId, x.reason]),
    [[gone, 'UNAVAILABLE']],
  );
  assert.equal(r.data.cart.items.length, 2);

  const other = await newCustomer('ro2');
  assert.equal((await api('POST', `/api/orders/${o.data.orderId}/reorder`, { token: other.token })).status, 404);
});

test('giỏ bỏ quên: nhắc một lần, sửa giỏ thì nhắc lại, tắt bằng 0, giỏ mới thao tác không bị nhắc', async () => {
  const id = await mkEdition('Bỏ quên', 40000, 5);
  const c = await newCustomer('ab');
  assert.equal((await api('POST', '/api/cart/items', { token: c.token, body: { editionId: id, quantity: 1 } })).status, 201);

  await remindAbandonedCarts();
  assert.equal((await mails(c.email)).length, 0);

  await query('UPDATE CartItem SET updatedAt = NOW() - INTERVAL 25 HOUR WHERE customerId = ?', [c.customerId]);
  await remindAbandonedCarts();
  await remindAbandonedCarts();
  const m = await mails(c.email);
  assert.equal(m.length, 1);
  assert.match(m[0].body, /Bỏ quên/);

  const pr = await api('PATCH', `/api/cart/items/${id}`, { token: c.token, body: { quantity: 2 } });
  assert.equal(pr.status, 200, JSON.stringify(pr.data));
  await query('UPDATE CartItem SET updatedAt = NOW() - INTERVAL 30 HOUR WHERE customerId = ?', [c.customerId]);
  await remindAbandonedCarts();
  assert.equal((await mails(c.email)).length, 2);

  await query(`UPDATE SystemParameter SET paramValue = '0' WHERE paramKey = 'ABANDONED_CART_HOURS'`);
  invalidateParams();
  await query('UPDATE CartItem SET updatedAt = NOW() - INTERVAL 26 HOUR, remindedAt = NULL WHERE customerId = ?', [c.customerId]);
  await remindAbandonedCarts();
  assert.equal((await mails(c.email)).length, 2);
  await query(`UPDATE SystemParameter SET paramValue = '24' WHERE paramKey = 'ABANDONED_CART_HOURS'`);
});
