import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query } from '../helpers.js';
import { refreshEditionSold } from '../../src/modules/catalog/index.js';

before(setup);
after(teardown);

const sell = (editionId, quantity) =>
  api('POST', '/api/staff/pos/sales', { token: ctx.staffToken, body: { paymentMethod: 'CASH', lines: [{ editionId, quantity }] } });

test('xếp hạng bán chạy theo thể loại: đúng thứ hạng, chỉ trong thể loại, có bán quầy', async () => {
  const cat = `Thể loại xếp hạng ${Date.now()}`;
  const a = await mkEdition('Hạng A', 50000, 20, { categories: [cat] });
  const b = await mkEdition('Hạng B', 60000, 20, { categories: [cat] });
  const other = await mkEdition('Hạng khác', 40000, 20, { categories: ['Test'] });
  await sell(b, 4);
  await sell(a, 2);
  await sell(other, 9);
  const [{ categoryId }] = await query('SELECT categoryId FROM Category WHERE name = ?', [cat]);
  const r = await api('GET', `/api/books/rankings?categoryId=${categoryId}&period=week`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(
    r.data.items.map((i) => [i.rank, i.sold]),
    [
      [1, 4],
      [2, 2],
    ],
  );
  assert.match(r.data.items[0].title, /Hạng B/);
  const all = await api('GET', '/api/books/rankings?limit=3');
  assert.equal(all.status, 200);
  assert.equal(all.data.period, 'month');
  assert.equal(all.data.items[0].rank, 1);
  assert.equal((await api('GET', '/api/books/rankings?period=day')).status, 400);
});

test('bảng bán chạy 90/365 ngày: làm mới đúng, idempotent, dọn dòng cũ', async () => {
  const cat = `Thể loại năm ${Date.now()}`;
  const a = await mkEdition('Năm A', 50000, 20, { categories: [cat] });
  const b = await mkEdition('Năm B', 60000, 20, { categories: [cat] });
  await sell(a, 1);
  await sell(b, 3);
  await refreshEditionSold();
  await refreshEditionSold();
  const [{ categoryId }] = await query('SELECT categoryId FROM Category WHERE name = ?', [cat]);
  const r = await api('GET', `/api/books/rankings?categoryId=${categoryId}&period=year`);
  assert.deepEqual(
    r.data.items.map((i) => [i.rank, i.sold]),
    [
      [1, 3],
      [2, 1],
    ],
  );
  const [row] = await query('SELECT sold90, sold365 FROM EditionSold WHERE editionId = ?', [b]);
  assert.deepEqual([row.sold90, row.sold365], [3, 3]);

  await query(`INSERT INTO EditionSold (editionId, sold90, sold365, refreshedAt) VALUES (UUID(), 9, 9, '2000-01-01 00:00:00')`);
  await refreshEditionSold();
  assert.equal((await query(`SELECT 1 FROM EditionSold WHERE refreshedAt < '2001-01-01'`)).length, 0);
});
