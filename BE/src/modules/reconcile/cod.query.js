import { query } from '../../db.js';
import { getInt } from '../../lib/params.js';
import { limitOffset, paged } from '../../utils/pagination.js';

export const OUTSTANDING = `FROM Shipment s JOIN Orders o ON o.orderId = s.orderId
  WHERE s.direction = 'FORWARD' AND s.status = 'DELIVERED' AND s.codAmount > 0 AND s.codRemitId IS NULL`;

export async function codOutstanding() {
  const warn = await getInt('COD_REMIT_WARN_DAYS');
  const [t] = await query(
    `SELECT COUNT(*) AS count, COALESCE(SUM(s.codAmount), 0) AS total, MIN(o.completedAt) AS oldest,
            COALESCE(SUM(?  > 0 AND o.completedAt < NOW() - INTERVAL ? DAY), 0) AS overdueCount,
            COALESCE(SUM(IF(? > 0 AND o.completedAt < NOW() - INTERVAL ? DAY, s.codAmount, 0)), 0) AS overdueTotal
     ${OUTSTANDING}`,
    [warn, warn, warn, warn],
  );
  const items = await query(
    `SELECT o.orderCode, s.ghnOrderCode, s.codAmount, o.completedAt AS deliveredAt, DATEDIFF(NOW(), o.completedAt) AS ageDays
     ${OUTSTANDING} ORDER BY o.completedAt LIMIT 200`,
  );
  return {
    count: Number(t.count),
    total: Number(t.total),
    oldest: t.oldest,
    overdue: { days: warn, count: Number(t.overdueCount), total: Number(t.overdueTotal) },
    items,
  };
}

export async function listRemittances(page) {
  const [size, offset] = limitOffset(page);
  const [{ n }] = await query('SELECT COUNT(*) AS n FROM CodRemittance');
  const items = await query(
    `SELECT remitId, refCode, receivedAt, codTotal, feeAmount, amount, amount - (codTotal - feeAmount) AS difference, shipmentCount, note, createdAt
     FROM CodRemittance ORDER BY createdAt DESC LIMIT ? OFFSET ?`,
    [size, offset],
  );
  return paged(items, Number(n), page);
}
