import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, query, placeOrder, orderRow } from '../helpers.js';

before(setup);
after(teardown);

const admin = () => ({ token: ctx.adminToken });
const status = async (id) => (await query('SELECT businessStatus, salePrice, recalledAt FROM Edition WHERE editionId = ?', [id]))[0];

test('thu hồi theo ISBN: ngừng bán, gỡ giá KM, dọn giỏ, hủy đặt trước, báo ngoại lệ đơn đang giữ; không mở bán lại khi chưa gỡ', async () => {
  const id = await mkEdition('Sách thu hồi', 100000, 5);
  await query('UPDATE Edition SET salePrice = 80000 WHERE editionId = ?', [id]);
  const { order } = await placeOrder('COD', { editionId: id });
  assert.equal((await api('POST', '/api/cart/items', { token: ctx.customerToken, body: { editionId: id, quantity: 1 } })).status, 201);

  assert.equal((await api('POST', `/api/admin/editions/${id}/recall`, { ...admin(), body: { reason: 'x' } })).status, 400);
  const r = await api('POST', `/api/admin/editions/${id}/recall`, { ...admin(), body: { reason: 'Quyết định thu hồi số 01' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([r.data.cartsCleared, r.data.ordersFlagged], [1, 1]);
  const s = await status(id);
  assert.deepEqual([s.businessStatus, s.salePrice, !!s.recalledAt], ['DISCONTINUED', null, true]);
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM ExceptionItem WHERE type = 'EDITION_RECALLED' AND refId = ?`, [order.orderId]);
  assert.equal(n, 1);
  assert.equal((await orderRow(order.orderId)).orderStatus === 'CANCELLED', false);

  assert.equal((await api('POST', `/api/admin/editions/${id}/recall`, { ...admin(), body: { reason: 'lần hai' } })).status, 409);
  const reopen = await api('PATCH', `/api/admin/editions/${id}`, { ...admin(), body: { businessStatus: 'ON_SALE', reason: 'thử mở bán' } });
  assert.equal(reopen.data.error?.code, 'EDITION_RECALLED');
  assert.equal((await api('POST', '/api/cart/items', { token: ctx.customerToken, body: { editionId: id, quantity: 1 } })).status, 404);
  assert.equal((await api('POST', `/api/admin/editions/${id}/recall`, { token: ctx.staffToken, body: { reason: 'nhân viên' } })).status, 403);

  const lift = await api('POST', `/api/admin/editions/${id}/recall/lift`, { ...admin(), body: { reason: 'Đã có xác nhận cho phép phát hành' } });
  assert.equal(lift.status, 200);
  assert.deepEqual([(await status(id)).businessStatus, (await status(id)).recalledAt], ['HIDDEN', null]);
  assert.equal((await api('POST', `/api/admin/editions/${id}/recall/lift`, { ...admin(), body: { reason: 'lần hai' } })).status, 409);
});

test('lọc sách ngoại văn: language, foreign; ngôn ngữ trống tính là tiếng Việt; facet languages', async () => {
  const vi = await mkEdition('Sách Việt LG', 50000, 1);
  const en = await mkEdition('Sách Anh LG', 50000, 1);
  const [{ workId }] = await query('SELECT workId FROM Edition WHERE editionId = ?', [en]);
  await query(`UPDATE Work SET language = 'EN' WHERE workId = ?`, [workId]);
  const ids = async (qs) => (await api('GET', `/api/books?${qs}`)).data.items.map((x) => x.editionId);
  assert.ok((await ids('foreign=1&q=LG')).includes(en));
  assert.ok(!(await ids('foreign=1&q=LG')).includes(vi));
  assert.ok((await ids('language=vi&q=LG')).includes(vi));
  assert.ok((await ids('language=en&q=LG')).includes(en));
  const f = await api('GET', '/api/books/facets?q=LG');
  assert.deepEqual(f.data.languages.map((x) => x.value).sort(), ['en', 'vi']);
});
