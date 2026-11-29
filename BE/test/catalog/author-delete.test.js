import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, rnd } from '../helpers.js';

before(setup);
after(teardown);

const admin = () => ({ token: ctx.adminToken });
const idOf = async (name) => (await query('SELECT authorId FROM Author WHERE name = ?', [name]))[0].authorId;

test('tìm tác giả/dịch giả, hồ sơ có số đầu sách, lọc sách theo vai trò', async () => {
  const author = `Đặng Tác Giả ${rnd}`;
  const translator = `Dịch Giả ${rnd}`;
  const e1 = await mkEdition('Sách dịch 1', 90000, 3, { authors: [author], translators: [translator] });
  await mkEdition('Sách dịch 2', 80000, 3, { authors: [author], translators: [translator] });
  await mkEdition('Sách khác', 70000, 3, { authors: [`Người khác ${rnd}`] });

  const byName = await api('GET', `/api/authors?q=${encodeURIComponent(`dang tac gia ${rnd}`)}`);
  assert.equal(byName.status, 200);
  assert.deepEqual(
    byName.data.items.map((a) => [a.name, a.authoredCount, a.translatedCount]),
    [[author, 2, 0]],
  );
  const tr = await api('GET', `/api/authors?role=translator&q=${encodeURIComponent(translator)}`);
  assert.deepEqual(
    tr.data.items.map((a) => [a.name, a.authoredCount, a.translatedCount]),
    [[translator, 0, 2]],
  );
  assert.equal((await api('GET', `/api/authors?role=author&q=${encodeURIComponent(translator)}`)).data.total, 0);

  const authorId = await idOf(author);
  const translatorId = await idOf(translator);
  assert.equal((await api('GET', `/api/authors/${authorId}`)).data.authoredCount, 2);
  assert.equal((await api('GET', `/api/authors/${translatorId}`)).data.translatedCount, 2);
  assert.equal((await api('GET', `/api/authors/${crypto.randomUUID()}`)).status, 404);

  const asAuthor = await api('GET', `/api/authors/${authorId}/books`);
  assert.equal(asAuthor.data.total, 2);
  const asTranslator = await api('GET', `/api/authors/${translatorId}/books?as=translator&sort=price_asc&maxPrice=85000`);
  assert.deepEqual(
    asTranslator.data.items.map((b) => b.price),
    [80000],
  );
  assert.equal((await api('GET', `/api/books?translatorId=${translatorId}`)).data.total, 2);
  assert.equal((await api('GET', `/api/authors/${translatorId}/books`)).data.total, 0);

  await query("UPDATE Edition SET businessStatus = 'HIDDEN' WHERE editionId = ?", [e1]);
  assert.equal((await api('GET', `/api/authors/${authorId}`)).data.authoredCount, 1);
});

test('xóa ấn bản: chưa giao dịch thì xóa (hết ấn bản xóa luôn tác phẩm), đã giao dịch/còn tồn thì 409', async () => {
  const author = `Tác giả xóa ${rnd}`;
  const clean = await mkEdition('Sách xóa', 50000, 0, { authors: [author], translators: [`DG xóa ${rnd}`] });
  const [{ workId }] = await query('SELECT workId FROM Edition WHERE editionId = ?', [clean]);

  assert.equal((await api('DELETE', `/api/admin/editions/${clean}`, admin())).status, 400);
  assert.equal((await api('DELETE', `/api/admin/editions/${clean}?reason=ab`, admin())).status, 400);
  assert.equal((await api('DELETE', `/api/admin/editions/${clean}?reason=Nhap sai`, {})).status, 401);

  const r = await api('DELETE', `/api/admin/editions/${clean}?reason=Nhap sai sach`, admin());
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await query('SELECT 1 FROM Edition WHERE editionId = ?', [clean])).length, 0);
  assert.equal((await query('SELECT 1 FROM Work WHERE workId = ?', [workId])).length, 0);
  assert.equal((await query('SELECT 1 FROM WorkAuthor WHERE workId = ?', [workId])).length, 0);
  assert.equal((await query("SELECT 1 FROM AuditLog WHERE entityId = ? AND action = 'DELETE'", [clean])).length, 1);
  assert.equal((await api('DELETE', `/api/admin/editions/${clean}?reason=Nhap sai sach`, admin())).status, 404);

  const stocked = await mkEdition('Sách còn tồn', 50000, 4);
  const s = await api('DELETE', `/api/admin/editions/${stocked}?reason=Thu xoa`, admin());
  assert.equal(s.status, 409);
  assert.equal(s.data.error.code, 'EDITION_HAS_STOCK');

  const moved = await mkEdition('Sách đã có phát sinh', 50000, 0);
  await query(`INSERT INTO StockMovement (movementId, editionId, movementType, quantity, qtyAfter) VALUES (UUID(), ?, 'ADJUST', 1, 0)`, [moved]);
  const m = await api('DELETE', `/api/admin/editions/${moved}?reason=Thu xoa`, admin());
  assert.equal(m.status, 409);
  assert.equal(m.data.error.code, 'EDITION_IN_USE');
  assert.equal((await query('SELECT 1 FROM Edition WHERE editionId = ?', [moved])).length, 1);
  assert.equal((await query('SELECT 1 FROM Inventory WHERE editionId = ?', [moved])).length, 1);
});

test('xóa một ấn bản của tác phẩm nhiều ấn bản: giữ tác phẩm, gỡ liên kết ấn bản thay thế', async () => {
  const first = await mkEdition('Hai bản', 50000, 0, { authors: [`TG hai ${rnd}`] });
  const [{ workId }] = await query('SELECT workId FROM Edition WHERE editionId = ?', [first]);
  const second = await mkEdition('Hai bản phụ', 60000, 0, { workId });
  await query('UPDATE Edition SET replacedByEditionId = ? WHERE editionId = ?', [first, second]);
  assert.equal((await api('DELETE', `/api/admin/editions/${first}?reason=Trung ban`, admin())).status, 200);
  assert.equal((await query('SELECT 1 FROM Work WHERE workId = ?', [workId])).length, 1);
  assert.equal((await query('SELECT replacedByEditionId AS r FROM Edition WHERE editionId = ?', [second]))[0].r, null);
});
