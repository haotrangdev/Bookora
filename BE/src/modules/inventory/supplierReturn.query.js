import { query } from '../../db.js';
import { dayFilter } from '../../utils/date.js';
import { notFound } from '../../utils/errors.js';
import { escapeLike } from '../../utils/text.js';
import { limitOffset, paged, sortBy, PAGE_SIZE } from '../../utils/pagination.js';

const num = (r) => ({
  ...r,
  totalAmount: Number(r.totalAmount),
  creditApplied: Number(r.creditApplied),
  refundDue: Number(r.refundDue),
  refundedAmount: Number(r.refundedAmount),
  refundOutstanding: Math.round((Number(r.refundDue) - Number(r.refundedAmount)) * 100) / 100,
});

export async function getReturn(returnId) {
  const [r] = await query(
    `SELECT r.*, s.name AS supplierName, v.voucherCode FROM SupplierReturn r JOIN Supplier s ON s.supplierId = r.supplierId
       LEFT JOIN ImportVoucher v ON v.voucherId = r.voucherId WHERE r.returnId = ?`,
    [returnId],
  );
  if (!r) throw notFound('Không tìm thấy phiếu trả hàng NCC');
  const details = await query(
    `SELECT d.detailId, d.editionId, e.isbn, w.title, d.quantity, d.unitCost, d.lineTotal
       FROM SupplierReturnDetail d JOIN Edition e ON e.editionId = d.editionId JOIN Work w ON w.workId = e.workId WHERE d.returnId = ? ORDER BY w.title`,
    [returnId],
  );
  const credits = await query(
    `SELECT p.paymentId, p.voucherId, v.voucherCode, p.amount, p.paidAt FROM SupplierPayment p JOIN ImportVoucher v ON v.voucherId = p.voucherId WHERE p.returnId = ? ORDER BY p.createdAt`,
    [returnId],
  );
  const refunds = await query('SELECT refundId, amount, receivedAt, note, createdAt FROM SupplierRefund WHERE returnId = ? ORDER BY createdAt', [returnId]);
  return { ...num(r), details, credits, refunds: refunds.map((x) => ({ ...x, amount: Number(x.amount) })) };
}

const SRETURN_SORT = { createdAt: 'r.createdAt', returnCode: 'r.returnCode', totalAmount: 'r.totalAmount', supplierName: 's.name', status: 'r.status' };

export async function listReturns({ from, to, q, status, supplierId, page, pageSize = PAGE_SIZE.DEFAULT, sort }) {
  const where = [],
    params = [];
  if (q) {
    where.push('(r.returnCode LIKE ? OR s.name LIKE ?)');
    params.push(`%${escapeLike(q)}%`, `%${escapeLike(q)}%`);
  }
  if (status) {
    where.push('r.status = ?');
    params.push(status);
  }
  if (supplierId) {
    where.push('r.supplierId = ?');
    params.push(supplierId);
  }
  const d = dayFilter('r.createdAt', { from, to });
  where.push(...d.sql);
  params.push(...d.params);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const tbl = 'FROM SupplierReturn r JOIN Supplier s ON s.supplierId = r.supplierId';
  const [{ total }] = await query(`SELECT COUNT(*) AS total ${tbl} ${w}`, params);
  const items = await query(
    `SELECT r.returnId, r.returnCode, r.supplierId, s.name AS supplierName, r.status, r.reason, r.totalQuantity, r.totalAmount, r.creditApplied, r.refundDue, r.refundedAmount, r.createdAt, r.confirmedAt
       ${tbl} ${w} ORDER BY ${sortBy(SRETURN_SORT, sort, 'r.createdAt DESC')} LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(page, pageSize)],
  );
  return paged(items.map(num), total, page, pageSize);
}
