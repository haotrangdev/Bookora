import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, resetGhn, placeOrder, shipRow, ghnHook, api, ctx, query } from '../helpers.js';
import { ensureShipment } from '../../src/modules/shipment/index.js';
import { invalidateParams } from '../../src/lib/params.js';

before(setup);
beforeEach(resetGhn);
after(teardown);

const A = () => ({ token: ctx.adminToken });
const setParam = async (k, v) => {
  await query('UPDATE SystemParameter SET paramValue = ? WHERE paramKey = ?', [v, k]);
  invalidateParams();
};
const base = '/api/admin/reconcile/cod';

async function delivered(qty = 1, daysAgo = 0) {
  const { order } = await placeOrder('COD', { qty });
  await ensureShipment(order.orderId);
  const ship = await shipRow(order.orderId);
  await ghnHook(ship.ghnOrderCode, 'picked', new Date(Date.now() + 1000));
  await ghnHook(ship.ghnOrderCode, 'delivered', new Date(Date.now() + 5000));
  await query('UPDATE Orders SET completedAt = NOW() - INTERVAL ? DAY WHERE orderId = ?', [daysAgo, order.orderId]);
  return { order, code: ship.ghnOrderCode, cod: Number((await shipRow(order.orderId)).codAmount) };
}

test('COD giao xong nhưng GHN chưa chuyển: xuất hiện trong danh sách chưa nhận, kèm số ngày chờ', async () => {
  const a = await delivered(1, 12);
  const r = await api('GET', `${base}/outstanding`, A());
  assert.equal(r.status, 200);
  const row = r.data.items.find((i) => i.ghnOrderCode === a.code);
  assert.equal(Number(row.codAmount), a.cod);
  assert.ok(row.ageDays >= 12);
  assert.ok(r.data.overdue.count >= 1 && r.data.overdue.total >= a.cod);
});

test('ghi nhận đợt chuyển tiền: khớp thì không có ngoại lệ, vận đơn hết nằm trong danh sách chưa nhận, mã trùng bị chặn', async () => {
  const a = await delivered(1);
  const b = await delivered(2);
  const fee = 30000;
  const body = { refCode: `PHIEN-${a.code}`, receivedAt: '2026-11-09', amount: a.cod + b.cod - fee, feeAmount: fee, ghnOrderCodes: [a.code, b.code] };
  const ok = await api('POST', `${base}/remittances`, { ...A(), body });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.deepEqual([ok.data.shipmentCount, ok.data.codTotal, ok.data.difference], [2, a.cod + b.cod, 0]);
  const left = await api('GET', `${base}/outstanding`, A());
  assert.ok(!left.data.items.some((i) => [a.code, b.code].includes(i.ghnOrderCode)));
  const [{ n }] = await query(`SELECT COUNT(*) n FROM ExceptionItem WHERE type = 'GHN_RECONCILE_COD' AND refId = ?`, [ok.data.remitId]);
  assert.equal(Number(n), 0);
  assert.equal((await api('POST', `${base}/remittances`, { ...A(), body })).data.error.code, 'COD_REMIT_EXISTS');
  const again = await api('POST', `${base}/remittances`, { ...A(), body: { ...body, refCode: `PHIEN2-${a.code}` } });
  assert.equal(again.data.error.code, 'COD_REMIT_INVALID_SHIPMENTS');
  assert.deepEqual(again.data.error.details?.invalid ?? again.data.error.invalid, [a.code, b.code]);
  const list = await api('GET', `${base}/remittances`, A());
  assert.ok(list.data.items.some((i) => i.refCode === body.refCode));
});

test('GHN chuyển thiếu tiền: tạo ngoại lệ GHN_RECONCILE_COD ghi rõ số lệch; mã vận đơn lạ bị từ chối cả đợt', async () => {
  const a = await delivered(1);
  const bad = await api('POST', `${base}/remittances`, {
    ...A(),
    body: { refCode: `X-${a.code}`, receivedAt: '2026-11-09', amount: a.cod, ghnOrderCodes: [a.code, 'KHONGCO'] },
  });
  assert.equal(bad.status, 409);
  assert.equal((await query('SELECT codRemitId FROM Shipment WHERE ghnOrderCode = ?', [a.code]))[0].codRemitId, null);
  const r = await api('POST', `${base}/remittances`, {
    ...A(),
    body: { refCode: `Y-${a.code}`, receivedAt: '2026-11-09', amount: a.cod - 5000, ghnOrderCodes: [a.code] },
  });
  assert.equal(r.status, 201);
  assert.equal(r.data.difference, -5000);
  const [exc] = await query(`SELECT status, detail FROM ExceptionItem WHERE type = 'GHN_RECONCILE_COD' AND refId = ?`, [r.data.remitId]);
  assert.equal(exc.status, 'OPEN');
  assert.match(exc.detail, /lệch -5000/);
});

test('chỉ ADMIN dùng được; COD quá hạn chưa nhận hiện trong việc cần làm, tắt được bằng tham số', async () => {
  assert.equal((await api('GET', `${base}/outstanding`, { token: ctx.staffToken })).status, 403);
  await setParam('COD_REMIT_WARN_DAYS', '10');
  await delivered(1, 15);
  const todo = await api('GET', '/api/admin/todo', A());
  assert.ok(todo.data.codOverdue.count >= 1);
  assert.equal(todo.data.codOverdue.items[0].path, '/admin/reconcile/cod/outstanding');
  await setParam('COD_REMIT_WARN_DAYS', '0');
  const off = await api('GET', `${base}/outstanding`, A());
  assert.equal(off.data.overdue.count, 0);
  assert.equal((await api('GET', '/api/admin/todo', A())).data.codOverdue.count, 0);
  await setParam('COD_REMIT_WARN_DAYS', '10');
});
