import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, teardown, placeOrder, sepayHook, sepayPayload, api, ctx, query } from '../helpers.js';
import { encryptText, decryptText } from '../../src/utils/security.js';

before(setup);
after(teardown);

const account = { bankName: 'Vietcombank', accountNumber: '0123456789', accountHolderName: 'nguyen van a' };

async function paidCancelledOrder() {
  const { c, order } = await placeOrder('SEPAY');
  await sepayHook(sepayPayload(order));
  await api('POST', `/api/orders/${order.orderId}/cancel`, { token: c.token, body: {} });
  const [refund] = await query('SELECT refundId FROM Refund WHERE orderId = ?', [order.orderId]);
  return { c, refundId: refund.refundId };
}

test('mã hóa tài khoản: khứ hồi đúng, mỗi lần mã hóa khác nhau', () => {
  const a = encryptText('0123456789');
  assert.notEqual(a.toString('hex'), encryptText('0123456789').toString('hex'));
  assert.equal(decryptText(a), '0123456789');
});

test('khách nhập tài khoản nhận hoàn tiền: lưu mã hóa, chỉ thấy 4 số cuối, admin xem đủ và có ghi lịch sử', async () => {
  const { c, refundId } = await paidCancelledOrder();
  const put = await api('PUT', `/api/refunds/${refundId}/account`, { token: c.token, body: account });
  assert.equal(put.status, 200);
  assert.equal(put.data.accountLast4, '6789');
  assert.equal(put.data.accountHolderName, 'NGUYEN VAN A');

  const [row] = await query('SELECT accountNumberEnc FROM Refund WHERE refundId = ?', [refundId]);
  assert.ok(!row.accountNumberEnc.toString('utf8').includes('0123456789'));

  const mine = await api('GET', '/api/refunds', { token: c.token });
  const r = mine.data.find((x) => x.refundId === refundId);
  assert.equal(r.accountLast4, '6789');
  assert.equal(JSON.stringify(mine.data).includes('0123456789'), false);

  const list = await api('GET', '/api/admin/refunds?status=AWAITING_TRANSFER', { token: ctx.adminToken });
  assert.equal(list.data.items.find((x) => x.refundId === refundId).hasAccount, true);
  assert.equal(JSON.stringify(list.data).includes('0123456789'), false);

  assert.equal((await api('GET', `/api/admin/refunds/${refundId}`, { token: ctx.staffToken })).status, 403);
  const full = await api('GET', `/api/admin/refunds/${refundId}`, { token: ctx.adminToken });
  assert.equal(full.data.accountNumber, '0123456789');
  const [{ n }] = await query(`SELECT COUNT(*) n FROM AuditLog WHERE action = 'REFUND_VIEW_ACCOUNT' AND entityId = ?`, [refundId]);
  assert.equal(n, 1);
});

test('tài khoản hoàn tiền: sai định dạng 400/422, khoản của người khác 404, đã hoàn tất 409', async () => {
  const { c, refundId } = await paidCancelledOrder();
  const bad = await api('PUT', `/api/refunds/${refundId}/account`, { token: c.token, body: { ...account, accountNumber: 'abc' } });
  assert.ok([400, 422].includes(bad.status));
  const other = await paidCancelledOrder();
  assert.equal((await api('PUT', `/api/refunds/${refundId}/account`, { token: other.c.token, body: account })).status, 404);
  assert.equal((await api('PUT', `/api/refunds/${refundId}/account`, { body: account })).status, 401);
  await api('POST', `/api/admin/refunds/${refundId}/complete`, { token: ctx.adminToken, body: { bankTxnRef: 'FT1' } });
  assert.equal((await api('PUT', `/api/refunds/${refundId}/account`, { token: c.token, body: account })).status, 409);
});
