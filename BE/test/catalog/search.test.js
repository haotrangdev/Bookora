import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, mkEdition, newCustomer, query, uuid } from '../helpers.js';

before(setup);
after(teardown);

const tag = Math.random().toString(36).slice(2, 8);
const titles = async (q, extra = '') => (await api('GET', `/api/books?q=${encodeURIComponent(q)}${extra}`)).data.items.map((i) => i.title);

test('tìm kiếm: khớp tiêu đề, tác giả, nhà xuất bản có/không dấu, kể cả truy vấn ngắn', async () => {
  await mkEdition(`Hành Trình ${tag}`, 90000, 5, { authors: [`Đặng Quốc ${tag}`], publisher: `Nhà Xuất Bản Đông ${tag}` });
  await mkEdition(`Sách Khác ${tag}`, 70000, 5, { authors: [`Lê Văn ${tag}`], publisher: `NXB Tây ${tag}` });

  for (const q of [`hanh trinh ${tag}`, `Hành Trình ${tag}`, `dang quoc ${tag}`, `Đặng Quốc ${tag}`, `nha xuat ban dong ${tag}`, `Nhà Xuất Bản Đông ${tag}`]) {
    const t = await titles(q);
    assert.equal(t.length, 1, q);
    assert.match(t[0], /Hành Trình/, q);
  }
  assert.equal((await titles(`khong-co-ma-nay-${tag}`)).length, 0);

  const r = await api('GET', `/api/books?q=${encodeURIComponent('Hành Trình')}`);
  assert.ok(r.data.items.length >= 1);
  assert.equal(r.data.total, r.data.items.length);

  const short = await api('GET', '/api/books?q=zq');
  assert.equal(short.status, 200);
  const one = await api('GET', `/api/books?q=${encodeURIComponent('Đ')}`);
  assert.equal(one.status, 200);
  assert.ok(one.data.items.length >= 1);
});

test('tìm kiếm: ISBN, bộ lọc và facets cùng tồn tại với từ khóa', async () => {
  const id = await mkEdition(`Lọc ${tag}`, 120000, 5, { authors: [`Tác Giả Lọc ${tag}`], categories: [`Loại Lọc ${tag}`] });
  const [{ isbn }] = await query('SELECT isbn FROM Edition WHERE editionId = ?', [id]);
  const byIsbn = await api('GET', `/api/books?q=${isbn}`);
  assert.equal(byIsbn.data.items.length, 1);
  assert.equal(byIsbn.data.items[0].editionId, id);

  const f = await api('GET', `/api/books?q=${encodeURIComponent(`tac gia loc ${tag}`)}&minPrice=100000&maxPrice=130000&inStock=1`);
  assert.equal(f.status, 200, JSON.stringify(f.data));
  assert.equal(f.data.items.length, 1);
  const miss = await api('GET', `/api/books?q=${encodeURIComponent(`tac gia loc ${tag}`)}&minPrice=200000`);
  assert.equal(miss.data.items.length, 0);

  const facets = await api('GET', `/api/books/facets?q=${encodeURIComponent(`tac gia loc ${tag}`)}`);
  assert.equal(facets.status, 200);
  assert.equal(facets.data.categories.length, 1);
  assert.equal(facets.data.price.min, 120000);

  const s = await api('GET', `/api/books/suggest?q=${encodeURIComponent(`loc ${tag}`)}&limit=5`);
  assert.equal(s.status, 200);
  assert.equal(s.data.length, 1);
});

test('danh sách: mỗi kiểu sắp xếp trả đúng thứ tự và mỗi tác phẩm một dòng', async () => {
  const cat = `Loại Sắp Xếp ${tag}`;
  const a = await mkEdition(`Sắp A ${tag}`, 50000, 5, { categories: [cat] });
  const b = await mkEdition(`Sắp B ${tag}`, 80000, 5, { categories: [cat], salePrice: 40000 });
  const c = await mkEdition(`Sắp C ${tag}`, 60000, 5, { categories: [cat] });
  const [{ categoryId }] = await query('SELECT categoryId FROM Category WHERE name = ?', [cat]);
  const ids = async (sort) => (await api('GET', `/api/books?categoryId=${categoryId}&sort=${sort}`)).data.items.map((i) => i.editionId);

  assert.deepEqual(await ids('price_asc'), [b, a, c]);
  assert.deepEqual(await ids('price_desc'), [c, a, b]);
  assert.equal((await ids('newest')).length, 3);
  assert.equal((await ids('shelf')).length, 3);
  assert.deepEqual((await ids('discount'))[0], b);

  const { customerId } = await newCustomer('srt');
  const orderId = uuid();
  await query(
    `INSERT INTO Orders (orderId, orderCode, customerId, orderStatus, subtotal, totalAmount, paymentMethod, shippingAddressSnapshot, completedAt)
     VALUES (?, ?, ?, 'COMPLETED', 180000, 180000, 'COD', '{}', NOW())`,
    [orderId, `DH${Math.random().toString(36).slice(2, 10).toUpperCase()}`, customerId],
  );
  await query('INSERT INTO OrderItem (orderItemId, orderId, editionId, quantity, unitPrice, lineTotal) VALUES (UUID(), ?, ?, 3, 60000, 180000)', [orderId, c]);
  assert.equal((await ids('bestseller'))[0], c);
  const trending = await api('GET', `/api/books?categoryId=${categoryId}&trending=1`);
  assert.deepEqual(
    trending.data.items.map((i) => i.editionId),
    [c],
  );
});

test('sách liên quan: cùng tác giả trước, rồi cùng thể loại, mới nhất trước, ổn định', async () => {
  const au = `Tác Giả Liên Quan ${tag}`;
  const cat = `Loại Liên Quan ${tag}`;
  const main = await mkEdition(`Gốc ${tag}`, 50000, 5, { authors: [au], categories: [cat] });
  const sameAuthor = await mkEdition(`Cùng tác giả ${tag}`, 50000, 5, { authors: [au] });
  const sameCats = [];
  for (let i = 0; i < 3; i++) sameCats.push(await mkEdition(`Cùng loại ${i} ${tag}`, 50000, 5, { categories: [cat] }));
  const workOf = async (id) => (await query('SELECT workId FROM Edition WHERE editionId = ?', [id]))[0].workId;
  const [w, wa] = [await workOf(main), await workOf(sameAuthor)];
  for (let i = 0; i < 3; i++) await query('UPDATE Work SET createdAt = ? WHERE workId = ?', [`2020-01-0${i + 1} 00:00:00`, await workOf(sameCats[i])]);
  const get = async () => (await api('GET', `/api/books/${w}`)).data.related.map((r) => r.workId);
  const first = await get();
  assert.equal(first[0], wa);
  assert.deepEqual(first.slice(1), [await workOf(sameCats[2]), await workOf(sameCats[1]), await workOf(sameCats[0])]);
  assert.deepEqual(await get(), first);
});
