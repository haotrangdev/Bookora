import { reportQuery as query } from '../../db.js';
import { range, vn } from '../../utils/date.js';
import { RETURN_GOODS } from './returns.sql.js';

const KEYS = { ONLINE: 'onlineSale', POS: 'pos' };

export async function revenueSummary({ groupBy, ...r }) {
  const [start, end] = range(r);
  const fmt = groupBy === 'month' ? '%Y-%m' : '%Y-%m-%d';
  const p = (col) => `DATE_FORMAT(${vn(col)}, '${fmt}')`;
  const when = (col) => `${col} >= ? AND ${col} < ?`;
  const win = [start, end];
  const rows = await query(
    `SELECT period, stream, SUM(amount) AS amount FROM (
       SELECT ${p('o.completedAt')} AS period, 'ONLINE' AS stream, o.subtotal - o.discountAmount - ${RETURN_GOODS} AS amount
         FROM Orders o WHERE o.orderStatus = 'COMPLETED' AND ${when('o.completedAt')}
       UNION ALL
       SELECT ${p('s.createdAt')}, 'POS', s.totalAmount - COALESCE((SELECT SUM(pr.amount) FROM PosSaleReturn pr WHERE pr.saleId = s.saleId), 0) FROM PosSale s WHERE s.status = 'COMPLETED' AND ${when('s.createdAt')}
     ) x GROUP BY period, stream ORDER BY period`,
    [...win, ...win],
  );
  const zero = () => ({ ...Object.fromEntries(Object.values(KEYS).map((k) => [k, 0])) });
  const byPeriod = new Map();
  const totals = zero();
  for (const { period, stream, amount } of rows) {
    const row = byPeriod.get(period) ?? { period, ...zero() };
    row[KEYS[stream]] += Number(amount);
    totals[KEYS[stream]] += Number(amount);
    byPeriod.set(period, row);
  }
  const sum = (o) => Object.values(KEYS).reduce((t, k) => t + o[k], 0);
  return {
    groupBy,
    from: start,
    to: end,
    rows: [...byPeriod.values()].map((r) => ({ ...r, total: sum(r) })),
    totals: { ...totals, total: sum(totals) },
  };
}
