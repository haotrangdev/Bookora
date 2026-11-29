import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query } from '../helpers.js';

before(setup);
after(teardown);

test('so sánh lựa chọn: giấy còn hàng; so sánh ấn bản', async () => {
  const paper = await mkEdition('Sách so sánh', 100000, 5, { publishedYear: 2020, pageCount: 300 });
  const [{ workId }] = await query('SELECT workId FROM Edition WHERE editionId = ?', [paper]);
  const hard = await mkEdition('x', 50000, 0, { workId, format: 'Bìa cứng', publishedYear: 2022, translators: ['Nguyễn Văn A', 'Lê Thị C'] });
  const admin = { token: ctx.adminToken };

  const o = await api('GET', `/api/books/${workId}/options`);
  assert.equal(o.status, 200);
  const p = o.data.find((x) => x.editionId === paper);
  const e = o.data.find((x) => x.editionId === hard);
  assert.deepEqual([p.buy.available, p.buy.eta], [true, { minDays: 2, maxDays: 5 }]);
  assert.equal(e.buy.available, false);

  const c = await api('GET', `/api/books/${workId}/editions`);
  assert.deepEqual(
    c.data.map((x) => [x.publishedYear, x.format]),
    [
      [2022, 'Bìa cứng'],
      [2020, 'Bìa mềm'],
    ],
  );
  assert.ok(c.data[0].publisherName);
  assert.deepEqual(
    c.data.map((x) => x.translators.map((t) => t.name)),
    [['Nguyễn Văn A', 'Lê Thị C'], []],
    'nhiều dịch giả giữ đúng thứ tự nhập',
  );
  assert.equal((await api('PATCH', `/api/admin/editions/${paper}/details`, { ...admin, body: { translators: ['Trần B'] } })).status, 200);
  assert.deepEqual(
    (await api('GET', `/api/books/${workId}/editions`)).data.find((x) => x.editionId === paper).translators.map((t) => t.name),
    ['Trần B'],
  );
  assert.equal((await api('GET', '/api/books/00000000-0000-4000-8000-000000000000/options')).status, 404);
});

test('nhiều dịch giả: lọc và facet theo từng người, thay/xóa dịch giả, cùng tác phẩm nhiều bản dịch khác nhau, bản cũ kế thừa', async () => {
  const admin = { token: ctx.adminToken };
  const tag = Math.random().toString(36).slice(2, 7);
  const [a, b, c] = [`Dịch A ${tag}`, `Dịch B ${tag}`, `Dịch C ${tag}`];
  const e1 = await mkEdition('Tội ác và hình phạt', 90000, 5, { translators: [a, b, a] });
  const [{ workId }] = await query('SELECT workId FROM Edition WHERE editionId = ?', [e1]);
  const e2 = await mkEdition('x', 95000, 5, { workId, translators: [c] });

  const names = async (editionId) =>
    (await api('GET', `/api/books/${workId}/editions`)).data.find((x) => x.editionId === editionId).translators.map((t) => t.name);
  assert.deepEqual(await names(e1), [a, b], 'bỏ trùng, giữ thứ tự');
  assert.deepEqual(await names(e2), [c], 'cùng một tác phẩm có thể có bản dịch của người khác');
  const detail = (await api('GET', `/api/books/${workId}`)).data;
  assert.deepEqual(
    detail.editions.find((x) => x.editionId === e1).translators.map((t) => t.name),
    [a, b],
  );

  const found = async (name) => (await api('GET', `/api/books?translator=${encodeURIComponent(name)}`)).data.items.map((x) => x.workId);
  assert.deepEqual(await found(a), [workId]);
  assert.deepEqual(await found(b), [workId]);
  assert.deepEqual(await found(c), [workId]);
  const facets = (await api('GET', `/api/books/facets?translator=${encodeURIComponent(a)}`)).data;
  assert.ok(
    facets.translators.some((t) => t.label === b),
    'facet vẫn thấy dịch giả khác',
  );

  assert.equal((await api('PATCH', `/api/admin/editions/${e1}/details`, { ...admin, body: { translators: [] } })).status, 200);
  assert.deepEqual(await names(e1), []);
  assert.equal((await api('PATCH', `/api/admin/editions/${e1}/details`, { ...admin, body: { translators: [b, c] } })).status, 200);
  assert.deepEqual(await names(e1), [b, c]);

  const used = await api('POST', `/api/admin/editions/${e1}/used`, { ...admin, body: { listPrice: 40000, conditionNote: 'Cũ 80%' } });
  assert.equal(used.status, 201, JSON.stringify(used.data));
  assert.deepEqual(await names(used.data.editionId), [b, c], 'bản cũ kế thừa dịch giả của bản gốc');
});
