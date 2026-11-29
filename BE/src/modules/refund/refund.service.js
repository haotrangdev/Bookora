import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { notifyOrder } from '../../lib/notify.js';
import { conflict, notFound } from '../../utils/errors.js';
import { uuid, randomOrderCode, encryptText } from '../../utils/security.js';
import { refundableAmount } from './amount.js';
import { REFUND_STATUS, PAYMENT_STATUS } from '../../constants.js';

export async function createRefund(conn, { order, transactionId = null, source, amount, returnId = null }) {
  const [dup] = await query(
    'SELECT refundId FROM Refund WHERE orderId = ? AND source = ? AND transactionId <=> ?',
    [order.orderId, source, transactionId],
    conn,
  );
  if (dup) return dup.refundId;
  const refundId = uuid();
  await query(
    `INSERT INTO Refund (refundId, refundCode, orderId, transactionId, customerId, source, method, amount, status, returnId)
     VALUES (?,?,?,?,?,?, 'BANK_TRANSFER', ?, 'AWAITING_TRANSFER', ?)`,
    [refundId, 'HT' + randomOrderCode().slice(2), order.orderId, transactionId, order.customerId, source, amount, returnId],
    conn,
  );
  if (transactionId) await query(`UPDATE PaymentTransaction SET refundStatus = 'REFUND_PENDING' WHERE transactionId = ?`, [transactionId], conn);
  return refundId;
}

export async function createUnknownRefund(conn, { transactionId, amount, bankName, accountNumber, accountHolderName }) {
  const refundId = uuid();
  await query(
    `INSERT INTO Refund (refundId, refundCode, transactionId, source, method, amount, status, bankName, accountNumberEnc, accountHolderName)
     VALUES (?,?,?, 'UNKNOWN_TXN', 'BANK_TRANSFER', ?, 'AWAITING_TRANSFER', ?,?,?)`,
    [
      refundId,
      'HT' + randomOrderCode().slice(2),
      transactionId,
      amount,
      bankName ?? null,
      accountNumber ? encryptText(accountNumber) : null,
      accountHolderName?.toUpperCase() ?? null,
    ],
    conn,
  );
  await query(`UPDATE PaymentTransaction SET refundStatus = 'REFUND_PENDING' WHERE transactionId = ?`, [transactionId], conn);
  return refundId;
}

export async function refundAmountForOrder(conn, orderId) {
  const [t] = await query(
    `SELECT t.transactionId, t.amount, o.totalAmount,
            (SELECT COALESCE(SUM(r.amount), 0) FROM Refund r WHERE r.transactionId = t.transactionId AND r.source = 'OVERPAID') AS overpaidRefunded
       FROM PaymentTransaction t JOIN Orders o ON o.orderId = t.orderId
      WHERE t.orderId = ? AND t.status = 'SUCCESS' AND t.provider <> 'COD' ORDER BY t.createdAt LIMIT 1`,
    [orderId],
    conn,
  );
  return t ? { transactionId: t.transactionId, amount: refundableAmount(t) } : null;
}

export async function applyComplete(conn, actor, refundId, { bankTxnRef, note }) {
  const [r] = await query('SELECT * FROM Refund WHERE refundId = ? FOR UPDATE', [refundId], conn);
  if (!r) throw notFound('Không tìm thấy khoản hoàn tiền');
  if (r.status === REFUND_STATUS.REFUNDED) throw conflict('Khoản hoàn tiền đã hoàn tất', 'REFUND_ALREADY_DONE');
  await query(
    `UPDATE Refund SET status='REFUNDED', transferredBy=?, transferredAt=NOW(), completedAt=NOW(), bankTxnRef=? WHERE refundId=?`,
    [actor.staffId, bankTxnRef, refundId],
    conn,
  );
  if (r.transactionId) await query(`UPDATE PaymentTransaction SET refundStatus='REFUNDED' WHERE transactionId=?`, [r.transactionId], conn);
  if (r.orderId) {
    const [{ open }] = await query(`SELECT COUNT(*) AS open FROM Refund WHERE orderId = ? AND status <> 'REFUNDED'`, [r.orderId], conn);
    const [o] = await query('SELECT * FROM Orders WHERE orderId = ? FOR UPDATE', [r.orderId], conn);
    if (!open && o.paymentStatus === PAYMENT_STATUS.REFUND_PENDING)
      await query(`UPDATE Orders SET paymentStatus='REFUNDED' WHERE orderId=?`, [r.orderId], conn);
    await notifyOrder(conn, o, 'REFUNDED', { amount: r.amount, bankTxnRef, dedupe: refundId });
  }
  await audit(conn, {
    actorId: actor.accountId,
    action: 'REFUND_DONE',
    entityType: 'REFUND',
    entityId: refundId,
    newValue: { bankTxnRef, amount: r.amount },
    reason: note ?? null,
  });
  return { refundId, status: 'REFUNDED' };
}

export const completeRefund = (actor, refundId, body) => withTx((conn) => applyComplete(conn, actor, refundId, body));

export async function setRefundAccount(customerId, refundId, { bankName, accountNumber, accountHolderName }) {
  const [r] = await query('SELECT refundId, status FROM Refund WHERE refundId = ? AND customerId = ?', [refundId, customerId]);
  if (!r) throw notFound('Không tìm thấy khoản hoàn tiền');
  if (r.status !== REFUND_STATUS.AWAITING_TRANSFER) throw conflict('Khoản hoàn tiền đã hoàn tất, không đổi được tài khoản', 'REFUND_ALREADY_DONE');
  await query('UPDATE Refund SET bankName = ?, accountNumberEnc = ?, accountHolderName = ? WHERE refundId = ?', [
    bankName,
    encryptText(accountNumber),
    accountHolderName.toUpperCase(),
    refundId,
  ]);
  return { refundId, bankName, accountLast4: accountNumber.slice(-4), accountHolderName: accountHolderName.toUpperCase() };
}
