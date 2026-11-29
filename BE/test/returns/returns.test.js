import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, resetGhn, placeOrder, orderRow, shipRow, inv, sepayHook, sepayPayload, ghnHook, api, ctx, query } from '../helpers.js';
import { ensureShipment } from '../../src/modules/shipment/index.js';
import { expireReturns } from '../../src/modules/returns/index.js';
import { invalidateParams } from '../../src/lib/params.js';
import { uuid, mkEdition, newCustomer } from '../helpers.js';
import { isoDateVN } from '../../src/utils/date.js';

before(setup);
beforeEach(resetGhn);
after(teardown);

const delivered = async (method = 'SEPAY') => {
  const o = await placeOrder(method);
  if (method === 'SEPAY') await sepayHook(sepayPayload(o.order));
  await ensureShipment(o.order.orderId);
  await ghnHook((await shipRow(o.order.orderId)).ghnOrderCode, 'delivered', new Date(Date.now() + 2000));
  return o;
};
const req = (c, order, body = {}) => api('POST', '/api/returns', { token: c.token, body: { orderId: order.orderId, reason: 'DEFECT', ...body } });
const staff = (path, body = {}) => api('POST', `/api/staff/returns/${path}`, { token: ctx.staffToken, body });

test('đổi trả: khách yêu cầu, duyệt, nhận hàng => hàng chờ kiểm, thu hồi điểm, khoản hoàn RETURN toàn bộ đơn', async () => {
  const { c, order } = await delivered('SEPAY');
  assert.equal((await orderRow(order.orderId)).orderStatus, 'COMPLETED');
  const before = await inv(ctx.edition);

  const r = await req(c, order, { imageUrls: ['https://example.com/a.jpg'] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await req(c, order)).status, 409);
  assert.equal((await staff(`${r.data.returnId}/receive`)).status, 409);

  const ap = await staff(`${r.data.returnId}/approve`);
  assert.equal(ap.status, 200);
  assert.ok(ap.data.shipBackDueAt);
  const rc = await staff(`${r.data.returnId}/receive`, { note: 'Sách rách gáy' });
  assert.equal(rc.status, 200);
  assert.equal(rc.data.refundAmount, order.totalAmount);
  assert.equal((await staff(`${r.data.returnId}/receive`)).status, 409);

  const o = await orderRow(order.orderId);
  assert.deepEqual([o.orderStatus, o.paymentStatus], ['RETURNED_TO_WAREHOUSE', 'REFUND_PENDING']);
  assert.equal((await inv(ctx.edition)).qtyPendingInspection, before.qtyPendingInspection + 1);
  const [rf] = await query('SELECT source, amount, returnId FROM Refund WHERE orderId = ?', [order.orderId]);
  assert.deepEqual([rf.source, Number(rf.amount), rf.returnId], ['RETURN', order.totalAmount, r.data.returnId]);
  assert.equal((await api('GET', '/api/returns', { token: c.token })).data[0].status, 'COMPLETED');
});

test('đổi trả đơn COD đã giao: hoàn toàn bộ đơn, không tính vào giới hạn COD hoàn về', async () => {
  const { c, order } = await delivered('COD');
  const r = await req(c, order, { reason: 'WRONG_ITEM' });
  await staff(`${r.data.returnId}/approve`);
  const rc = await staff(`${r.data.returnId}/receive`);
  assert.equal(rc.data.refundAmount, order.totalAmount);
  const q = await api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId } });
  assert.notEqual(q.data?.error?.code, 'COD_DISABLED');
  await api('POST', '/api/cart/items', { token: c.token, body: { editionId: ctx.edition, quantity: 1 } });
  const q2 = await api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId } });
  assert.equal(q2.data.paymentMethods.find((m) => m.method === 'COD').available, true);
});

test('từ chối cần lý do; không đổi trả được khi chưa giao, quá hạn, của người khác; quyền hạn', async () => {
  const pending = await placeOrder('COD');
  assert.equal((await req(pending.c, pending.order)).status, 409);

  const { c, order } = await delivered('SEPAY');
  const other = await delivered('SEPAY');
  assert.equal((await req(other.c, order)).status, 404);
  assert.equal((await api('POST', '/api/returns', { body: { orderId: order.orderId, reason: 'DEFECT' } })).status, 401);
  assert.equal((await req(c, order, { reason: 'KHAC' })).status, 400);

  await query(`UPDATE Orders SET completedAt = NOW() - INTERVAL 30 DAY WHERE orderId = ?`, [order.orderId]);
  assert.equal((await req(c, order)).data.error.code, 'RETURN_WINDOW_EXPIRED');

  const r = await req(other.c, other.order);
  assert.equal((await api('POST', `/api/staff/returns/${r.data.returnId}/approve`, { token: other.c.token })).status, 403);
  assert.equal((await staff(`${r.data.returnId}/reject`, {})).status, 400);
  assert.equal((await staff(`${r.data.returnId}/reject`, { note: 'Sách không lỗi như mô tả' })).status, 200);
  assert.equal((await staff(`${r.data.returnId}/approve`)).status, 409);
  const [{ status }] = await query('SELECT status FROM ReturnRequest WHERE returnId = ?', [r.data.returnId]);
  assert.equal(status, 'REJECTED');
  assert.equal((await orderRow(other.order.orderId)).orderStatus, 'COMPLETED');
  const list = await api('GET', '/api/staff/returns?status=REJECTED', { token: ctx.staffToken });
  assert.ok(list.data.items.some((i) => i.returnId === r.data.returnId));
  assert.equal((await api('GET', `/api/staff/returns/${r.data.returnId}`, { token: ctx.staffToken })).data.items.length, 1);
});

test('job: yêu cầu đã duyệt quá hạn gửi hàng => EXPIRED, nhận hàng không còn được', async () => {
  const { c, order } = await delivered('SEPAY');
  const r = await req(c, order);
  await staff(`${r.data.returnId}/approve`);
  await query(`UPDATE ReturnRequest SET shipBackDueAt = NOW() - INTERVAL 1 DAY WHERE returnId = ?`, [r.data.returnId]);
  await expireReturns();
  const [{ status }] = await query('SELECT status FROM ReturnRequest WHERE returnId = ?', [r.data.returnId]);
  assert.equal(status, 'EXPIRED');
  assert.equal((await staff(`${r.data.returnId}/receive`)).status, 409);
});

const AUTO = { RETURN_AUTO: '0', RETURN_AUTO_REASONS: 'DEFECT,WRONG_ITEM', RETURN_AUTO_MAX_AMOUNT: '500000', RETURN_AUTO_MAX_PER_90D: '1' };
const setAuto = async (over = {}) => {
  for (const [k, v] of Object.entries({ ...AUTO, RETURN_AUTO: '1', ...over }))
    await query('UPDATE SystemParameter SET paramValue = ? WHERE paramKey = ?', [v, k]);
  invalidateParams();
};
const IMG = { imageUrls: ['https://example.com/a.jpg'] };

test('T38 tự duyệt đổi trả: thỏa hết thì tự duyệt (audit hệ thống), nhận hàng vẫn do người', async () => {
  await setAuto();
  try {
    const { c, order } = await delivered('SEPAY');
    const r = await req(c, order, IMG);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.status, 'APPROVED');
    assert.equal(r.data.autoApproved, true);
    assert.ok(r.data.shipBackDueAt);
    const [row] = await query('SELECT status, inspectedBy FROM ReturnRequest WHERE returnId = ?', [r.data.returnId]);
    assert.deepEqual([row.status, row.inspectedBy], ['APPROVED', null]);
    const [a] = await query(`SELECT actorId, newValue FROM AuditLog WHERE entityId = ? AND action = 'RETURN_APPROVE'`, [r.data.returnId]);
    assert.equal(a.actorId, null);
    assert.equal((typeof a.newValue === 'string' ? JSON.parse(a.newValue) : a.newValue).rule, 'RETURN_AUTO');
    assert.equal((await staff(`${r.data.returnId}/receive`)).status, 200);
  } finally {
    await setAuto({ RETURN_AUTO: '0' });
  }
});

test('T38 tự duyệt đổi trả: thiếu ảnh, sai lý do, vượt giá trị, khách đã yêu cầu nhiều, hoặc tắt công tắc thì chờ duyệt tay', async () => {
  const pending = async (over, body = IMG, prep) => {
    await setAuto(over);
    const { c, order } = await delivered('SEPAY');
    if (prep) await prep(c);
    const r = await req(c, order, body);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.status, 'PENDING', JSON.stringify(over));
    return r.data;
  };
  try {
    await pending({}, {});
    await pending({ RETURN_AUTO_REASONS: 'WRONG_ITEM' });
    await pending({ RETURN_AUTO_MAX_AMOUNT: '1' });
    await pending({ RETURN_AUTO: '0' });
    const other = await delivered('SEPAY');
    const prior = (c) =>
      query(`INSERT INTO ReturnRequest (returnId, orderId, customerId, reason, status) VALUES (?,?,?, 'DEFECT', 'REJECTED')`, [
        uuid(),
        other.order.orderId,
        c.customerId,
      ]);
    await pending({ RETURN_AUTO_MAX_PER_90D: '0' }, IMG, prior);
  } finally {
    await setAuto({ RETURN_AUTO: '0' });
  }
});

test('đổi trả từng dòng: chỉ hoàn tiền và nhập kho cuốn lỗi, đơn vẫn hoàn tất, điểm thu hồi theo tỷ lệ, hàng trả không hợp lệ bị từ chối', async () => {
  const e2 = await mkEdition('Sách trả một phần', 80000, 20);
  const c = await newCustomer('rp');
  await api('POST', '/api/cart/items', { token: c.token, body: { editionId: ctx.edition, quantity: 2 } });
  await api('POST', '/api/cart/items', { token: c.token, body: { editionId: e2, quantity: 1 } });
  const q = await api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId } });
  const placed = await api('POST', '/api/orders', {
    token: c.token,
    headers: { 'idempotency-key': `k-${uuid()}` },
    body: { addressId: c.addressId, paymentMethod: 'SEPAY', expectedTotal: q.data.total },
  });
  assert.equal(placed.status, 201, JSON.stringify(placed.data));
  const order = placed.data;
  await sepayHook(sepayPayload(order));
  await ensureShipment(order.orderId);
  await ghnHook((await shipRow(order.orderId)).ghnOrderCode, 'delivered', new Date(Date.now() + 2000));

  const detail = await api('GET', `/api/orders/${order.orderId}`, { token: c.token });
  const items = detail.data.items;
  assert.equal(items.length, 2);
  const target = items.find((i) => i.editionId === e2);
  assert.ok(target.orderItemId);
  const [line] = await query('SELECT unitPrice, discountAllocated FROM OrderItem WHERE orderItemId = ?', [target.orderItemId]);
  const [ord] = await query('SELECT shippingFee FROM Orders WHERE orderId = ?', [order.orderId]);
  const [{ qty }] = await query('SELECT SUM(quantity) AS qty FROM OrderItem WHERE orderId = ?', [order.orderId]);
  const shipShare = Math.floor(Number(ord.shippingFee) / Number(qty));
  const expected = Number(line.unitPrice) - Number(line.discountAllocated) + shipShare;
  const invBefore = [await inv(ctx.edition), await inv(e2)];

  const bad = await req(c, order, { imageUrls: ['https://example.com/a.jpg'], items: [{ orderItemId: target.orderItemId, quantity: 2 }] });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error.code, 'RETURN_BAD_ITEMS');
  const r = await req(c, order, { imageUrls: ['https://example.com/a.jpg'], items: [{ orderItemId: target.orderItemId, quantity: 1 }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  if (r.data.status === 'PENDING') await staff(`${r.data.returnId}/approve`);
  const rc = await staff(`${r.data.returnId}/receive`, { shipBackFee: 999_999 });
  assert.equal(rc.status, 200, JSON.stringify(rc.data));
  assert.equal(rc.data.partial, true);
  assert.equal(rc.data.refundAmount, expected);
  assert.equal(rc.data.shipBackRefund, 50_000, 'phí gửi về được hoàn nhưng chặn ở RETURN_SHIP_BACK_REFUND_MAX');

  const o = await orderRow(order.orderId);
  assert.deepEqual([o.orderStatus, o.paymentStatus], ['COMPLETED', 'PAID']);
  const rfs = await query(`SELECT amount, source FROM Refund WHERE returnId = ? ORDER BY source`, [r.data.returnId]);
  assert.deepEqual(
    rfs.map((x) => [Number(x.amount), x.source]),
    [
      [expected, 'RETURN'],
      [50_000, 'RETURN_SHIPBACK'],
    ],
  );
  const after = [await inv(ctx.edition), await inv(e2)];
  assert.equal(after[0].qtyPendingInspection, invBefore[0].qtyPendingInspection);
  assert.equal(after[1].qtyPendingInspection, invBefore[1].qtyPendingInspection + 1);
  const got = await api('GET', `/api/staff/returns/${r.data.returnId}`, { token: ctx.staffToken });
  assert.deepEqual(got.data.items.map((i) => i.returnQuantity).sort(), [0, 1]);
  assert.equal((await req(c, order)).status, 409);

  await query(
    `UPDATE Refund SET status = 'REFUNDED', transferredAt = NOW(), completedAt = NOW() WHERE returnId = ? AND source IN ('RETURN', 'RETURN_SHIPBACK')`,
    [r.data.returnId],
  );
  const today = isoDateVN();
  const rep = async (groupBy) =>
    (await api('GET', `/api/admin/reports/revenue?from=${today}&to=${today}&groupBy=${groupBy}`, { token: ctx.adminToken })).data.rows;
  const sum = (rows, f) => rows.reduce((n, x) => n + Number(x[f]), 0);
  const day = await rep('day');
  assert.ok(sum(day, 'revenue') > 0);
  assert.ok(sum(day, 'returnShipCost') >= shipShare + 50_000, 'phí ship hoàn và bồi hoàn ship về nằm ở chi phí, không trừ doanh thu hàng');
  for (const g of ['category', 'publisher']) {
    const rows = await rep(g);
    assert.ok(Math.abs(sum(rows, 'revenue') - sum(day, 'revenue')) <= rows.length, `${g}: doanh thu phải trừ hoàn trả như báo cáo theo ngày`);
    assert.ok(Math.abs(sum(rows, 'grossProfit') - sum(day, 'grossProfit')) <= rows.length, `${g}: lợi nhuận gộp`);
  }
});

test('returns.amount: hoàn từng dòng trừ phần giảm giá phân bổ theo số lượng, làm tròn xuống', async () => {
  const { lineRefund, partialRefundAmount } = await import('../../src/modules/returns/returns.amount.js');
  assert.equal(lineRefund({ unitPrice: 80000, quantity: 1, orderQty: 1, discountAllocated: 7001 }), 72999);
  assert.equal(lineRefund({ unitPrice: 50000, quantity: 1, orderQty: 3, discountAllocated: 10000 }), 46667);
  assert.equal(
    partialRefundAmount([
      { unitPrice: 50000, quantity: 2, orderQty: 2, discountAllocated: 0 },
      { unitPrice: 1000, quantity: 1, orderQty: 1, discountAllocated: 1000 },
    ]),
    100000,
  );
});

test('returns.amount: hoàn ship theo tỷ lệ số lượng trả; phí gửi về bị chặn ở mức tối đa', async () => {
  const { shippingRefund, shipBackReimbursement } = await import('../../src/modules/returns/returns.amount.js');
  assert.equal(shippingRefund({ shippingFee: 30000, returnedQty: 3, totalQty: 3 }), 30000);
  assert.equal(shippingRefund({ shippingFee: 30000, returnedQty: 1, totalQty: 3 }), 10000);
  assert.equal(shippingRefund({ shippingFee: 25000, returnedQty: 1, totalQty: 3 }), 8333);
  assert.equal(shippingRefund({ shippingFee: 0, returnedQty: 1, totalQty: 2 }), 0);
  assert.equal(shipBackReimbursement(30000, 50000), 30000);
  assert.equal(shipBackReimbursement(90000, 50000), 50000);
  assert.equal(shipBackReimbursement(undefined, 50000), 0);
  assert.equal(shipBackReimbursement(-5, 50000), 0);
});

test('đổi sách: nhận hàng về thì tạo đơn 0đ gửi lại đúng cuốn, không hoàn tiền, đơn gốc giữ nguyên, giao xong hoàn tất', async () => {
  const { c, order } = await delivered('SEPAY');
  const before = await inv(ctx.edition);
  const [{ qty }] = await query('SELECT SUM(quantity) AS qty FROM OrderItem WHERE orderId = ?', [order.orderId]);

  const r = await req(c, order, { resolution: 'EXCHANGE' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.resolution, 'EXCHANGE');
  assert.equal((await staff(`${r.data.returnId}/approve`)).status, 200);
  const rc = await staff(`${r.data.returnId}/receive`, { note: 'Sách rách gáy', shipBackFee: 30_000 });
  assert.equal(rc.status, 200, JSON.stringify(rc.data));
  assert.equal(rc.data.resolution, 'EXCHANGE');
  assert.equal(rc.data.refundAmount, 0);
  assert.ok(rc.data.exchangeOrderId);

  const o = await orderRow(order.orderId);
  assert.deepEqual([o.orderStatus, o.paymentStatus], ['COMPLETED', 'PAID']);
  const rfs = await query('SELECT source, amount FROM Refund WHERE returnId = ?', [r.data.returnId]);
  assert.deepEqual(
    rfs.map((x) => [x.source, Number(x.amount)]),
    [['RETURN_SHIPBACK', 30_000]],
  );

  const mid = await inv(ctx.edition);
  assert.equal(mid.qtyPendingInspection, before.qtyPendingInspection + Number(qty));
  assert.equal(mid.qtyReserved, before.qtyReserved + Number(qty));

  const ex = await orderRow(rc.data.exchangeOrderId);
  assert.deepEqual([ex.orderStatus, ex.customerId, Number(ex.totalAmount), ex.paymentMethod], ['CONFIRMED', o.customerId, 0, 'SEPAY']);
  const items = await query('SELECT editionId, quantity, unitPrice FROM OrderItem WHERE orderId = ?', [ex.orderId]);
  assert.deepEqual(
    items.map((i) => [i.editionId, i.quantity, Number(i.unitPrice)]),
    [[ctx.edition, Number(qty), 0]],
  );
  assert.equal((await query('SELECT exchangeOrderId FROM ReturnRequest WHERE returnId = ?', [r.data.returnId]))[0].exchangeOrderId, ex.orderId);
  assert.equal((await staff(`${r.data.returnId}/receive`)).status, 409);

  assert.equal((await ensureShipment(ex.orderId)).created, true);
  const ship = await shipRow(ex.orderId);
  assert.equal(Number(ship.codAmount), 0);
  await ghnHook(ship.ghnOrderCode, 'delivered', new Date(Date.now() + 4000));
  assert.equal((await orderRow(ex.orderId)).orderStatus, 'COMPLETED');
  const done = await inv(ctx.edition);
  assert.equal(done.qtyReserved, before.qtyReserved);
  assert.equal(done.qtyOnHand, before.qtyOnHand - Number(qty));
});

test('đổi sách: hết hàng thì chặn và giữ nguyên yêu cầu, nhân viên chuyển sang hoàn tiền được; hủy đơn đổi không tạo khoản hoàn', async () => {
  const { c, order } = await delivered('SEPAY');
  const r = await req(c, order, { resolution: 'EXCHANGE' });
  await staff(`${r.data.returnId}/approve`);
  const stock = await inv(ctx.edition);
  await query('UPDATE Inventory SET qtyOnHand = qtyReserved WHERE editionId = ?', [ctx.edition]);
  const blocked = await staff(`${r.data.returnId}/receive`);
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.error.code, 'EXCHANGE_OUT_OF_STOCK');
  assert.equal((await query('SELECT status FROM ReturnRequest WHERE returnId = ?', [r.data.returnId]))[0].status, 'APPROVED');
  assert.equal((await inv(ctx.edition)).qtyPendingInspection, stock.qtyPendingInspection);

  const refunded = await staff(`${r.data.returnId}/receive`, { resolution: 'REFUND' });
  assert.equal(refunded.status, 200, JSON.stringify(refunded.data));
  assert.equal(refunded.data.resolution, 'REFUND');
  assert.equal(refunded.data.refundAmount, order.totalAmount);
  await query('UPDATE Inventory SET qtyOnHand = ? WHERE editionId = ?', [stock.qtyOnHand, ctx.edition]);

  const second = await delivered('SEPAY');
  const r2 = await req(second.c, second.order, { resolution: 'EXCHANGE' });
  await staff(`${r2.data.returnId}/approve`);
  const rc = await staff(`${r2.data.returnId}/receive`);
  assert.equal(rc.status, 200, JSON.stringify(rc.data));
  const cancel = await api('POST', `/api/staff/orders/${rc.data.exchangeOrderId}/cancel`, { token: ctx.staffToken, body: { reason: 'Khách đổi ý' } });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.data));
  assert.equal((await query('SELECT COUNT(*) AS n FROM Refund WHERE orderId = ?', [rc.data.exchangeOrderId]))[0].n, 0);
});
