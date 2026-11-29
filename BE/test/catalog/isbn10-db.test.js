import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, rnd, placeOrder, orderRow, query } from '../helpers.js';
import { isbn10To13 } from '../../src/utils/text.js';

before(setup);
after(teardown);

const A = () => ({ token: ctx.adminToken });
const S = () => ({ token: ctx.staffToken });
const check10 = (d9) => {
  const c = (11 - (d9.split('').reduce((s, ch, i) => s + Number(ch) * (10 - i), 0) % 11)) % 11;
  return c === 10 ? 'X' : String(c);
};
const mkIsbn10 = (wantX) => {
  for (;;) {
    const d9 = '604' + String(Math.floor(Math.random() * 1e6)).padStart(6, '0');
    if ((check10(d9) === 'X') === wantX) return d9 + check10(d9);
  }
};
const create = (isbn, title) =>
  api('POST', '/api/admin/editions', {
    ...A(),
    body: {
      isbn,
      title: `${title} ${rnd}`,
      authors: ['TG'],
      categories: ['Test'],
      publisher: `NXB T ${rnd}`,
      format: 'Bìa mềm',
      listPrice: 90000,
      weightGram: 200,
    },
  });

const I10 = mkIsbn10(false);
const IX = mkIsbn10(true);
let workA, edA, edX;

test('tạo sách bằng ISBN-10 (có gạch, có X): lưu ISBN-13; trùng ISBN-13 tương ứng bị chặn; sai số kiểm tra bị từ chối', async () => {
  const a = await create(`${I10.slice(0, 1)}-${I10.slice(1, 4)}-${I10.slice(4, 9)}-${I10.slice(9)}`, 'Sách isbn10 thường');
  assert.equal(a.status, 201, JSON.stringify(a.data));
  edA = a.data.editionId;
  workA = a.data.workId;
  assert.equal((await query('SELECT isbn FROM Edition WHERE editionId = ?', [edA]))[0].isbn, isbn10To13(I10));

  const x = await create(IX.toLowerCase(), 'Sách isbn10 chữ X');
  assert.equal(x.status, 201, JSON.stringify(x.data));
  edX = x.data.editionId;
  assert.equal((await query('SELECT isbn FROM Edition WHERE editionId = ?', [edX]))[0].isbn, isbn10To13(IX));

  const dup = await create(isbn10To13(I10), 'Trùng ISBN-13');
  assert.equal(dup.status, 409);

  const wrong = I10.slice(0, 9) + ((Number(I10[9]) + 1) % 10);
  const bad = await create(wrong, 'Sai số kiểm tra');
  assert.equal(bad.status, 422);
  assert.equal(bad.data.error.code, 'INVALID_ISBN');
  assert.match(bad.data.error.message, /ISBN-10 hoặc ISBN-13/);
});

test('tra ISBN (admin): ISBN-10 và ISBN-13 cùng ra bản ghi nội bộ, X cũng được', async () => {
  for (const isbn of [I10, isbn10To13(I10), IX]) {
    const r = await api('GET', `/api/admin/editions/lookup?isbn=${isbn}`, A());
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.source, 'INTERNAL');
  }
  const bad = await api('GET', `/api/admin/editions/lookup?isbn=${I10.slice(0, 9)}${I10[9] === '0' ? '1' : '0'}`, A());
  assert.equal(bad.data.error.code, 'INVALID_ISBN');
});

test('tìm kiếm và gợi ý: gõ ISBN-10 (kể cả X, có gạch) ra đúng sách; gõ dở vẫn LIKE', async () => {
  for (const q of [I10, `${I10.slice(0, 1)}-${I10.slice(1, 4)}-${I10.slice(4)}`, isbn10To13(I10), isbn10To13(I10).slice(0, 10)]) {
    const s = await api('GET', `/api/books?q=${encodeURIComponent(q)}`);
    assert.ok(
      s.data.items.some((i) => i.workId === workA),
      `search ${q}`,
    );
    const g = await api('GET', `/api/books/suggest?q=${encodeURIComponent(q)}`);
    assert.ok(
      g.data.some((i) => i.workId === workA),
      `suggest ${q}`,
    );
  }
  const x = await api('GET', `/api/books?q=${IX}`);
  assert.equal(x.data.items.length, 1);
  assert.equal(x.data.items[0].title, `Sách isbn10 chữ X ${rnd}`);
});

test('chi tiết sách và so sánh ấn bản có isbn10 (X giữ nguyên), ISBN-13 đầu 979 thì null', async () => {
  const d = await api('GET', `/api/books/${workA}`);
  assert.equal(d.data.editions[0].isbn10, I10);
  const wx = (await query('SELECT workId FROM Edition WHERE editionId = ?', [edX]))[0].workId;
  const dx = await api('GET', `/api/books/${wx}`);
  assert.equal(dx.data.editions[0].isbn10, IX);
  const cmp = await api('GET', `/api/books/${wx}/editions`);
  assert.equal(cmp.data[0].isbn10, IX);

  const e979 = await create('9791032305690', 'Sách 979');
  assert.equal(e979.status, 201, JSON.stringify(e979.data));
  const d979 = await api('GET', `/api/books/${e979.data.workId}`);
  assert.equal(d979.data.editions[0].isbn10, null);
  assert.equal((await api('GET', `/api/books/${e979.data.workId}/editions`)).data[0].isbn10, null);
});

test('POS: tra mã vạch và tìm nhanh bằng ISBN-10 / ISBN-13 / X; bán bằng ISBN-10', async () => {
  await query('UPDATE Inventory SET qtyOnHand = 20 WHERE editionId IN (?, ?)', [edA, edX]);
  for (const isbn of [I10, isbn10To13(I10)]) {
    const l = await api('GET', `/api/staff/pos/lookup?isbn=${isbn}`, S());
    assert.equal(l.status, 200, JSON.stringify(l.data));
    assert.equal(l.data.editionId, edA);
  }
  assert.equal((await api('GET', `/api/staff/pos/lookup?isbn=${IX}`, S())).data.editionId, edX);
  for (const q of [I10, IX, isbn10To13(IX)]) {
    const s = await api('GET', `/api/staff/pos/search?q=${q}`, S());
    assert.equal(s.status, 200);
    assert.ok(
      s.data.some((i) => i.editionId === edA || i.editionId === edX),
      `pos search ${q}`,
    );
  }
  const sale = await api('POST', '/api/staff/pos/sales', { ...S(), body: { paymentMethod: 'CASH', lines: [{ isbn: IX, quantity: 2 }] } });
  assert.equal(sale.status, 201, JSON.stringify(sale.data));
  assert.equal((await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ?', [edX]))[0].qtyOnHand, 18);
});

test('quét đóng gói: quét ISBN-10 (kể cả X) khớp dòng hàng; mã lạ vào unexpected', async () => {
  const { order } = await placeOrder('COD', { qty: 2, editionId: edX });
  await api('POST', `/api/staff/orders/${order.orderId}/confirm`, S());
  if ((await orderRow(order.orderId)).orderStatus !== 'CONFIRMED')
    await query(`UPDATE Orders SET orderStatus = 'CONFIRMED' WHERE orderId = ?`, [order.orderId]);
  const r = await api('POST', `/api/staff/orders/${order.orderId}/packing`, { ...S(), body: { isbns: [IX, isbn10To13(IX)] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.complete, true);
  assert.deepEqual(r.data.lines, [{ isbn: isbn10To13(IX), expected: 2, scanned: 2 }]);
  const odd = await api('POST', `/api/staff/orders/${order.orderId}/packing`, { ...S(), body: { isbns: [I10, IX] } });
  assert.deepEqual(odd.data.unexpected, [isbn10To13(I10)]);
  assert.equal(odd.data.complete, false);
});
