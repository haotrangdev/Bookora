import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query } from '../helpers.js';

let w1, w2, e1, e2, oldSlug;
const A = () => ({ token: ctx.adminToken });
const merge = (target, body) => api('POST', `/api/admin/books/${target}/merge`, { ...A(), body });

before(async () => {
  await setup();
  e1 = await mkEdition('Tựa sách gốc', 80000, 5, { tags: ['x'], authors: ['Tác giả một'] });
  e2 = await mkEdition('Tựa sách nhập trùng', 85000, 5, { tags: ['y'], authors: ['Tác giả hai'], ageMin: 6, ageMax: 9 });
  [w1, w2] = await Promise.all([e1, e2].map(async (e) => (await query('SELECT workId FROM Edition WHERE editionId = ?', [e]))[0].workId));
  oldSlug = (await query('SELECT slug FROM Work WHERE workId = ?', [w2]))[0].slug;
});
after(teardown);

test('không gộp vào chính nó, không gộp tác phẩm không tồn tại, cần lý do', async () => {
  assert.equal((await merge(w1, { sourceWorkId: w1, reason: 'thử' })).data.error.code, 'MERGE_SELF');
  assert.equal((await merge(w1, { sourceWorkId: '11111111-1111-4111-8111-111111111111', reason: 'thử' })).status, 404);
  assert.equal((await merge(w1, { sourceWorkId: w2 })).status, 400);
});

test('gộp: chuyển ấn bản, hợp nhất tác giả/tag, điền trường trống, giữ link cũ, xóa tác phẩm nguồn', async () => {
  const r = await merge(w1, { sourceWorkId: w2, reason: 'Nhập trùng một tựa sách' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.movedEditions, 1);

  const d = await api('GET', `/api/books/${w1}`);
  assert.deepEqual(d.data.editions.map((e) => e.editionId).sort(), [e1, e2].sort());
  assert.deepEqual(d.data.tags, ['x', 'y']);
  assert.deepEqual(
    d.data.authors.map((a) => a.name),
    ['Tác giả một', 'Tác giả hai'],
  );
  assert.equal(d.data.ageMin, 6);

  assert.equal((await api('GET', `/api/books/${w2}`)).status, 404);
  const bySlug = await api('GET', `/api/books/slug/${oldSlug}`);
  assert.equal(bySlug.status, 200);
  assert.equal(bySlug.data.workId, w1);

  const found = await api('GET', `/api/books?q=${encodeURIComponent('Tác giả hai')}`);
  assert.ok(found.data.items.some((b) => b.workId === w1));
  const log = await query(`SELECT reason FROM AuditLog WHERE action = 'MERGE_WORKS' AND entityId = ?`, [w1]);
  assert.equal(log[0].reason, 'Nhập trùng một tựa sách');
});
