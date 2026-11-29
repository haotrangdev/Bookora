import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, bookApi, query } from '../helpers.js';

before(setup);
after(teardown);

const A = () => ({ token: ctx.adminToken });
const withCheck = (d) => d + ((10 - ([...d].reduce((s, c, i) => s + Number(c) * (i % 2 ? 3 : 1), 0) % 10)) % 10);
const mkIsbn = (n) => withCheck('978604' + String(Date.now() + n).slice(-6));
const NEW_ISBN = mkIsbn(0);
const OL_ISBN = mkIsbn(1);
const CACHE_ISBN = mkIsbn(2);
const COVER_ISBN = mkIsbn(3);
const lookup = (isbn) => api('GET', `/api/admin/editions/lookup?isbn=${isbn}`, A());

test('ISBN không hợp lệ bị từ chối; nhân viên không có quyền catalog.manage bị chặn', async () => {
  assert.equal((await lookup('123')).status, 400);
  assert.equal((await lookup('9786041234560')).data.error.code, 'INVALID_ISBN');
  assert.equal((await api('GET', `/api/admin/editions/lookup?isbn=${NEW_ISBN}`, { token: ctx.staffToken })).status, 403);
});

test('sách đã có trong DB: trả INTERNAL, không gọi API ngoài', async () => {
  const [{ isbn }] = await query('SELECT isbn FROM Edition WHERE editionId = ?', [ctx.edition]);
  bookApi.calls = [];
  const r = await lookup(isbn);
  assert.equal(r.data.source, 'INTERNAL');
  assert.equal(r.data.existing.editionId, ctx.edition);
  assert.equal(bookApi.calls.length, 0);
});

test('Google Books có kết quả: chuẩn hóa, không trả giá', async () => {
  bookApi.google = {
    items: [
      {
        volumeInfo: {
          title: ' Dế Mèn ',
          authors: ['Tô Hoài'],
          publisher: 'Kim Đồng',
          pageCount: 160,
          publishedDate: '2019-05-01',
          categories: ['Fiction'],
          imageLinks: { thumbnail: 'http://x/c.jpg' },
        },
      },
    ],
  };
  const r = await lookup(NEW_ISBN);
  assert.equal(r.data.source, 'GOOGLE_BOOKS');
  assert.deepEqual(
    [r.data.book.title, r.data.book.authors, r.data.book.publishedYear, r.data.book.coverImageUrl],
    ['Dế Mèn', ['Tô Hoài'], 2019, 'https://x/c.jpg'],
  );
  assert.ok(!('listPrice' in r.data.book));
});

test('Google rỗng: dự phòng Open Library; cả hai rỗng: NONE để nhập tay', async () => {
  bookApi.google = { items: [] };
  bookApi.openLibrary = {
    [`ISBN:${OL_ISBN}`]: { title: 'OL Book', authors: [{ name: 'A' }], publishers: [{ name: 'NXB' }], number_of_pages: 99, publish_date: 'March 2001' },
  };
  const r = await lookup(OL_ISBN);
  assert.deepEqual([r.data.source, r.data.book.publisher, r.data.book.pageCount, r.data.book.publishedYear], ['OPEN_LIBRARY', 'NXB', 99, 2001]);
  bookApi.openLibrary = {};
  assert.equal((await lookup(mkIsbn(9))).data.source, 'NONE');
});

test('kết quả tra cứu được cache: lần hai không gọi API ngoài; không cache khi không tìm thấy', async () => {
  bookApi.google = { items: [{ volumeInfo: { title: 'Cache Me', authors: ['X'] } }] };
  bookApi.calls = [];
  assert.equal((await lookup(CACHE_ISBN)).data.source, 'GOOGLE_BOOKS');
  const callsAfterFirst = bookApi.calls.length;
  const r = await lookup(CACHE_ISBN);
  assert.deepEqual([r.data.source, r.data.book.title, bookApi.calls.length], ['GOOGLE_BOOKS', 'Cache Me', callsAfterFirst]);
  bookApi.google = { items: [] };
  bookApi.openLibrary = {};
  const miss = mkIsbn(8);
  await lookup(miss);
  const n = bookApi.calls.length;
  await lookup(miss);
  assert.ok(bookApi.calls.length > n);
});

test('tạo sách từ kết quả tra cứu: tự tải ảnh bìa về storage; lỗi tải thì vẫn tạo sách', async () => {
  const body = (isbn, cover) => ({
    isbn,
    title: 'Có bìa',
    authors: ['Tác giả'],
    publisher: 'NXB',
    format: 'Bìa mềm',
    listPrice: 90000,
    weightGram: 300,
    coverImageUrl: cover,
  });
  const url = 'https://covers.openlibrary.org/b/id/1-L.jpg';
  const ok = await api('POST', '/api/admin/editions', { body: body(COVER_ISBN, url), token: ctx.adminToken });
  assert.equal(ok.status, 201);
  assert.equal(ok.data.coverImported, true);
  const [{ coverImageUrl }] = await query('SELECT coverImageUrl FROM Edition WHERE editionId = ?', [ok.data.editionId]);
  assert.match(coverImageUrl, new RegExp(`covers/${ok.data.editionId}\\.webp`));

  bookApi.cover = false;
  const fail = await api('POST', '/api/admin/editions', { body: body(mkIsbn(7), url), token: ctx.adminToken });
  bookApi.cover = true;
  assert.equal(fail.status, 201);
  assert.equal(fail.data.coverImported, false);
});
