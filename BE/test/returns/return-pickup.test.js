import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, resetGhn, placeOrder, orderRow, shipRow, sepayHook, sepayPayload, ghnHook, api, ctx, query, ghn } from '../helpers.js';
import { ensureShipment } from '../../src/modules/shipment/index.js';
import { ensurePickup, expireReturns, retryPendingPickups } from '../../src/modules/returns/index.js';
import { invalidateParams } from '../../src/lib/params.js';
import { config } from '../../src/config.js';

before(async () => {
  await setup();
  Object.assign(config.ghn.returnTo, {
    name: 'Kho Bookora',
    phone: '0900000000',
    address: '1 Lê Lợi',
    wardName: 'Bến Nghé',
    districtName: 'Quận 1',
    provinceName: 'Hồ Chí Minh',
  });
});
beforeEach(async () => {
  resetGhn();
  await setParam(1);
});
after(async () => {
  await setParam(0);
  await teardown();
});

const setParam = async (v) => {
  await query("UPDATE SystemParameter SET paramValue = ? WHERE paramKey = 'RETURN_PICKUP_ENABLED'", [String(v)]);
  invalidateParams();
};
const delivered = async () => {
  const o = await placeOrder('SEPAY');
  await sepayHook(sepayPayload(o.order));
  await ensureShipment(o.order.orderId);
  await ghnHook((await shipRow(o.order.orderId)).ghnOrderCode, 'delivered', new Date(Date.now() + 2000));
  return o;
};
const staff = (path, body = {}) => api('POST', `/api/staff/returns/${path}`, { token: ctx.staffToken, body });
const approved = async (reason = 'DEFECT') => {
  const { c, order } = await delivered();
  const r = await api('POST', '/api/returns', { token: c.token, body: { orderId: order.orderId, reason } });
  assert.equal((await staff(`${r.data.returnId}/approve`)).status, 200);
  return { c, order, returnId: r.data.returnId };
};
const pickup = async (orderId) => (await query(`SELECT * FROM Shipment WHERE orderId = ? AND direction = 'RETURN_PICKUP'`, [orderId]))[0];
const creates = () => ghn.calls.filter((x) => x.path === '/v2/shipping-order/create');

test('thu hồi chiều về: tạo vận đơn từ địa chỉ khách về kho, không COD, tạo một lần', async () => {
  const { c, order, returnId } = await approved();
  const before = creates().length;
  const res = await ensurePickup(returnId);
  assert.equal(res.created, true);
  assert.equal((await ensurePickup(returnId)).created, false);
  const body = creates().at(-1).body;
  assert.equal(creates().length, before + 1);
  assert.equal(body.client_order_code, `${order.orderCode}-RT`);
  assert.equal(body.cod_amount, 0);
  assert.equal(body.to_name, 'Kho Bookora');
  assert.ok(body.from_address && body.from_name);
  const s = await pickup(order.orderId);
  assert.deepEqual([s.status, s.ghnOrderCode, Number(s.shippingFee)], ['WAITING_PICKUP', res.ghnOrderCode, 22000]);

  const mine = (await api('GET', '/api/returns', { token: c.token })).data[0];
  assert.deepEqual([mine.pickupCode, mine.pickupStatus], [res.ghnOrderCode, 'WAITING_PICKUP']);
});

test('thu hồi chiều về: trạng thái GHN cập nhật vận đơn thu hồi, không đụng trạng thái giao hàng của đơn', async () => {
  const { order, returnId } = await approved();
  const { ghnOrderCode } = await ensurePickup(returnId);
  const forward = await orderRow(order.orderId);
  assert.equal(forward.shippingStatus, 'DELIVERED');
  await ghnHook(ghnOrderCode, 'picked', new Date(Date.now() + 5000));
  assert.equal((await pickup(order.orderId)).status, 'DELIVERING');
  await ghnHook(ghnOrderCode, 'delivered', new Date(Date.now() + 8000));
  assert.equal((await pickup(order.orderId)).status, 'DELIVERED');
  const after = await orderRow(order.orderId);
  assert.deepEqual([after.shippingStatus, after.orderStatus], ['DELIVERED', 'COMPLETED']);
  assert.equal(Number((await shipRow(order.orderId)).returnFee ?? 0), 0);
});

test('đã có vận đơn thu hồi thì không hoàn thêm phí khách tự gửi', async () => {
  const { order, returnId } = await approved();
  await ensurePickup(returnId);
  const rc = await staff(`${returnId}/receive`, { shipBackFee: 30000 });
  assert.equal(rc.status, 200, JSON.stringify(rc.data));
  assert.equal(rc.data.shipBackRefund, 0);
  assert.equal((await query(`SELECT 1 FROM Refund WHERE orderId = ? AND source = 'RETURN_SHIPBACK'`, [order.orderId])).length, 0);
});

test('tắt công tắc thì không tạo vận đơn và vẫn hoàn phí khách tự gửi như cũ', async () => {
  await setParam(0);
  const { order, returnId } = await approved();
  const before = creates().length;
  assert.equal((await ensurePickup(returnId)).created, false);
  assert.equal(creates().length, before);
  assert.equal(await pickup(order.orderId), undefined);
  const rc = await staff(`${returnId}/receive`, { shipBackFee: 30000 });
  assert.equal(rc.data.shipBackRefund, 30000);
});

test('thiếu địa chỉ kho trả về thì không tạo vận đơn', async () => {
  const saved = { ...config.ghn.returnTo };
  config.ghn.returnTo.address = '';
  try {
    const { returnId } = await approved();
    assert.equal((await ensurePickup(returnId)).created, false);
  } finally {
    Object.assign(config.ghn.returnTo, saved);
  }
});

test('GHN lỗi: yêu cầu vẫn được duyệt, job thử lại tạo vận đơn sau', async () => {
  const { order, returnId } = await approved();
  ghn.createFail = 1;
  const first = await ensurePickup(returnId);
  assert.equal(first.created, false);
  assert.equal((await query('SELECT status FROM ReturnRequest WHERE returnId = ?', [returnId]))[0].status, 'APPROVED');
  assert.equal((await pickup(order.orderId)).ghnOrderCode, null);
  await query(`UPDATE Shipment SET lastSyncAt = NOW() - INTERVAL 2 MINUTE WHERE orderId = ? AND direction = 'RETURN_PICKUP'`, [order.orderId]);
  const job = await retryPendingPickups();
  assert.ok(job.tried >= 1);
  assert.equal((await pickup(order.orderId)).status, 'WAITING_PICKUP');
});

test('yêu cầu hết hạn: hủy vận đơn thu hồi chưa lấy', async () => {
  const { order, returnId } = await approved();
  const { ghnOrderCode } = await ensurePickup(returnId);
  await query('UPDATE ReturnRequest SET shipBackDueAt = NOW() - INTERVAL 1 HOUR WHERE returnId = ?', [returnId]);
  await expireReturns();
  assert.equal((await pickup(order.orderId)).status, 'CANCELLED');
  const cancel = ghn.calls.filter((x) => x.path === '/v2/switch-status/cancel').at(-1);
  assert.deepEqual(cancel.body.order_codes, [ghnOrderCode]);
});

test('vận đơn thu hồi giao thất bại hoặc thất lạc: báo ngoại lệ một lần, yêu cầu vẫn mở', async () => {
  const { returnId } = await approved();
  const { ghnOrderCode } = await ensurePickup(returnId);
  await ghnHook(ghnOrderCode, 'delivery_fail', new Date(Date.now() + 4000));
  await ghnHook(ghnOrderCode, 'lost', new Date(Date.now() + 9000));
  const ex = await query(`SELECT status, refType FROM ExceptionItem WHERE type = 'RETURN_PICKUP_FAILED' AND refId = ?`, [returnId]);
  assert.deepEqual(
    ex.map((e) => [e.refType, e.status]),
    [['RETURN', 'OPEN']],
  );
  assert.equal((await query('SELECT status FROM ReturnRequest WHERE returnId = ?', [returnId]))[0].status, 'APPROVED');
});
