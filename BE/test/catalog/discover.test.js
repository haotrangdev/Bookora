import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, newCustomer, mkEdition, query, uuid } from '../helpers.js';

before(setup);
after(teardown);

const workOf = async (editionId) => (await query('SELECT workId FROM Edition WHERE editionId = ?', [editionId]))[0].workId;

test('gợi ý khi gõ: khớp không dấu, chặn từ khóa ngắn', async () => {
  const tag = Math.random().toString(36).slice(2, 8);
  await mkEdition(`Đắc Nhân Tâm ${tag}`, 90000, 5);
  const r = await api('GET', `/api/books/suggest?q=dac nhan tam ${tag}&limit=3`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.length, 1);
  assert.deepEqual(r.data[0].authors, ['TG']);
  assert.equal((await api('GET', '/api/books/suggest?q=a')).status, 400);
});

test('cùng mua: đếm theo đơn hoàn tất, bỏ chính nó', async () => {
  const tag = Math.random().toString(36).slice(2, 8);
  const [a, b, c2] = [await mkEdition(`A ${tag}`, 50000, 9), await mkEdition(`B ${tag}`, 60000, 9), await mkEdition(`C ${tag}`, 70000, 9)];
  const buy = async (ids) => {
    const c = await newCustomer('ab');
    for (const editionId of ids) await api('POST', '/api/cart/items', { token: c.token, body: { editionId, quantity: 1 } });
    const q = await api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId } });
    const o = await api('POST', '/api/orders', {
      token: c.token,
      headers: { 'idempotency-key': `k-${uuid()}` },
      body: { addressId: c.addressId, paymentMethod: 'COD', expectedTotal: q.data.total },
    });
    assert.equal(o.status, 201, JSON.stringify(o.data));
    await query(`UPDATE Orders SET orderStatus = 'COMPLETED', completedAt = NOW() WHERE orderId = ?`, [o.data.orderId]);
  };
  await buy([a, b]);
  await buy([a, b]);
  await buy([a, c2]);
  const r = await api('GET', `/api/books/${await workOf(a)}/also-bought`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(
    r.data.map((i) => i.workId),
    [await workOf(b), await workOf(c2)],
  );
  assert.equal(r.data[0].orders, 2);
  assert.deepEqual(
    (await api('GET', `/api/books/${await workOf(b)}/also-bought?limit=1`)).data.map((i) => i.workId),
    [await workOf(a)],
  );
});
