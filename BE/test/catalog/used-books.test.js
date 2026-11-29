import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, resetGhn, placeOrder, shipRow, sepayHook, sepayPayload, ghnHook, api, ctx, mkEdition, query } from '../helpers.js';
import { ensureShipment } from '../../src/modules/shipment/index.js';
import { isValidIsbn13 } from '../../src/utils/text.js';

before(setup);
after(teardown);

const mkUsed = async (title) => {
  const src = await mkEdition(title, 100000, 5);
  const r = await api('POST', `/api/admin/editions/${src}/used`, {
    token: ctx.adminToken,
    body: { conditionNote: 'Tương đương 80% hàng mới', listPrice: 40000 },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  await query('UPDATE Inventory SET qtyOnHand = 10 WHERE editionId = ?', [r.data.editionId]);
  return { src, used: r.data };
};

test('tạo sách cũ: ISBN nội bộ hợp lệ, cùng tác phẩm, không làm đại diện danh sách, lọc được', async () => {
  const { src, used } = await mkUsed('Cũ');
  assert.ok(isValidIsbn13(used.isbn) && used.isbn.startsWith('29'));
  const [a, b] = await query('SELECT workId, conditionType FROM Edition WHERE editionId IN (?,?) ORDER BY conditionType', [src, used.editionId]);
  assert.equal(a.workId, b.workId);

  const list = await api('GET', `/api/books?q=${encodeURIComponent('Cũ')}`);
  const row = list.data.items.find((i) => i.workId === used.workId);
  assert.equal(row.editionId, src);
  assert.equal(row.condition.type, 'NEW');
  const only = await api('GET', '/api/books?condition=USED');
  const u = only.data.items.find((i) => i.workId === used.workId);
  assert.equal(u.editionId, used.editionId);
  assert.equal(u.condition.note, 'Tương đương 80% hàng mới');

  const detail = (await api('GET', `/api/books/${used.workId}`)).data.editions.find((e) => e.editionId === used.editionId);
  assert.equal(detail.conditionType, 'USED');
  assert.equal(
    (await api('POST', `/api/admin/editions/${used.editionId}/used`, { token: ctx.adminToken, body: { conditionNote: 'abc', listPrice: 1000 } })).status,
    422,
  );
});

test('sách cũ: chặn đổi trả vì lỗi / đổi ý, vẫn nhận giao sai', async () => {
  resetGhn();
  const { used } = await mkUsed('Cũ2');
  const { c, order } = await placeOrder('SEPAY', { editionId: used.editionId });
  await sepayHook(sepayPayload(order));
  await ensureShipment(order.orderId);
  await ghnHook((await shipRow(order.orderId)).ghnOrderCode, 'delivered', new Date(Date.now() + 2000));
  const req = (reason) => api('POST', '/api/returns', { token: c.token, body: { orderId: order.orderId, reason } });
  const defect = await req('DEFECT');
  assert.equal(defect.status, 409);
  assert.equal(defect.data.error.code, 'RETURN_USED_BOOK');
  assert.equal((await req('CHANGED_MIND')).status, 409);
  assert.equal((await req('WRONG_ITEM')).status, 201);
});
