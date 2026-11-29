import { query } from '../../db.js';
import { buildPackingBatch } from './packing.batch.js';

export const PACKING_LIMIT_DEFAULT = 50;
export const PACKING_LIMIT_MAX = 200;

export async function getPackingBatch({ limit = PACKING_LIMIT_DEFAULT } = {}) {
  const n = Math.min(Math.max(Math.trunc(Number(limit)) || PACKING_LIMIT_DEFAULT, 1), PACKING_LIMIT_MAX);
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM Orders WHERE orderStatus IN ('CONFIRMED','PACKING') AND fulfillment = 'SHIP'`);
  const rows = await query(
    `SELECT o.orderId, o.orderCode, o.orderStatus, o.paymentMethod, o.totalAmount, o.confirmedAt, o.shippingAddressSnapshot AS address, s.ghnOrderCode AS waybill
       FROM Orders o LEFT JOIN Shipment s ON s.orderId = o.orderId AND s.direction = 'FORWARD'
      WHERE o.orderStatus IN ('CONFIRMED','PACKING') AND o.fulfillment = 'SHIP'
      ORDER BY o.confirmedAt, o.orderId LIMIT ?`,
    [n],
  );
  const items = rows.length
    ? await query(
        `SELECT oi.orderId, oi.editionId, e.isbn, w.title, oi.quantity
           FROM OrderItem oi JOIN Edition e ON e.editionId = oi.editionId JOIN Work w ON w.workId = e.workId
          WHERE oi.orderId IN (?) ORDER BY oi.orderItemId`,
        [rows.map((r) => r.orderId)],
      )
    : [];
  const batch = buildPackingBatch(
    rows.map((r) => ({ ...r, address: typeof r.address === 'string' ? JSON.parse(r.address) : r.address })),
    items,
  );
  return { limit: n, totalWaiting: Number(total), ...batch };
}
