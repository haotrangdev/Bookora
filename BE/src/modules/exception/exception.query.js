import { query } from '../../db.js';
import { dayFilter } from '../../utils/date.js';
import { notFound, unprocessable } from '../../utils/errors.js';
import { findPaymentCandidates } from '../payment/index.js';
import { limitOffset, paged, sortBy, PAGE_SIZE } from '../../utils/pagination.js';

const EXCEPTION_SORT = { createdAt: 'createdAt', dueAt: 'dueAt', level: 'level', status: 'status', type: 'type' };

export async function listExceptions({ from, to, status, type, page, pageSize = PAGE_SIZE.DEFAULT, sort }) {
  const where = [],
    params = [];
  if (status) (where.push('status = ?'), params.push(status));
  if (type) (where.push('type = ?'), params.push(type));
  const d = dayFilter('createdAt', { from, to });
  where.push(...d.sql);
  params.push(...d.params);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM ExceptionItem ${w}`, params);
  const items = await query(
    `SELECT exceptionId, type, refType, refId, level, status, detail, notes, dueAt, autoCloseAt, resolution, resolvedAt, createdAt,
            (status IN ('OPEN','IN_PROGRESS') AND dueAt < NOW()) AS overdue
       FROM ExceptionItem ${w} ORDER BY ${sortBy(EXCEPTION_SORT, sort, "(status IN ('OPEN','IN_PROGRESS')) DESC, dueAt, exceptionId")} LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(page, pageSize)],
  );
  return paged(
    items.map((i) => ({ ...i, overdue: !!i.overdue })),
    total,
    page,
    pageSize,
  );
}

export async function listCandidates(exceptionId) {
  const [e] = await query(
    `SELECT e.type, e.status, t.transactionId, t.amount, t.transferContent, t.bankTxnAt, t.createdAt, t.orderId
       FROM ExceptionItem e LEFT JOIN PaymentTransaction t ON t.transactionId = e.refId WHERE e.exceptionId = ?`,
    [exceptionId],
  );
  if (!e) throw notFound('Không tìm thấy ngoại lệ');
  if (e.type !== 'UNKNOWN_SEPAY_TXN' || !e.transactionId) throw unprocessable('Ngoại lệ này không phải giao dịch SePay lạ', 'NOT_UNKNOWN_TXN');
  const at = e.bankTxnAt ?? e.createdAt;
  const candidates = e.orderId || ['RESOLVED', 'AUTO_RESOLVED'].includes(e.status) ? [] : await findPaymentCandidates({ amount: Number(e.amount), at });
  return { exceptionId, transactionId: e.transactionId, amount: Number(e.amount), content: e.transferContent, at, candidates };
}
