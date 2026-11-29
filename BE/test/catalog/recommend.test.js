import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, placeOrder, mkEdition, query } from '../helpers.js';

before(setup);
after(teardown);

const workOf = async (editionId) => (await query('SELECT workId FROM Edition WHERE editionId = ?', [editionId]))[0].workId;

test('gợi ý theo tác giả/thể loại của sách đã lưu, loại sách đã biết; khách vãng lai nhận sách bán chạy', async () => {
  const tag = Math.random().toString(36).slice(2, 8);
  const mine = await mkEdition(`Gốc ${tag}`, 90000, 5, { authors: [`TG ${tag}`], categories: [`Loại ${tag}`] });
  const similar = await mkEdition(`Tương tự ${tag}`, 80000, 5, { authors: [`TG ${tag}`], categories: [`Loại ${tag}`] });
  await mkEdition(`Khác ${tag}`, 70000, 5, { authors: [`TG khác ${tag}`], categories: [`Loại khác ${tag}`] });
  const { c, order } = await placeOrder('COD', { editionId: mine });
  await query(`UPDATE Orders SET orderStatus = 'COMPLETED' WHERE orderId = ?`, [order.orderId]);

  const r = await api('GET', '/api/books/recommendations?limit=5', { token: c.token });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.personalized, true);
  const ids = r.data.items.map((i) => i.workId);
  assert.equal(ids[0], await workOf(similar));
  assert.ok(!ids.includes(await workOf(mine)));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.length <= 5);

  const guest = await api('GET', '/api/books/recommendations');
  assert.equal(guest.status, 200);
  assert.equal(guest.data.personalized, false);
  assert.equal((await api('GET', '/api/books/recommendations?limit=0')).status, 400);
});
