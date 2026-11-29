import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { setup, teardown, placeOrder, sepayHook, sepayPayload, api, ctx, query, uuid } from '../helpers.js';

before(setup);
after(teardown);

const account = { bankName: 'Vietcombank', accountNumber: '0123456789', accountHolderName: 'nguyen van a' };
const accountVi = { bankName: 'Ngân hàng Á Châu', accountNumber: '9876543210', accountHolderName: 'Nguyễn Văn Đạt' };

async function cancelled(withAccount, acc = account) {
  const { c, order } = await placeOrder('SEPAY');
  await sepayHook(sepayPayload(order));
  await api('POST', `/api/orders/${order.orderId}/cancel`, { token: c.token, body: {} });
  const [refund] = await query('SELECT refundId, refundCode FROM Refund WHERE orderId = ?', [order.orderId]);
  if (withAccount) assert.equal((await api('PUT', `/api/refunds/${refund.refundId}/account`, { token: c.token, body: acc })).status, 200);
  return { ...refund, amount: order.totalAmount };
}

const download = async (token) => {
  const res = await ctx.rawFetch(`${ctx.baseUrl}/api/admin/refunds/batch.xlsx`, { headers: { authorization: `Bearer ${token}` } });
  return { status: res.status, buf: Buffer.from(await res.arrayBuffer()) };
};

test('T39 xuất file lô: chỉ khoản đã có tài khoản và chờ chuyển, giải mã số tài khoản, ghi lịch sử; nhân viên bị chặn', async () => {
  const a = await cancelled(true);
  const b = await cancelled(false);
  assert.equal((await download(ctx.staffToken)).status, 403);
  const { status, buf } = await download(ctx.adminToken);
  assert.equal(status, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const rows = [];
  wb.worksheets[0].eachRow((r) => rows.push(r.values.slice(1)));
  assert.deepEqual(rows[0].slice(0, 6), ['STT', 'Tên người nhận', 'Số tài khoản', 'Ngân hàng', 'Số tiền', 'Nội dung chuyển khoản']);
  const rowA = rows.find((r) => r[6] === a.refundCode);
  assert.equal(rowA[1], 'NGUYEN VAN A');
  assert.equal(rowA[2], '0123456789');
  assert.equal(rowA[4], a.amount);
  assert.match(rowA[5], new RegExp(a.refundCode));
  assert.ok(!rows.some((r) => r[6] === b.refundCode));
  const [log] = await query(`SELECT 1 AS x FROM AuditLog WHERE action = 'REFUND_BATCH_EXPORT' LIMIT 1`);
  assert.ok(log);
});

test('T39 xác nhận lô: đánh dấu đã chuyển trong một transaction, gọi lại không đổi gì, id lạ bị bỏ qua', async () => {
  const a = await cancelled(true);
  const b = await cancelled(true);
  const confirm = (items, token = ctx.adminToken) => api('POST', '/api/admin/refunds/batch/confirm', { token, body: { items } });
  assert.equal((await confirm([{ refundId: a.refundId, bankTxnRef: 'FT1' }], ctx.staffToken)).status, 403);
  assert.equal((await confirm([])).status, 400);
  const r = await confirm([
    { refundId: a.refundId, bankTxnRef: 'FT-A' },
    { refundId: b.refundId, bankTxnRef: 'FT-B' },
    { refundId: uuid(), bankTxnRef: 'FT-X' },
  ]);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.confirmed, 2);
  assert.deepEqual(
    r.data.skipped.map((s) => s.reason),
    ['NOT_FOUND'],
  );
  const rows = await query('SELECT refundId, status, bankTxnRef, transferredBy FROM Refund WHERE refundId IN (?, ?)', [a.refundId, b.refundId]);
  assert.ok(rows.every((x) => x.status === 'REFUNDED' && x.transferredBy));
  assert.equal(rows.find((x) => x.refundId === a.refundId).bankTxnRef, 'FT-A');
  const again = await confirm([{ refundId: a.refundId, bankTxnRef: 'FT-OTHER' }]);
  assert.equal(again.data.confirmed, 0);
  assert.equal(again.data.skipped[0].reason, 'ALREADY_DONE');
  assert.equal((await query('SELECT bankTxnRef FROM Refund WHERE refundId = ?', [a.refundId]))[0].bankTxnRef, 'FT-A');
  const { buf } = await download(ctx.adminToken);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const codes = [];
  wb.worksheets[0].eachRow((row) => codes.push(row.values[7]));
  assert.ok(!codes.includes(a.refundCode) && !codes.includes(b.refundCode));
});

test('xuất file lô bỏ dấu tên và ngân hàng như mẫu nhập lô ngân hàng; xác nhận lô bỏ qua khoản chưa có tài khoản', async () => {
  const a = await cancelled(true, accountVi);
  const b = await cancelled(false);
  const { buf } = await download(ctx.adminToken);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const rows = [];
  wb.worksheets[0].eachRow((r) => rows.push(r.values.slice(1)));
  const row = rows.find((r) => r[6] === a.refundCode);
  assert.equal(row[1], 'NGUYEN VAN DAT');
  assert.equal(row[3], 'Ngan hang A Chau');
  assert.match(row[5], /^HOAN TIEN HT/);
  const r = await api('POST', '/api/admin/refunds/batch/confirm', { token: ctx.adminToken, body: { items: [{ refundId: b.refundId, bankTxnRef: 'FT-B' }] } });
  assert.equal(r.status, 200);
  assert.equal(r.data.confirmed, 0);
  assert.equal(r.data.skipped[0].reason, 'NO_ACCOUNT');
  assert.equal((await query('SELECT status FROM Refund WHERE refundId = ?', [b.refundId]))[0].status, 'AWAITING_TRANSFER');
});
