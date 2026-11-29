import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, newCustomer, query, uuid, rnd } from '../helpers.js';

let supplierId, edA, edB, isbnB;
const staff = () => ({ token: ctx.staffToken });
const create = (body) => api('POST', '/api/purchase-orders', { ...staff(), body });
const poCount = async (id) => (await query('SELECT COUNT(*) AS n FROM PurchaseOrder WHERE supplierId = ?', [id]))[0].n;

before(async () => {
  await setup();
  edA = await mkEdition('Sách đặt hàng A', 100000, 0);
  edB = await mkEdition('Sách đặt hàng B', 120000, 0);
  isbnB = (await query('SELECT isbn FROM Edition WHERE editionId = ?', [edB]))[0].isbn;
  const sup = await api('POST', '/api/suppliers', {
    ...staff(),
    body: { name: `NCC đặt hàng ${rnd}`, phone: '0901234567', address: '12 Lê Lợi, Q1', leadTimeDays: 3 },
  });
  assert.equal(sup.status, 201);
  supplierId = sup.data.supplierId;
});
after(teardown);

test('chỉ nhân viên/quản trị viên lập được phiếu đặt hàng; khách và người chưa đăng nhập bị chặn', async () => {
  const body = { supplierId, lines: [{ editionId: edA, quantity: 5 }] };
  assert.equal((await api('POST', '/api/purchase-orders', { body })).status, 401);
  const customer = await newCustomer('po');
  assert.equal((await api('POST', '/api/purchase-orders', { token: customer.token, body })).status, 403);
  assert.equal((await api('POST', '/api/purchase-orders', { token: ctx.adminToken, body })).status, 201);
});

test('tạo phiếu: dòng theo editionId và theo ISBN; xem chi tiết; số lượng đã nhận bắt đầu từ 0', async () => {
  const before = await poCount(supplierId);
  const r = await create({
    supplierId,
    lines: [
      { editionId: edA, quantity: 10 },
      { isbn: isbnB, quantity: 4 },
    ],
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.status, 'OPEN');
  assert.match(r.data.poCode, /^PO/);
  assert.equal(await poCount(supplierId), before + 1);

  const d = await api('GET', `/api/purchase-orders/${r.data.purchaseOrderId}`, staff());
  assert.equal(d.status, 200);
  assert.equal(d.data.supplierName, `NCC đặt hàng ${rnd}`);
  assert.equal(d.data.details.length, 2);
  const byEdition = Object.fromEntries(d.data.details.map((x) => [x.editionId, x]));
  assert.equal(byEdition[edA].qtyOrdered, 10);
  assert.equal(byEdition[edB].qtyOrdered, 4);
  assert.ok(d.data.details.every((x) => x.qtyReceived === 0));
});

test('dữ liệu sai bị từ chối: thiếu dòng, số lượng không hợp lệ, nhà cung cấp lạ', async () => {
  assert.equal((await create({ supplierId, lines: [] })).status, 400);
  assert.equal((await create({ supplierId, lines: [{ editionId: edA, quantity: 0 }] })).status, 400);
  assert.equal((await create({ supplierId, lines: [{ quantity: 3 }] })).status, 400);
  const unknown = await create({ supplierId: uuid(), lines: [{ editionId: edA, quantity: 1 }] });
  assert.equal(unknown.status, 404);
});

test('dòng hàng không hợp lệ: báo lỗi 422 và không để lại phiếu nào', async () => {
  const before = await poCount(supplierId);
  const r = await create({
    supplierId,
    lines: [
      { editionId: edA, quantity: 2 },
      { editionId: uuid(), quantity: 1 },
    ],
  });
  assert.equal(r.status, 422);
  assert.equal(r.data.error.code, 'INVALID_LINES');
  assert.equal(await poCount(supplierId), before);
});

test('nhà cung cấp ngừng hợp tác thì không lập được phiếu mới', async () => {
  const sup = await api('POST', '/api/suppliers', {
    ...staff(),
    body: { name: `NCC ngừng ${rnd}`, phone: '0907654321', address: '5 Hai Bà Trưng, Q1', leadTimeDays: 2 },
  });
  await query(`UPDATE Supplier SET status = 'INACTIVE' WHERE supplierId = ?`, [sup.data.supplierId]);
  const r = await create({ supplierId: sup.data.supplierId, lines: [{ editionId: edA, quantity: 1 }] });
  assert.equal(r.status, 422);
  assert.equal(r.data.error.code, 'SUPPLIER_INACTIVE');
});

test('danh sách lọc theo trạng thái và nhà cung cấp; tra phiếu đang chờ nhận theo ISBN', async () => {
  const mine = await api('GET', `/api/purchase-orders?supplierId=${supplierId}`, staff());
  assert.equal(mine.status, 200);
  assert.ok(mine.data.items.length >= 2);
  assert.ok(mine.data.items.every((x) => x.supplierId === supplierId && x.supplierName));
  assert.equal((await api('GET', `/api/purchase-orders?supplierId=${supplierId}&status=CANCELLED`, staff())).data.items.length, 0);
  assert.equal((await api('GET', '/api/purchase-orders?status=KHONG_CO', staff())).status, 400);

  const found = await api('GET', `/api/purchase-orders/lookup?isbn=${isbnB}`, staff());
  assert.equal(found.status, 200);
  assert.ok(found.data.items.some((x) => x.supplierId === supplierId && x.qtyOrdered === 4 && x.qtyReceived === 0));
});

test('hủy phiếu: ghi thời điểm đóng; không hủy lần hai; không hủy phiếu đã nhận đủ; phiếu lạ báo 404', async () => {
  const mk = async () => (await create({ supplierId, lines: [{ isbn: isbnB, quantity: 1 }] })).data.purchaseOrderId;
  const id = await mk();
  const c = await api('POST', `/api/purchase-orders/${id}/cancel`, { ...staff(), body: { reason: 'Nhà cung cấp hết hàng' } });
  assert.equal(c.status, 200);
  assert.equal(c.data.status, 'CANCELLED');
  const row = (await query('SELECT status, closedAt FROM PurchaseOrder WHERE purchaseOrderId = ?', [id]))[0];
  assert.equal(row.status, 'CANCELLED');
  assert.ok(row.closedAt);

  const again = await api('POST', `/api/purchase-orders/${id}/cancel`, { ...staff(), body: {} });
  assert.equal(again.status, 409);
  assert.equal(again.data.error.code, 'PO_NOT_OPEN');

  const lookup = await api('GET', `/api/purchase-orders/lookup?isbn=${isbnB}`, staff());
  assert.ok(!lookup.data.items.some((x) => x.purchaseOrderId === id), 'phiếu đã hủy không còn trong danh sách chờ nhận');

  const partial = await mk();
  await query(`UPDATE PurchaseOrder SET status = 'PARTIALLY_RECEIVED' WHERE purchaseOrderId = ?`, [partial]);
  assert.equal((await api('POST', `/api/purchase-orders/${partial}/cancel`, { ...staff(), body: {} })).status, 200);

  const received = await mk();
  await query(`UPDATE PurchaseOrder SET status = 'RECEIVED' WHERE purchaseOrderId = ?`, [received]);
  assert.equal((await api('POST', `/api/purchase-orders/${received}/cancel`, { ...staff(), body: {} })).data.error.code, 'PO_NOT_OPEN');

  assert.equal((await api('POST', `/api/purchase-orders/${uuid()}/cancel`, { ...staff(), body: {} })).status, 404);
  assert.equal((await api('GET', `/api/purchase-orders/${uuid()}`, staff())).status, 404);
});
