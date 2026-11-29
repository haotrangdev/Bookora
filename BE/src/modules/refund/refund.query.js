import { query } from '../../db.js';
import { dayFilter } from '../../utils/date.js';
import { audit } from '../../lib/audit.js';
import { notFound } from '../../utils/errors.js';
import { decryptText } from '../../utils/security.js';
import { escapeLike } from '../../utils/text.js';
import { limitOffset, paged, sortBy, PAGE_SIZE } from '../../utils/pagination.js';

const REFUND_SORT = { createdAt: 'r.createdAt', amount: 'r.amount', status: 'r.status', refundCode: 'r.refundCode', completedAt: 'r.completedAt' };

export async function listRefunds({ from, to, q, status, page, pageSize = PAGE_SIZE.DEFAULT, sort }) {
  const where = [],
    params = [];
  if (q) {
    where.push('(r.refundCode LIKE ? OR o.orderCode LIKE ?)');
    params.push(`%${escapeLike(q)}%`, `%${escapeLike(q)}%`);
  }
  if (status) {
    where.push('r.status = ?');
    params.push(status);
  }
  const d = dayFilter('r.createdAt', { from, to });
  where.push(...d.sql);
  params.push(...d.params);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const tbl = 'FROM Refund r LEFT JOIN Orders o ON o.orderId = r.orderId';
  const [{ total }] = await query(`SELECT COUNT(*) AS total ${tbl} ${w}`, params);
  const items = await query(
    `SELECT r.refundId, r.refundCode, r.orderId, o.orderCode, r.source, r.method, r.amount, r.status, r.bankTxnRef, r.createdAt, r.completedAt, r.bankName, r.accountHolderName, (r.accountNumberEnc IS NOT NULL) AS hasAccount
       ${tbl} ${w} ORDER BY ${sortBy(REFUND_SORT, sort, 'r.createdAt DESC, r.refundId')} LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(page, pageSize)],
  );
  return paged(
    items.map((i) => ({ ...i, hasAccount: !!i.hasAccount })),
    total,
    page,
    pageSize,
  );
}

export async function listMyRefunds(customerId) {
  const rows = await query(
    `SELECT refundId, refundCode, orderId, source, amount, status, bankName, accountHolderName, accountNumberEnc, createdAt, completedAt
       FROM Refund WHERE customerId = ? ORDER BY createdAt DESC`,
    [customerId],
  );
  return rows.map(({ accountNumberEnc, ...r }) => ({ ...r, accountLast4: accountNumberEnc ? decryptText(accountNumberEnc).slice(-4) : null }));
}

export async function getRefundForPayout(actor, refundId) {
  const [r] = await query(`SELECT refundId, refundCode, source, amount, status, bankName, accountHolderName, accountNumberEnc FROM Refund WHERE refundId = ?`, [
    refundId,
  ]);
  if (!r) throw notFound('Không tìm thấy khoản hoàn tiền');
  const { accountNumberEnc, ...rest } = r;
  await audit(undefined, { actorId: actor.accountId, action: 'REFUND_VIEW_ACCOUNT', entityType: 'REFUND', entityId: refundId });
  return { ...rest, accountNumber: accountNumberEnc ? decryptText(accountNumberEnc) : null };
}
