import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, rnd, query, mkEdition, newCustomer } from '../helpers.js';
import { isValidIsbn13, isInternalIsbn } from '../../src/utils/text.js';
import { invalidateParams } from '../../src/lib/params.js';

before(setup);
after(teardown);

const A = () => ({ token: ctx.adminToken });
const create = (body) =>
  api('POST', '/api/admin/editions', {
    ...A(),
    body: { categories: ['Test'], publisher: `NXB R ${rnd}`, format: 'Bìa mềm', listPrice: 80000, weightGram: 200, ...body },
  });

test('giới hạn số lượng mỗi dòng: tham số là nguồn duy nhất, API và DB nhận tới 999', async () => {
  const id = await mkEdition('Sỉ', 50000, 500);
  const c = await newCustomer('qty');
  await query("UPDATE SystemParameter SET paramValue = '10' WHERE paramKey = 'CART_MAX_QTY_PER_LINE'");
  invalidateParams();
  const over = await api('POST', '/api/cart/items', { token: c.token, body: { editionId: id, quantity: 20 } });
  assert.equal(over.data.error.code, 'CART_LINE_LIMIT');

  const set = await api('PATCH', '/api/admin/parameters/CART_MAX_QTY_PER_LINE', { ...A(), body: { value: '300', reason: 'Khách sỉ' } });
  assert.ok(set.status < 300, JSON.stringify(set.data));
  invalidateParams();
  const ok = await api('POST', '/api/cart/items', { token: c.token, body: { editionId: id, quantity: 200 } });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(ok.data.items[0].maxQty, 300);
  assert.equal((await api('PATCH', `/api/cart/items/${id}`, { token: c.token, body: { quantity: 100001 } })).status, 400);
  assert.equal((await api('PATCH', `/api/cart/items/${id}`, { token: c.token, body: { quantity: 300 } })).status, 200);
  await query("UPDATE SystemParameter SET paramValue = '10' WHERE paramKey = 'CART_MAX_QTY_PER_LINE'");
  invalidateParams();
});

test('ISBN bỏ trống: tự cấp mã nội bộ hợp lệ, không trùng; ISBN sai vẫn bị chặn', async () => {
  const a = await create({ title: `Cũ A ${rnd}`, authors: ['TG'] });
  const b = await create({ title: `Cũ B ${rnd}`, authors: ['TG'] });
  const blank = await create({ isbn: '  ', title: `Cũ C ${rnd}`, authors: ['TG'] });
  for (const r of [a, b, blank]) {
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.ok(isValidIsbn13(r.data.isbn) && isInternalIsbn(r.data.isbn));
  }
  assert.equal(new Set([a, b, blank].map((r) => r.data.isbn)).size, 3);
  const bad = await create({ isbn: '1234567890123', title: `Sai ${rnd}`, authors: ['TG'] });
  assert.equal(bad.data.error.code, 'INVALID_ISBN');
  const detail = await api('GET', `/api/books/${a.data.workId}`);
  assert.equal(detail.data.editions[0].isbnInternal, true);
});

test('tạo tác phẩm không cần tác giả; vẫn cần title hoặc workId', async () => {
  const r = await create({ title: `Tuyển tập ${rnd}` });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const d = await api('GET', `/api/books/${r.data.workId}`);
  assert.deepEqual(d.data.authors, []);
  const none = await create({});
  assert.equal(none.status, 400);
});

test('API công khai: nhà xuất bản, bộ sách, tag', async () => {
  const pub = `NXB Công Khai ${rnd}`;
  const series = (await api('POST', '/api/admin/series', { ...A(), body: { name: `Bộ Công Khai ${rnd}` } })).data;
  const tag = `tag-${rnd}`.toLowerCase();
  const v2 = await create({ title: `Tập 2 ${rnd}`, authors: ['TG'], publisher: pub, seriesId: series.seriesId, volumeNo: 2, tags: [tag] });
  const v1 = await create({ title: `Tập 1 ${rnd}`, authors: ['TG'], publisher: pub, seriesId: series.seriesId, volumeNo: 1, tags: [tag] });
  assert.equal(v1.status, 201, JSON.stringify(v1.data));

  const pubs = await api('GET', `/api/publishers?q=${encodeURIComponent(pub)}`);
  assert.equal(pubs.data.items.length, 1);
  assert.equal(pubs.data.items[0].bookCount, 2);
  const pid = pubs.data.items[0].publisherId;
  assert.equal((await api('GET', `/api/publishers/${pid}`)).data.name, pub);
  assert.equal((await api('GET', `/api/publishers/${pid}/books`)).data.total, 2);
  assert.equal((await api('GET', `/api/publishers/${series.seriesId}`)).status, 404);

  const list = await api('GET', `/api/series?q=${encodeURIComponent(series.name)}`);
  assert.equal(list.data.items[0].bookCount, 2);
  const one = await api('GET', `/api/series/${series.seriesId}`);
  assert.deepEqual(
    one.data.volumes.map((v) => v.volumeNo),
    [1, 2],
  );
  assert.equal((await api('GET', `/api/series/${series.seriesId}/books`)).data.total, 2);
  assert.equal((await api('GET', `/api/books?seriesId=${series.seriesId}`)).data.total, 2);

  const tags = await api('GET', `/api/tags?q=${tag}`);
  assert.deepEqual(
    tags.data.map((t) => [t.tag, t.bookCount]),
    [[tag, 2]],
  );

  await query("UPDATE Edition SET businessStatus = 'HIDDEN' WHERE editionId = ?", [v2.data.editionId]);
  assert.equal((await api('GET', `/api/tags?q=${tag}`)).data[0].bookCount, 1);
});
