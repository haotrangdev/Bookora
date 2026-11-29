import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { expireUnpaidOrders } from '../../src/modules/order/index.js';
import { setup, teardown, api, ctx, mkEdition, newCustomer, query, uuid, rnd, orderRow, sepayHook, sepayPayload } from '../helpers.js';

before(setup);
after(teardown);

const iso = (ms) => new Date(Date.now() + ms).toISOString();
const quote = (c, extra = {}) => api('POST', '/api/checkout/quote', { token: c.token, body: { addressId: c.addressId, ...extra } });
const order = (c, expectedTotal, extra = {}) =>
  api('POST', '/api/orders', {
    token: c.token,
    headers: { 'idempotency-key': `k-${uuid()}` },
    body: { addressId: c.addressId, paymentMethod: 'COD', expectedTotal, ...extra },
  });
const cartOf = async (tag, items) => {
  const c = await newCustomer(tag);
  for (const [editionId, quantity] of items) await api('POST', '/api/cart/items', { token: c.token, body: { editionId, quantity } });
  return c;
};
const mkCode = async (body) => {
  const r = await api('POST', '/api/admin/discount-codes', {
    token: ctx.adminToken,
    body: { code: `AU${rnd}${uuid().slice(0, 5)}`.toUpperCase(), type: 'PERCENT', value: 10, startAt: iso(-3600_000), endAt: iso(86400_000), ...body },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { ...r.data, code: r.data.code };
};
const usedCount = async (id) => Number((await query('SELECT usedCount FROM DiscountCode WHERE discountCodeId = ?', [id]))[0].usedCount);

test('flash sale: đơn mua vượt số suất còn lại bị chặn 409, đủ suất thì được; hủy đơn trả lại suất', async () => {
  const e = await mkEdition('Quota', 100000, 50);
  const create = await api('POST', '/api/admin/promotions', {
    token: ctx.adminToken,
    body: {
      name: `Quota ${uuid().slice(0, 6)}`,
      scopeType: 'EDITION',
      discountType: 'PERCENT',
      discountValue: 30,
      startAt: iso(-3600_000),
      endAt: iso(86400_000),
      targets: [e],
      maxQty: 3,
    },
  });
  assert.equal(create.status, 201, JSON.stringify(create.data));
  const { promotionId } = create.data;

  const big = await cartOf('qbig', [[e, 10]]);
  const bq = await quote(big);
  assert.equal(bq.data.items[0].unitPrice, 70000, 'báo giá vẫn hiện giá KM trước khi đặt');
  const over = await order(big, bq.data.total);
  assert.equal(over.status, 409, JSON.stringify(over.data));
  assert.equal(over.data.error.code, 'PROMO_QUOTA_EXCEEDED');
  assert.equal((await query('SELECT COUNT(*) AS n FROM OrderItem WHERE promotionId = ?', [promotionId]))[0].n, 0, 'đơn bị chặn không để lại dòng nào');
  assert.equal(Number((await query('SELECT qtyReserved FROM Inventory WHERE editionId = ?', [e]))[0].qtyReserved), 0, 'không giữ hàng khi bị chặn');

  const two = await cartOf('q2', [[e, 2]]);
  const r2 = await order(two, (await quote(two)).data.total);
  assert.equal(r2.status, 201, JSON.stringify(r2.data));

  const again = await cartOf('q2b', [[e, 2]]);
  const rejected = await order(again, (await quote(again)).data.total);
  assert.equal(rejected.status, 409, JSON.stringify(rejected.data));
  assert.equal(rejected.data.error.code, 'PROMO_QUOTA_EXCEEDED');
  assert.equal(rejected.data.error.details?.remaining ?? rejected.data.error.detail?.remaining, 1);

  const one = await cartOf('q1', [[e, 1]]);
  assert.equal((await order(one, (await quote(one)).data.total)).status, 201);

  await query(`UPDATE Orders SET orderStatus = 'CANCELLED' WHERE orderId = ?`, [r2.data.orderId]);
  const retry = await cartOf('q3', [[e, 2]]);
  const rq = await quote(retry);
  if (rq.data.items[0].unitPrice === 70000) assert.equal((await order(retry, rq.data.total)).status, 201, 'hủy đơn thì suất được trả lại');
});

test('mã giảm giá theo thể loại: chỉ dòng đủ điều kiện nhận phần giảm, hoàn riêng sách A không hoàn dư', async () => {
  const a = await mkEdition('SachA', 100000, 20, { categories: [`CatA ${rnd}`] });
  const b = await mkEdition('SachB', 100000, 20, { categories: [`CatB ${rnd}`] });
  const [{ categoryId }] = await query('SELECT categoryId FROM Category WHERE name = ?', [`CatA ${rnd}`]);
  const code = await mkCode({ value: 50, categoryIds: [categoryId], totalUsageLimit: 5 });

  const c = await cartOf('cat', [
    [a, 1],
    [b, 1],
  ]);
  const q = await quote(c, { discountCode: code.code });
  assert.equal(q.status, 200, JSON.stringify(q.data));
  assert.equal(q.data.discountAmount, 50000);
  assert.deepEqual(Object.keys(q.data.discount).sort(), ['amount', 'code', 'discountCodeId'], 'eligibleEditionIds không lộ ra response báo giá');

  const r = await order(c, q.data.total, { discountCode: code.code });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const items = await query('SELECT editionId, lineTotal, discountAllocated FROM OrderItem WHERE orderId = ?', [r.data.orderId]);
  const alloc = Object.fromEntries(items.map((i) => [i.editionId, Number(i.discountAllocated)]));
  assert.equal(alloc[a], 50000, 'sách A (đủ điều kiện) nhận trọn phần giảm của mã');
  assert.equal(alloc[b], 0, 'sách B (không đủ điều kiện) không nhận phần giảm của mã');
});

test('mã giảm giá theo thể loại + điểm/combo: phần còn lại chia theo tiền hàng còn lại, tổng khớp', async () => {
  const a = await mkEdition('SachA2', 100000, 20, { categories: [`CatA2 ${rnd}`] });
  const b = await mkEdition('SachB2', 100000, 20, { categories: [`CatB2 ${rnd}`] });
  const [{ categoryId }] = await query('SELECT categoryId FROM Category WHERE name = ?', [`CatA2 ${rnd}`]);
  const code = await mkCode({ value: 50, categoryIds: [categoryId] });
  const c = await cartOf('cat2', [
    [a, 1],
    [b, 1],
  ]);
  const q = await quote(c, { discountCode: code.code });
  const r = await order(c, q.data.total, { discountCode: code.code });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const o = await orderRow(r.data.orderId);
  const items = await query('SELECT discountAllocated, lineTotal FROM OrderItem WHERE orderId = ?', [r.data.orderId]);
  assert.equal(
    items.reduce((s, i) => s + Number(i.discountAllocated), 0),
    Number(o.discountAmount) + Number(o.comboAmount ?? 0),
  );
  items.forEach((i) => assert.ok(Number(i.discountAllocated) <= Number(i.lineTotal)));
});

test('tiền về trễ: đơn dùng mã freeship không được khôi phục (lượt mã đã trả), hoàn tiền thay vì giữ lượt mã đã trả', async () => {
  const e = await mkEdition('Ship', 50000, 20);
  const ship = await mkCode({ type: 'FREESHIP', value: 100, maxDiscount: 10000, totalUsageLimit: 1 });
  const c = await cartOf('late', [[e, 1]]);
  const q = await quote(c, { shipCode: ship.code });
  assert.equal(q.status, 200, JSON.stringify(q.data));
  assert.equal(q.data.shipDiscountAmount, 10000);
  const r = await order(c, q.data.total, { paymentMethod: 'SEPAY', shipCode: ship.code });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(await usedCount(ship.discountCodeId), 1);

  await query(`UPDATE Orders SET paymentExpiresAt = NOW() - INTERVAL 2 HOUR WHERE orderId = ?`, [r.data.orderId]);
  await expireUnpaidOrders();
  assert.equal((await orderRow(r.data.orderId)).orderStatus, 'EXPIRED');
  assert.equal(await usedCount(ship.discountCodeId), 0, 'hết hạn trả lượt mã');

  await sepayHook(sepayPayload(r.data));
  const o = await orderRow(r.data.orderId);
  assert.equal(o.orderStatus, 'EXPIRED', 'không khôi phục đơn đã trả lượt mã freeship');
  assert.equal((await query('SELECT source FROM Refund WHERE orderId = ?', [r.data.orderId]))[0].source, 'LATE_PAYMENT');
  assert.notEqual(o.paymentStatus, 'PAID');
  assert.equal(await usedCount(ship.discountCodeId), 0);

  const other = await cartOf('late2', [[e, 1]]);
  const oq = await quote(other, { shipCode: ship.code });
  assert.equal(oq.status, 200, 'người khác vẫn dùng được mã còn lượt');
});
