import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, resetGhn, placeOrder, mkEdition, api, ctx, query } from '../helpers.js';
import { buildPackingBatch } from '../../src/modules/shipment/packing.batch.js';

before(setup);
beforeEach(resetGhn);
after(teardown);

test('hàm thuần: nhóm theo tỉnh/quận, gộp danh sách chọn theo ISBN, COD chỉ tính khi thanh toán COD', () => {
  const addr = (province, district) => ({ province, district, ward: 'P1', receiverName: 'A' });
  const orders = [
    {
      orderId: 'o1',
      orderCode: 'DH1',
      orderStatus: 'CONFIRMED',
      paymentMethod: 'COD',
      totalAmount: 150000,
      confirmedAt: 1,
      address: addr('Hà Nội', 'Ba Đình'),
    },
    { orderId: 'o2', orderCode: 'DH2', orderStatus: 'PACKING', paymentMethod: 'SEPAY', totalAmount: 90000, confirmedAt: 2, address: addr('Hà Nội', 'Ba Đình') },
    {
      orderId: 'o3',
      orderCode: 'DH3',
      orderStatus: 'CONFIRMED',
      paymentMethod: 'COD',
      totalAmount: 50000,
      confirmedAt: 3,
      address: addr('Đà Nẵng', 'Hải Châu'),
    },
  ];
  const items = [
    { orderId: 'o1', isbn: '9786080000001', title: 'A', quantity: 2 },
    { orderId: 'o2', isbn: '9786080000001', title: 'A', quantity: 1 },
    { orderId: 'o2', isbn: '9786080000002', title: 'B', quantity: 1 },
    { orderId: 'o3', isbn: '9786080000002', title: 'B', quantity: 3 },
  ];
  const r = buildPackingBatch(orders, items);
  assert.equal(r.orderCount, 3);
  assert.equal(r.itemCount, 7);
  assert.deepEqual(
    r.groups.map((g) => [g.province, g.district, g.orderCount]),
    [
      ['Hà Nội', 'Ba Đình', 2],
      ['Đà Nẵng', 'Hải Châu', 1],
    ].sort((a, b) => a[0].localeCompare(b[0], 'vi')),
  );
  assert.deepEqual(
    r.pickList.map((p) => [p.isbn, p.quantity, p.orderCount]),
    [
      ['9786080000001', 3, 2],
      ['9786080000002', 4, 2],
    ],
  );
  const ha = r.groups.find((g) => g.province === 'Hà Nội');
  assert.equal(ha.orders[0].codAmount, 150000);
  assert.equal(ha.orders[1].codAmount, 0);
  assert.deepEqual(buildPackingBatch([], []), { orderCount: 0, itemCount: 0, groups: [], pickList: [] });
});

test('GET /api/staff/packing/batch: cần quyền nhân viên, trả đơn chờ đóng gói kèm danh sách chọn, bỏ đơn đã hủy và đơn nhận tại quầy', async () => {
  assert.equal((await api('GET', '/api/staff/packing/batch')).status, 401);
  const ed = await mkEdition('Sách lô', 80000, 50);
  const a = await placeOrder('COD', { qty: 2, editionId: ed });
  const b = await placeOrder('COD', { qty: 1, editionId: ed });
  const gone = await placeOrder('COD', { qty: 1, editionId: ed });
  await query(`UPDATE Orders SET confirmedAt = '1999-01-01 00:00:00' WHERE orderId = ?`, [a.order.orderId]);
  await query(`UPDATE Orders SET orderStatus = 'CANCELLED' WHERE orderId = ?`, [gone.order.orderId]);
  await query(`UPDATE Orders SET fulfillment = 'PICKUP' WHERE orderId = ?`, [b.order.orderId]);

  assert.equal((await api('GET', '/api/staff/packing/batch', { token: a.c.token })).status, 403);
  const r = await api('GET', '/api/staff/packing/batch?limit=200', { token: ctx.staffToken });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const orders = r.data.groups.flatMap((g) => g.orders);
  const mine = orders.find((o) => o.orderId === a.order.orderId);
  assert.ok(mine, 'đơn đã xác nhận có trong lô');
  assert.equal(mine.items[0].quantity, 2);
  assert.ok(!orders.some((o) => o.orderId === b.order.orderId), 'đơn nhận tại quầy không vào lô');
  assert.ok(!orders.some((o) => o.orderId === gone.order.orderId), 'đơn đã hủy không vào lô');
  const pick = r.data.pickList.find((p) => p.isbn === mine.items[0].isbn);
  assert.ok(pick && pick.quantity >= 2);
  assert.ok(r.data.totalWaiting >= r.data.orderCount);
});

test('limit giới hạn số đơn trong lô, đơn cũ nhất đi trước; limit sai bị từ chối', async () => {
  const ed = await mkEdition('Sách limit', 80000, 50);
  const first = await placeOrder('COD', { editionId: ed });
  await placeOrder('COD', { editionId: ed });
  await query(`UPDATE Orders SET confirmedAt = '2000-01-01 00:00:00' WHERE orderId = ?`, [first.order.orderId]);
  const r = await api('GET', '/api/staff/packing/batch?limit=1', { token: ctx.staffToken });
  assert.equal(r.status, 200);
  assert.equal(r.data.orderCount, 1);
  const [oldest] = await query(
    `SELECT orderId FROM Orders WHERE orderStatus IN ('CONFIRMED','PACKING') AND fulfillment = 'SHIP' ORDER BY confirmedAt, orderId LIMIT 1`,
  );
  assert.equal(r.data.groups[0].orders[0].orderId, oldest.orderId);
  assert.equal((await api('GET', '/api/staff/packing/batch?limit=0', { token: ctx.staffToken })).status, 400);
  assert.equal((await api('GET', '/api/staff/packing/batch?limit=999', { token: ctx.staffToken })).status, 400);
});
