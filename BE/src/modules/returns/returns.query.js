import { query } from '../../db.js';
import { dayFilter } from '../../utils/date.js';
import { notFound } from '../../utils/errors.js';
import { escapeLike } from '../../utils/text.js';
import { limitOffset, paged, sortBy, PAGE_SIZE } from '../../utils/pagination.js';

const COLS = `r.returnId, r.orderId, o.orderCode, r.reason, r.resolution, r.exchangeOrderId, r.status, r.imageUrls, r.inspectionNote, r.shipBackDueAt, r.inspectedAt, r.createdAt,
  (SELECT s.ghnOrderCode FROM Shipment s WHERE s.orderId = r.orderId AND s.direction = 'RETURN_PICKUP') AS pickupCode,
  (SELECT s.status FROM Shipment s WHERE s.orderId = r.orderId AND s.direction = 'RETURN_PICKUP') AS pickupStatus`;
const FROM = `FROM ReturnRequest r JOIN Orders o ON o.orderId = r.orderId`;

export async function listMyReturns(customerId) {
  return query(`SELECT ${COLS} ${FROM} WHERE r.customerId = ? ORDER BY r.createdAt DESC`, [customerId]);
}

const RETURN_SORT = { createdAt: 'r.createdAt', status: 'r.status', orderCode: 'o.orderCode', shipBackDueAt: 'r.shipBackDueAt' };

export async function listReturns({ from, to, q, status, page, pageSize = PAGE_SIZE.DEFAULT, sort }) {
  const where = [],
    params = [];
  if (q) {
    where.push('o.orderCode LIKE ?');
    params.push(`%${escapeLike(q)}%`);
  }
  if (status) {
    where.push('r.status = ?');
    params.push(status);
  }
  const d = dayFilter('r.createdAt', { from, to });
  where.push(...d.sql);
  params.push(...d.params);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await query(`SELECT COUNT(*) AS total ${FROM} ${w}`, params);
  const items = await query(
    `SELECT ${COLS}, o.customerId ${FROM} ${w} ORDER BY ${sortBy(RETURN_SORT, sort, 'r.createdAt DESC, r.returnId')} LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(page, pageSize)],
  );
  return paged(items, total, page, pageSize);
}

export async function getReturn(returnId) {
  const [r] = await query(`SELECT ${COLS}, o.customerId, o.totalAmount, o.paymentMethod ${FROM} WHERE r.returnId = ?`, [returnId]);
  if (!r) throw notFound('Không tìm thấy yêu cầu đổi trả');
  r.items = await query(
    `SELECT oi.orderItemId, oi.editionId, oi.quantity, oi.unitPrice, w.title, COALESCE(ri.quantity, 0) AS returnQuantity
       FROM OrderItem oi JOIN Edition e ON e.editionId = oi.editionId JOIN Work w ON w.workId = e.workId
       LEFT JOIN ReturnItem ri ON ri.orderItemId = oi.orderItemId AND ri.returnId = ?
      WHERE oi.orderId = ?`,
    [returnId, r.orderId],
  );
  return r;
}
