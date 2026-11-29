import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, api, ctx, mkEdition, newStaff, inv, query } from '../helpers.js';
import { invalidateParams } from '../../src/lib/params.js';

before(setup);
after(teardown);

const open = (s, openingCash = 500000) => api('POST', '/api/staff/pos/shifts/open', { token: s.token, body: { openingCash } });
const close = (s, countedCash, note) => api('POST', '/api/staff/pos/shifts/close', { token: s.token, body: { countedCash, note } });
const sell = (s, editionId, quantity = 1, paymentMethod = 'CASH') =>
  api('POST', '/api/staff/pos/sales', { token: s.token, body: { paymentMethod, lines: [{ editionId, quantity }] } });

test('chưa mở ca thì không bán được; mở ca rồi bán gắn shiftId', async () => {
  const s = await newStaff('ca1');
  const id = await mkEdition('Sách ca 1', 50000, 20);
  const no = await sell(s, id);
  assert.equal(no.status, 422);
  assert.equal(no.data.error.code, 'SHIFT_NOT_OPEN');
  assert.equal((await inv(id)).qtyOnHand, 20);
  const o = await open(s);
  assert.equal(o.status, 201, JSON.stringify(o.data));
  assert.equal(o.data.status, 'OPEN');
  const ok = await sell(s, id, 2);
  assert.equal(ok.status, 201);
  assert.equal(ok.data.shiftId, o.data.shiftId);
});

test('mở ca lần hai khi ca cũ chưa chốt bị từ chối; mỗi nhân viên một ca mở', async () => {
  const s = await newStaff('ca2');
  assert.equal((await open(s)).status, 201);
  const again = await open(s);
  assert.equal(again.status, 409);
  assert.equal(again.data.error.code, 'SHIFT_ALREADY_OPEN');
  const other = await newStaff('ca2b');
  assert.equal((await open(other)).status, 201);
});

test('ca hiện tại: tiền dự kiến = đầu ca + tiền mặt, không tính chuyển khoản/thẻ và hóa đơn đã hủy', async () => {
  const s = await newStaff('ca3');
  const id = await mkEdition('Sách ca 3', 100000, 30);
  await open(s, 200000);
  await sell(s, id, 2);
  await sell(s, id, 1, 'TRANSFER');
  await sell(s, id, 1, 'CARD');
  const v = await sell(s, id, 5);
  await api('POST', `/api/staff/pos/sales/${v.data.saleId}/void`, { token: s.token, body: { reason: 'Nhập sai' } });
  const cur = await api('GET', '/api/staff/pos/shifts/current', { token: s.token });
  assert.equal(cur.status, 200);
  assert.equal(cur.data.expectedCash, 400000);
  assert.deepEqual(cur.data.totals, { sales: 3, cash: 200000, transfer: 100000, card: 100000, refundCash: 0, refundTotal: 0 });
});

test('chốt ca: tính chênh lệch, khóa ca, không bán/hủy hóa đơn của ca đã chốt', async () => {
  const s = await newStaff('ca4');
  const id = await mkEdition('Sách ca 4', 80000, 30);
  await open(s, 100000);
  const sale = await sell(s, id, 3);
  const c = await close(s, 330000, 'Thiếu 10k');
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal(c.data.status, 'CLOSED');
  assert.equal(c.data.expectedCash, 340000);
  assert.equal(c.data.countedCash, 330000);
  assert.equal(c.data.difference, -10000);
  assert.equal(c.data.note, 'Thiếu 10k');
  assert.equal((await sell(s, id)).data.error.code, 'SHIFT_NOT_OPEN');
  assert.equal((await api('GET', '/api/staff/pos/shifts/current', { token: s.token })).status, 404);
  const other = await newStaff('ca4b');
  await open(other);
  const voidSale = () => api('POST', `/api/staff/pos/sales/${sale.data.saleId}/void`, { token: other.token, body: { reason: 'Khách đổi ý' } });
  await query(`UPDATE SystemParameter SET paramValue = '0' WHERE paramKey = 'POS_REFUND_DAYS'`);
  invalidateParams();
  const blocked = await voidSale();
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.error.code, 'SHIFT_CLOSED');
  assert.equal((await inv(id)).qtyOnHand, 27);
  await query(`UPDATE SystemParameter SET paramValue = '7' WHERE paramKey = 'POS_REFUND_DAYS'`);
  invalidateParams();
  assert.equal((await voidSale()).status, 200);
  assert.equal((await inv(id)).qtyOnHand, 30);
  const cur = await api('GET', '/api/staff/pos/shifts/current', { token: other.token });
  assert.equal(cur.data.expectedCash, 500000 - 240000);
  assert.equal((await close(s, 0)).status, 404);
  assert.equal((await open(s)).status, 201);
  const [{ n }] = await query(`SELECT COUNT(*) AS n FROM AuditLog WHERE entityType = 'POS_SHIFT' AND entityId = ? AND action IN ('OPEN','CLOSE')`, [
    c.data.shiftId,
  ]);
  assert.equal(n, 2);
});

test('hủy hóa đơn trong ca đang mở được; hóa đơn hủy không tính vào tiền dự kiến lúc chốt', async () => {
  const s = await newStaff('ca5');
  const id = await mkEdition('Sách ca 5', 60000, 30);
  await open(s, 0);
  const a = await sell(s, id, 2);
  await sell(s, id, 1);
  const v = await api('POST', `/api/staff/pos/sales/${a.data.saleId}/void`, { token: s.token, body: { reason: 'Nhập sai' } });
  assert.equal(v.status, 200);
  const c = await close(s, 60000);
  assert.equal(c.data.expectedCash, 60000);
  assert.equal(c.data.difference, 0);
});

test('quyền xem ca: nhân viên chỉ xem ca của mình, ADMIN xem được tất cả', async () => {
  const a = await newStaff('ca6a');
  const b = await newStaff('ca6b');
  const sa = await open(a);
  await open(b);
  assert.equal((await api('GET', `/api/staff/pos/shifts/${sa.data.shiftId}`, { token: b.token })).status, 403);
  assert.equal((await api('GET', `/api/staff/pos/shifts/${sa.data.shiftId}`, { token: a.token })).status, 200);
  assert.equal((await api('GET', `/api/staff/pos/shifts/${sa.data.shiftId}`, { token: ctx.adminToken })).status, 200);
  const mine = await api('GET', '/api/staff/pos/shifts', { token: b.token });
  assert.ok(mine.data.items.length >= 1 && mine.data.items.every((x) => x.staffId === b.staffId));
  const all = await api('GET', '/api/staff/pos/shifts', { token: ctx.adminToken });
  assert.ok(new Set(all.data.items.map((x) => x.staffId)).size > 1);
  assert.equal((await api('GET', `/api/staff/pos/shifts/00000000-0000-4000-8000-000000000000`, { token: ctx.adminToken })).status, 404);
});

test('báo cáo chênh lệch theo thu ngân: tổng thiếu/thừa từng người, chỉ ADMIN xem', async () => {
  const x = await newStaff('ca7x');
  const y = await newStaff('ca7y');
  const id = await mkEdition('Sách ca 7', 100000, 50);
  await open(x, 0);
  await sell(x, id, 1);
  await close(x, 90000);
  await open(x, 0);
  await sell(x, id, 2);
  await close(x, 230000);
  await open(y, 0);
  await sell(y, id, 1, 'TRANSFER');
  await close(y, 0);
  const r = await api('GET', '/api/admin/pos/shift-report', { token: ctx.adminToken });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const rx = r.data.cashiers.find((c) => c.staffId === x.staffId);
  assert.equal(rx.shifts, 2);
  assert.equal(rx.shortage, -10000);
  assert.equal(rx.overage, 30000);
  assert.equal(rx.netDifference, 20000);
  assert.equal(rx.shortShifts, 1);
  assert.equal(rx.overShifts, 1);
  assert.equal(rx.cash, 300000);
  const ry = r.data.cashiers.find((c) => c.staffId === y.staffId);
  assert.equal(ry.netDifference, 0);
  assert.equal(ry.transfer, 100000);
  assert.equal(ry.cash, 0);
  assert.equal((await api('GET', '/api/admin/pos/shift-report', { token: x.token })).status, 403);
});

test('bán song song lúc chốt ca: tiền dự kiến luôn khớp đúng các hóa đơn đã gắn vào ca', async () => {
  const s = await newStaff('ca8');
  const id = await mkEdition('Sách ca 8', 10000, 200);
  const o = await open(s, 0);
  const jobs = Array.from({ length: 8 }, () => sell(s, id, 1));
  const closing = close(s, 0);
  const res = await Promise.all([...jobs, closing]);
  const c = res[res.length - 1];
  assert.equal(c.status, 200, JSON.stringify(c.data));
  const [{ cash, n }] = await query(`SELECT COALESCE(SUM(totalAmount),0) AS cash, COUNT(*) AS n FROM PosSale WHERE shiftId = ? AND status = 'COMPLETED'`, [
    o.data.shiftId,
  ]);
  assert.equal(c.data.expectedCash, Number(cash));
  const okSales = res.slice(0, 8).filter((r) => r.status === 201).length;
  assert.equal(okSales, n);
  for (const r of res.slice(0, 8).filter((r) => r.status !== 201)) assert.equal(r.data.error.code, 'SHIFT_NOT_OPEN');
});

test('trả hàng hóa đơn của ca đã chốt: POS_REFUND_DAYS = 0 thì chặn, quá hạn thì chặn, trong hạn thì nhận và tồn tăng', async () => {
  const s = await newStaff('catra1');
  const id = await mkEdition('Sách trả khác ca', 90000, 10);
  await open(s, 100000);
  const sale = await sell(s, id, 2);
  assert.equal(sale.status, 201, JSON.stringify(sale.data));
  assert.equal((await close(s, 280000)).status, 200);
  const other = await newStaff('catra2');
  assert.equal((await open(other)).status, 201);
  const ret = () =>
    api('POST', `/api/staff/pos/sales/${sale.data.saleId}/return`, {
      token: other.token,
      body: { reason: 'Khách trả', lines: [{ editionId: id, quantity: 1 }] },
    });
  const setDays = async (days) => {
    await query(`UPDATE SystemParameter SET paramValue = ? WHERE paramKey = 'POS_REFUND_DAYS'`, [String(days)]);
    invalidateParams();
  };
  try {
    await setDays(0);
    const off = await ret();
    assert.equal(off.status, 409, JSON.stringify(off.data));
    assert.equal(off.data.error.code, 'SHIFT_CLOSED');
    assert.equal((await inv(id)).qtyOnHand, 8);

    await setDays(1);
    await query(`UPDATE PosSale SET createdAt = NOW() - INTERVAL 3 DAY WHERE saleId = ?`, [sale.data.saleId]);
    const late = await ret();
    assert.equal(late.status, 409, JSON.stringify(late.data));
    assert.equal(late.data.error.code, 'POS_REFUND_WINDOW_EXPIRED');
    assert.equal((await inv(id)).qtyOnHand, 8);

    await setDays(7);
    const ok = await ret();
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
    assert.equal(ok.data.returnedAmount, 90000);
    assert.equal((await inv(id)).qtyOnHand, 9);
  } finally {
    await setDays(7);
  }
});
