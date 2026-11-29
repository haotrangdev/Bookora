import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, resetGhn, ghn, placeOrder, orderRow, shipRow, inv, newCustomer, api, ctx, query, uuid } from '../helpers.js';
import { ensureShipment } from '../../src/modules/shipment/index.js';
import { cancelExpiredPickups } from '../../src/modules/order/index.js';
import { invalidateParams } from '../../src/lib/params.js';

before(setup);
beforeEach(resetGhn);
after(teardown);

const patchAddr = (c, orderId, body) => api('PATCH', `/api/orders/${orderId}/address`, { token: c.token, body });
const staff = (method, path, body) => api(method, path, { token: ctx.staffToken, body });

async function pickupOrder(paymentMethod = 'COD') {
  const c = await newCustomer('pk');
  await api('POST', '/api/cart/items', { token: c.token, body: { editionId: ctx.edition, quantity: 2 } });
  const q = await api('POST', '/api/checkout/quote', { token: c.token, body: { fulfillment: 'PICKUP' } });
  assert.equal(q.status, 200, JSON.stringify(q.data));
  const o = await api('POST', '/api/orders', {
    token: c.token,
    headers: { 'idempotency-key': `k-${uuid()}` },
    body: { fulfillment: 'PICKUP', paymentMethod, expectedTotal: q.data.total },
  });
  assert.equal(o.status, 201, JSON.stringify(o.data));
  return { c, q: q.data, order: o.data };
}

test('sửa địa chỉ: chỉ chủ đơn, trước đóng gói; có vận đơn thì cập nhật GHN; đã đóng gói thì 409', async () => {
  const { c, order } = await placeOrder('COD');
  const other = await newCustomer('x');
  assert.equal((await patchAddr(other, order.orderId, { phone: '0912345678' })).status, 404);
  assert.equal((await patchAddr(c, order.orderId, {})).status, 400);

  await ensureShipment(order.orderId);
  const ship = await shipRow(order.orderId);
  const r = await patchAddr(c, order.orderId, { receiverName: 'Trần B', phone: '0912345678', detail: '99 Nguyễn Huệ' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const upd = ghn.calls.find((x) => x.path === '/v2/shipping-order/update');
  assert.equal(upd.body.order_code, ship.ghnOrderCode);
  assert.equal(upd.body.to_phone, '0912345678');
  const snap = (await orderRow(order.orderId)).shippingAddressSnapshot;
  assert.equal(snap.receiverName, 'Trần B');
  assert.ok(snap.ghnWardCode);
  assert.equal((await query(`SELECT COUNT(*) AS n FROM AuditLog WHERE action = 'UPDATE_ADDRESS' AND entityId = ?`, [order.orderId]))[0].n, 1);

  await staff('POST', `/api/staff/orders/${order.orderId}/packing`, {
    isbns: [(await query('SELECT isbn FROM Edition WHERE editionId = ?', [ctx.edition]))[0].isbn],
  });
  const late = await patchAddr(c, order.orderId, { detail: 'Số 1' });
  assert.equal(late.status, 409);
  assert.equal(late.data.error.code, 'ORDER_NOT_EDITABLE');
});

test('sửa địa chỉ bởi nhân viên: bắt buộc lý do', async () => {
  const { order } = await placeOrder('COD');
  assert.equal((await staff('PATCH', `/api/staff/orders/${order.orderId}/address`, { detail: 'Số 5' })).status, 400);
  const r = await staff('PATCH', `/api/staff/orders/${order.orderId}/address`, { detail: 'Số 5', reason: 'Khách gọi đổi' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await orderRow(order.orderId)).shippingAddressSnapshot.detail, 'Số 5');
});

test('nhận tại quầy: không phí ship, không tạo vận đơn, bàn giao trừ kho và hoàn tất; COD thu tại quầy', async () => {
  const before = await inv(ctx.edition);
  const { q, order } = await pickupOrder('COD');
  assert.equal(q.pickup, true);
  assert.equal(q.shippingFee, 0);
  assert.equal(q.address, null);
  assert.equal(order.fulfillment, 'PICKUP');
  assert.equal(order.orderStatus, 'CONFIRMED');
  assert.equal((await inv(ctx.edition)).qtyReserved, before.qtyReserved + 2);

  assert.deepEqual(await ensureShipment(order.orderId), { created: false });
  assert.equal(await shipRow(order.orderId), undefined);
  assert.equal((await patchAddr({ token: ctx.staffToken }, order.orderId, { detail: 'x' })).status, 403);

  assert.equal((await staff('POST', `/api/staff/orders/${order.orderId}/pickup-ready`)).data.orderStatus, 'PACKING');
  const done = await staff('POST', `/api/staff/orders/${order.orderId}/pickup`);
  assert.equal(done.status, 200, JSON.stringify(done.data));
  const row = await orderRow(order.orderId);
  assert.equal(row.orderStatus, 'COMPLETED');
  assert.equal(row.paymentStatus, 'COD_COLLECTED');
  assert.equal(row.shippingStatus, 'DELIVERED');
  const after = await inv(ctx.edition);
  assert.equal(after.qtyOnHand, before.qtyOnHand - 2);
  assert.equal(after.qtyReserved, before.qtyReserved);
  assert.equal((await staff('POST', `/api/staff/orders/${order.orderId}/pickup`)).status, 409);
});

test('nhận tại quầy: đơn giao tận nơi không bàn giao được; hủy đơn trả hàng giữ', async () => {
  const { order: ship } = await placeOrder('COD');
  assert.equal((await staff('POST', `/api/staff/orders/${ship.orderId}/pickup`)).data.error.code, 'NOT_PICKUP_ORDER');

  const before = await inv(ctx.edition);
  const { c, order } = await pickupOrder('COD');
  const r = await api('POST', `/api/orders/${order.orderId}/cancel`, { token: c.token, body: {} });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await inv(ctx.edition)).qtyReserved, before.qtyReserved);
});

test('liên hệ CSKH: khách không đăng nhập gửi theo mã đơn + SĐT; sai SĐT thì không gắn đơn; nhân viên trả lời', async () => {
  const { order } = await placeOrder('COD');
  const body = { name: 'Lan', email: 'lan@example.com', category: 'ORDER', message: 'Cho mình hỏi khi nào giao đơn này?', orderCode: order.orderCode };
  const bad = await api('POST', '/api/support', { body: { ...body, phone: '0999999999' } });
  assert.equal(bad.status, 201);
  assert.equal(bad.data.linkedOrder, false);
  const ok = await api('POST', '/api/support', { body: { ...body, phone: '0901234567' } });
  assert.equal(ok.data.linkedOrder, true);
  assert.equal((await api('POST', '/api/support', { body: { ...body, message: 'ngắn' } })).status, 400);

  assert.equal((await api('GET', '/api/staff/support')).status, 401);
  const list = await staff('GET', '/api/staff/support?status=OPEN');
  assert.ok(list.data.items.some((t) => t.ticketId === ok.data.ticketId));
  assert.equal((await staff('POST', `/api/staff/support/${ok.data.ticketId}/reply`, { reply: 'Đơn sẽ giao trong 2 ngày.' })).data.status, 'CLOSED');
  assert.equal((await staff('POST', `/api/staff/support/${ok.data.ticketId}/reply`, { reply: 'Lần nữa' })).status, 409);
  const [{ messageId }] = await query(`SELECT messageId FROM TicketMessage WHERE ticketId = ? AND authorType = 'STAFF'`, [ok.data.ticketId]);
  const mail = await query(`SELECT toEmail FROM EmailOutbox WHERE dedupeKey = ?`, [`ticket-reply:${messageId}`]);
  assert.equal(mail[0].toEmail, 'lan@example.com');
});

test('liên hệ CSKH: khách đăng nhập tự gắn đơn của mình và xem lại yêu cầu', async () => {
  const { c, order } = await placeOrder('COD');
  const r = await api('POST', '/api/support', {
    token: c.token,
    body: { name: 'A', email: c.email, category: 'RETURN', message: 'Mình muốn đổi sách giao nhầm', orderCode: order.orderCode },
  });
  assert.equal(r.data.linkedOrder, true);
  const mine = await api('GET', '/api/support/mine', { token: c.token });
  assert.equal(mine.data.length, 1);
});

test('nhận tại quầy: job tự hủy đơn quá hạn nhận, trả hàng giữ; tính từ lúc sẵn sàng, đơn đã bàn giao và đơn giao tận nơi không bị động tới; 0 là tắt', async () => {
  const set = async (v) => {
    await query(`UPDATE SystemParameter SET paramValue = ? WHERE paramKey = 'PICKUP_HOLD_DAYS'`, [v]);
    invalidateParams();
  };
  await set('7');
  const before = await inv(ctx.edition);
  const old = (id, days) => query(`UPDATE Orders SET confirmedAt = NOW() - INTERVAL ? DAY WHERE orderId = ?`, [days, id]);

  const { order: stale } = await pickupOrder('COD');
  const { order: ready } = await pickupOrder('COD');
  const { order: done } = await pickupOrder('COD');
  const { order: ship } = await placeOrder('COD');
  const [{ q: shipQty }] = await query('SELECT SUM(quantity) AS q FROM OrderItem WHERE orderId = ?', [ship.orderId]);
  await staff('POST', `/api/staff/orders/${ready.orderId}/pickup-ready`);
  await staff('POST', `/api/staff/orders/${done.orderId}/pickup`);
  for (const o of [stale, ready, done, ship]) await old(o.orderId, 30);
  await query(`UPDATE Orders SET createdAt = NOW() - INTERVAL 30 DAY WHERE orderId IN (?)`, [[stale.orderId, ship.orderId]]);

  await set('0');
  assert.equal((await cancelExpiredPickups()).cancelled, 0);
  await set('7');
  assert.equal((await cancelExpiredPickups()).cancelled, 1);
  assert.equal((await orderRow(stale.orderId)).orderStatus, 'CANCELLED');
  assert.equal((await orderRow(stale.orderId)).cancelReason, 'Quá hạn nhận hàng tại quầy');
  assert.equal((await orderRow(ready.orderId)).orderStatus, 'PACKING');
  assert.equal((await orderRow(done.orderId)).orderStatus, 'COMPLETED');
  assert.notEqual((await orderRow(ship.orderId)).orderStatus, 'CANCELLED');
  assert.equal((await inv(ctx.edition)).qtyReserved, before.qtyReserved + 2 + Number(shipQty));

  await query(`UPDATE Orders SET pickupReadyAt = NOW() - INTERVAL 8 DAY WHERE orderId = ?`, [ready.orderId]);
  await Promise.all([cancelExpiredPickups(), cancelExpiredPickups()]);
  assert.equal((await orderRow(ready.orderId)).orderStatus, 'CANCELLED');
  assert.equal((await inv(ctx.edition)).qtyReserved, before.qtyReserved + Number(shipQty));
  assert.equal((await query(`SELECT COUNT(*) AS n FROM EmailOutbox WHERE dedupeKey = ?`, [`order-cancelled:${ready.orderId}`]))[0].n, 1);
});
