import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, uuid } from '../helpers.js';

before(setup);
after(teardown);

const post = (path, body) => api('POST', `/api/admin/gifts${path}`, { token: ctx.adminToken, body });

test('tạo quà không ISBN: mã nội bộ, ẩn khỏi cửa hàng, dùng được trong luật quà', async () => {
  const r = await post('/items', { name: `Bookmark ${uuid().slice(0, 5)}`, listPrice: 5000, weightGram: 5 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.match(r.data.isbn, /^29\d{11}$/);
  assert.match(r.data.sku, /^SP\d+$/);
  const [e] = await query('SELECT itemType, format, businessStatus FROM Edition WHERE editionId = ?', [r.data.editionId]);
  assert.deepEqual({ ...e }, { itemType: 'GIFT', format: 'Quà tặng', businessStatus: 'HIDDEN' });
  const [inv] = await query('SELECT 1 AS ok FROM Inventory WHERE editionId = ?', [r.data.editionId]);
  assert.ok(inv);
  const rule = await post('', { name: `Quà ${uuid().slice(0, 5)}`, giftEditionId: r.data.editionId, minSubtotal: 100000 });
  assert.equal(rule.status, 201, JSON.stringify(rule.data));
});

test('quà không bán lẻ: không mở bán được, DB chặn sách thường mang định dạng quà', async () => {
  const g = (await post('/items', { name: `Túi vải ${uuid().slice(0, 5)}`, listPrice: 30000, weightGram: 120 })).data.editionId;
  const p = await api('PATCH', `/api/admin/editions/${g}`, { token: ctx.adminToken, body: { businessStatus: 'ON_SALE', reason: 'thử mở bán' } });
  assert.equal(p.status, 422, JSON.stringify(p.data));
  await assert.rejects(query(`UPDATE Edition SET businessStatus = 'ON_SALE' WHERE editionId = ?`, [g]), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
  const book = await mkEdition('Sách thường', 50000, 1);
  await assert.rejects(query(`UPDATE Edition SET format = 'Quà tặng' WHERE editionId = ?`, [book]), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
});
