import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, uuid } from '../helpers.js';

const ids = {};
const A = () => ({ token: ctx.adminToken });
const sale = (editionId, qty, daysAgo) =>
  query(`INSERT INTO StockMovement (movementId, editionId, movementType, quantity, qtyAfter, createdAt) VALUES (?,?, 'SALE', ?, 1, NOW() - INTERVAL ? DAY)`, [
    uuid(),
    editionId,
    -qty,
    daysAgo,
  ]);
const find = async (id, qs = '') => (await api('GET', `/api/admin/reports/stock-aging?limit=500${qs}`, A())).data.items.find((x) => x.editionId === id);

before(async () => {
  await setup();
  ids.dead = await mkEdition('Tồn chết', 50000, 100);
  ids.slow = await mkEdition('Tồn dư so với tốc độ bán', 50000, 100);
  ids.ok = await mkEdition('Bán đều', 50000, 3);
  ids.fresh = await mkEdition('Chưa từng có chuyển động', 50000, 5);
  await sale(ids.dead, 1, 200);
  await sale(ids.slow, 10, 5);
  await sale(ids.ok, 10, 5);
  await query('UPDATE Edition SET createdAt = NOW() - INTERVAL 100 DAY WHERE editionId = ?', [ids.fresh]);
});
after(teardown);

test('phân loại tồn chết, tồn chậm theo tốc độ bán và tồn bình thường', async () => {
  const dead = await find(ids.dead);
  assert.equal(dead.tier, 'DEAD');
  assert.equal(dead.sold90, 0);
  assert.equal(dead.coverDays, null);
  const slow = await find(ids.slow);
  assert.equal(slow.tier, 'SLOW');
  assert.equal(slow.sold90, 10);
  assert.equal(slow.coverDays, 900);
  assert.equal((await find(ids.ok)).tier, 'OK');
});

test('sách chưa có lần bán hay phiếu nhập tính tuổi tồn từ ngày tạo ấn bản', async () => {
  const f = await find(ids.fresh);
  assert.ok(f.idleDays >= 99 && f.idleDays <= 101);
  assert.equal(f.tier, 'SLOW');
});

test('lọc theo tier và có tổng hợp từng nhóm', async () => {
  const r = await api('GET', '/api/admin/reports/stock-aging?limit=500&tier=DEAD', A());
  assert.ok(r.data.items.every((x) => x.tier === 'DEAD'));
  assert.ok(r.data.items.some((x) => x.editionId === ids.dead));
  assert.ok(r.data.tiers.DEAD.editions >= 1 && r.data.tiers.SLOW.qty >= 100);
  assert.equal(r.data.rules.deadDays, 180);
  assert.equal((await api('GET', '/api/admin/reports/stock-aging?tier=XYZ', A())).status, 400);
});
