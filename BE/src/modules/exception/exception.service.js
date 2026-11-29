import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { conflict, notFound, unprocessable } from '../../utils/errors.js';
import { assignTxnToOrder, findPaymentCandidates } from '../payment/index.js';
import { createUnknownRefund } from '../refund/index.js';
import { scheduleShipment } from '../shipment/index.js';

export async function resolveException(actor, exceptionId, resolution) {
  return withTx(async (conn) => {
    const [e] = await query('SELECT exceptionId, status FROM ExceptionItem WHERE exceptionId = ? FOR UPDATE', [exceptionId], conn);
    if (!e) throw notFound('Không tìm thấy ngoại lệ');
    if (e.status === 'RESOLVED' || e.status === 'AUTO_RESOLVED') throw conflict('Ngoại lệ đã được xử lý', 'EXCEPTION_ALREADY_RESOLVED');
    await query(
      `UPDATE ExceptionItem SET status = 'RESOLVED', resolution = ?, resolvedBy = ?, resolvedAt = NOW() WHERE exceptionId = ?`,
      [resolution, actor.staffId, exceptionId],
      conn,
    );
    await audit(conn, { actorId: actor.accountId, action: 'EXCEPTION_RESOLVE', entityType: 'EXCEPTION', entityId: exceptionId, reason: resolution });
    return { exceptionId, status: 'RESOLVED' };
  });
}

export async function noteException(actor, exceptionId, note) {
  return withTx(async (conn) => {
    const [e] = await query('SELECT status FROM ExceptionItem WHERE exceptionId = ? FOR UPDATE', [exceptionId], conn);
    if (!e) throw notFound('Không tìm thấy ngoại lệ');
    await query(
      `UPDATE ExceptionItem SET notes = CONCAT_WS('\n', notes, CONCAT(DATE_FORMAT(NOW(), '%Y-%m-%d %H:%i'), ' ', ?)),
              assignedTo = IF(status = 'OPEN', ?, assignedTo), status = IF(status = 'OPEN', 'IN_PROGRESS', status)
        WHERE exceptionId = ?`,
      [note, actor.staffId, exceptionId],
      conn,
    );
    await audit(conn, { actorId: actor.accountId, action: 'EXCEPTION_NOTE', entityType: 'EXCEPTION', entityId: exceptionId, reason: note });
    return { exceptionId };
  });
}

export async function autoCloseExceptions() {
  const r = await query(
    `UPDATE ExceptionItem SET status = 'AUTO_RESOLVED', resolution = 'Tự đóng do quá hạn xử lý', resolvedAt = NOW()
      WHERE status IN ('OPEN','IN_PROGRESS') AND autoCloseAt < NOW()`,
  );
  return { closed: r.affectedRows };
}

async function lockUnknownTxn(conn, exceptionId) {
  const [e] = await query('SELECT * FROM ExceptionItem WHERE exceptionId = ? FOR UPDATE', [exceptionId], conn);
  if (!e) throw notFound('Không tìm thấy ngoại lệ');
  if (e.type !== 'UNKNOWN_SEPAY_TXN') throw unprocessable('Ngoại lệ này không phải giao dịch SePay lạ', 'NOT_UNKNOWN_TXN');
  if (e.status === 'RESOLVED' || e.status === 'AUTO_RESOLVED') throw conflict('Ngoại lệ đã được xử lý', 'EXCEPTION_ALREADY_RESOLVED');
  const [txn] = await query('SELECT * FROM PaymentTransaction WHERE transactionId = ? FOR UPDATE', [e.refId], conn);
  if (!txn || txn.orderId || txn.refundStatus) throw conflict('Giao dịch đã được gán hoặc đã có khoản hoàn', 'TXN_ALREADY_HANDLED');
  return txn;
}

const closeException = (conn, actor, exceptionId, resolution) =>
  query(
    `UPDATE ExceptionItem SET status = 'RESOLVED', resolution = ?, resolvedBy = ?, resolvedAt = NOW() WHERE exceptionId = ?`,
    [resolution, actor.staffId, exceptionId],
    conn,
  );

export async function assignException(actor, exceptionId, { type, refId }) {
  const out = await withTx(async (conn) => {
    const txn = await lockUnknownTxn(conn, exceptionId);
    const candidates = await findPaymentCandidates({ amount: Number(txn.amount), at: txn.bankTxnAt ?? txn.createdAt }, conn);
    if (!candidates.some((c) => c.type === type && c.refId === refId))
      throw unprocessable('Đơn không khớp số tiền hoặc ngoài khung 24 giờ trước giao dịch', 'ASSIGN_NOT_CANDIDATE');
    if (type !== 'ORDER') throw unprocessable('Loại đơn không hợp lệ', 'ASSIGN_NOT_CANDIDATE');
    const r = await assignTxnToOrder(conn, txn, refId);
    await closeException(conn, actor, exceptionId, `Đã gán cho đơn ${candidates.find((c) => c.refId === refId).code}`);
    await audit(conn, {
      actorId: actor.accountId,
      action: 'EXCEPTION_ASSIGN',
      entityType: 'EXCEPTION',
      entityId: exceptionId,
      newValue: { type, refId, transactionId: txn.transactionId, amount: Number(txn.amount) },
    });
    return r;
  });
  if (type === 'ORDER') scheduleShipment(out.orderId);
  return { exceptionId, status: 'RESOLVED', ...out };
}

export async function refundException(actor, exceptionId, account) {
  return withTx(async (conn) => {
    const txn = await lockUnknownTxn(conn, exceptionId);
    const refundId = await createUnknownRefund(conn, { transactionId: txn.transactionId, amount: Number(txn.amount), ...account });
    await closeException(conn, actor, exceptionId, 'Đã tạo khoản hoàn cho người chuyển');
    await audit(conn, {
      actorId: actor.accountId,
      action: 'EXCEPTION_REFUND',
      entityType: 'EXCEPTION',
      entityId: exceptionId,
      newValue: { refundId, transactionId: txn.transactionId, amount: Number(txn.amount) },
    });
    return { exceptionId, status: 'RESOLVED', refundId };
  });
}
