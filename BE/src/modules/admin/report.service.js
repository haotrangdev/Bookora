import { soldSql } from '../catalog/index.js';
import { soldSubquery } from '../inventory/index.js';
import { reportQuery as query } from '../../db.js';
import { range, vn } from '../../utils/date.js';
import { getInt } from '../../lib/params.js';
import { RETURN_GOODS, RETURN_SHIP } from './returns.sql.js';

export async function revenueReport({ groupBy, ...r }) {
  const [start, end] = range(r);
  if (groupBy === 'category' || groupBy === 'publisher') {
    const label =
      groupBy === 'publisher'
        ? `COALESCE((SELECT p.name FROM Publisher p WHERE p.publisherId = e.publisherId), 'Chưa rõ NXB')`
        : `COALESCE((SELECT c.name FROM WorkCategory wc JOIN Category c ON c.categoryId = wc.categoryId WHERE wc.workId = e.workId ORDER BY c.name LIMIT 1), 'Chưa phân loại')`;
    const win = `o.orderStatus = 'COMPLETED' AND o.completedAt >= ? AND o.completedAt < ?`;
    const rows = await query(
      `SELECT \`group\`, ROUND(SUM(revenue)) AS revenue, ROUND(SUM(grossProfit)) AS grossProfit, SUM(units) AS units FROM (
         SELECT ${label} AS \`group\`, oi.lineTotal - oi.discountAllocated AS revenue, oi.lineTotal - oi.discountAllocated - COALESCE(oi.costPrice, 0) * oi.quantity AS grossProfit, oi.quantity AS units
           FROM Orders o JOIN OrderItem oi ON oi.orderId = o.orderId JOIN Edition e ON e.editionId = oi.editionId
          WHERE ${win}
         UNION ALL
         SELECT ${label}, -g, -g, -ri.quantity
           FROM (SELECT ri.orderItemId, ri.quantity, oi.unitPrice * ri.quantity - FLOOR(oi.discountAllocated * ri.quantity / oi.quantity) AS g
                   FROM ReturnItem ri JOIN OrderItem oi ON oi.orderItemId = ri.orderItemId
                  WHERE EXISTS (SELECT 1 FROM Refund f WHERE f.returnId = ri.returnId AND f.source = 'RETURN' AND f.status = 'REFUNDED')) ri
           JOIN OrderItem oi ON oi.orderItemId = ri.orderItemId JOIN Orders o ON o.orderId = oi.orderId JOIN Edition e ON e.editionId = oi.editionId
          WHERE ${win}
       ) x GROUP BY \`group\` ORDER BY revenue DESC`,
      [start, end, start, end],
    );
    return { groupBy, from: start, to: end, rows };
  }
  const fmt = groupBy === 'month' ? '%Y-%m' : '%Y-%m-%d';
  const feeBp = await getInt('PAYMENT_FEE_BP');
  const packaging = await getInt('PACKAGING_COST_PER_ORDER');
  const rows = await query(
    `SELECT DATE_FORMAT(${vn('o.completedAt')}, '${fmt}') AS \`group\`, COUNT(*) AS orders,
            SUM(o.subtotal - o.discountAmount - ${RETURN_GOODS}) AS revenue,
            SUM(items.profit - ${RETURN_GOODS}) AS grossProfit,
            SUM(${RETURN_SHIP}) AS returnShipCost,
            SUM(GREATEST(0, COALESCE(ship.cost, 0) - o.shippingFee)) AS shipSubsidy,
            SUM(IF(o.paymentMethod = 'SEPAY', ROUND(o.totalAmount * ? / 10000), 0)) AS paymentFee,
            COUNT(*) * ? AS packagingCost
       FROM Orders o
       JOIN (SELECT orderId, SUM(lineTotal - discountAllocated - COALESCE(costPrice, 0) * quantity) AS profit FROM OrderItem WHERE orderId IN (SELECT orderId FROM Orders WHERE orderStatus = 'COMPLETED' AND completedAt >= ? AND completedAt < ?) GROUP BY orderId) items ON items.orderId = o.orderId
       LEFT JOIN (SELECT orderId, SUM(shippingFee) AS cost FROM Shipment WHERE direction = 'FORWARD' AND orderId IN (SELECT orderId FROM Orders WHERE orderStatus = 'COMPLETED' AND completedAt >= ? AND completedAt < ?) GROUP BY orderId) ship ON ship.orderId = o.orderId
      WHERE o.orderStatus = 'COMPLETED' AND o.completedAt >= ? AND o.completedAt < ? GROUP BY \`group\` ORDER BY \`group\``,
    [feeBp, packaging, start, end, start, end, start, end],
  );
  const losses = await query(
    `SELECT DATE_FORMAT(${vn('o.completedAt')}, '${fmt}') AS \`group\`, COUNT(*) AS returnedOrders,
            SUM(GREATEST(0, COALESCE(s.shippingFee, o.shippingFee) + COALESCE(s.returnFee, 0)
                - IF(o.paymentMethod = 'COD', 0, GREATEST(0, o.totalAmount - COALESCE(rf.amount, 0))))) AS returnLoss
       FROM Orders o
       JOIN Shipment s ON s.orderId = o.orderId AND s.direction = 'FORWARD' AND s.status = 'RETURNED'
       LEFT JOIN (SELECT orderId, SUM(amount) AS amount FROM Refund WHERE source = 'RETURNED_TO_WAREHOUSE' AND orderId IN (SELECT orderId FROM Orders WHERE orderStatus = 'RETURNED_TO_WAREHOUSE' AND completedAt >= ? AND completedAt < ?) GROUP BY orderId) rf ON rf.orderId = o.orderId
      WHERE o.orderStatus = 'RETURNED_TO_WAREHOUSE' AND o.completedAt >= ? AND o.completedAt < ? GROUP BY \`group\``,
    [start, end, start, end],
  );
  const byGroup = new Map(rows.map((r) => [r.group, r]));
  for (const l of losses) {
    const row = byGroup.get(l.group) ?? {
      group: l.group,
      orders: 0,
      revenue: 0,
      grossProfit: 0,
      shipSubsidy: 0,
      returnShipCost: 0,
      paymentFee: 0,
      packagingCost: 0,
    };
    byGroup.set(l.group, Object.assign(row, l));
  }
  return {
    groupBy,
    from: start,
    to: end,
    rows: [...byGroup.values()]
      .sort((a, b) => (a.group < b.group ? -1 : 1))
      .map((r) => {
        const returnLoss = Number(r.returnLoss ?? 0);
        return {
          ...r,
          returnedOrders: Number(r.returnedOrders ?? 0),
          returnLoss,
          netProfit:
            Number(r.grossProfit) - Number(r.shipSubsidy) - Number(r.paymentFee) - Number(r.packagingCost) - Number(r.returnShipCost ?? 0) - returnLoss,
        };
      }),
  };
}

export async function bestSellers({ limit, ...r }) {
  const [start, end] = range(r);
  return query(
    `SELECT e.editionId, e.isbn, w.title, x.sold AS units, x.revenue
       FROM ${soldSql('?', '?')} x JOIN Edition e ON e.editionId = x.editionId JOIN Work w ON w.workId = e.workId
      WHERE x.sold > 0 ORDER BY units DESC, e.editionId LIMIT ?`,
    [start, end, start, end, start, end, start, end, limit],
  );
}

export async function overview(r) {
  const [start, end] = range(r);
  const [c] = await query(
    `SELECT COUNT(*) AS total, SUM(orderStatus IN ('CANCELLED','EXPIRED')) AS cancelled, SUM(orderStatus IN ('RETURNED','RETURNED_TO_WAREHOUSE')) AS returned,
            SUM(orderStatus = 'COMPLETED') AS completed, AVG(CASE WHEN orderStatus = 'COMPLETED' THEN totalAmount END) AS avgOrderValue
       FROM Orders WHERE createdAt >= ? AND createdAt < ?`,
    [start, end],
  );
  const [s] = await query(
    `SELECT COALESCE(SUM(i.qtyOnHand), 0) AS unitsOnHand, COALESCE(SUM(i.qtyOnHand * e.costPrice), 0) AS stockValue,
            COALESCE(SUM(e.businessStatus = 'ON_SALE' AND i.qtyAvailable = 0), 0) AS outOfStock, COALESCE(SUM(i.qtyAvailable < i.minStockLevel), 0) AS belowMin
       FROM Inventory i JOIN Edition e ON e.editionId = i.editionId`,
  );
  const total = Number(c.total),
    pct = (n) => (total ? Math.round((Number(n ?? 0) / total) * 10000) / 100 : 0);
  return {
    from: start,
    to: end,
    orders: total,
    completed: Number(c.completed ?? 0),
    cancelRate: pct(c.cancelled),
    returnRate: pct(c.returned),
    avgOrderValue: Math.round(Number(c.avgOrderValue ?? 0)),
    inventory: {
      unitsOnHand: Number(s.unitsOnHand),
      stockValue: Math.round(Number(s.stockValue)),
      outOfStock: Number(s.outOfStock),
      belowMin: Number(s.belowMin),
    },
  };
}

const DEAD_DAYS = 180;
const SLOW_DAYS = 90;
const SLOW_COVER_DAYS = 365;

export async function stockAging({ limit = 50, tier, minValue = 0 }) {
  const rows = await query(
    `SELECT e.editionId, e.isbn, w.title, i.qtyOnHand, e.costPrice, ROUND(i.qtyOnHand * e.costPrice) AS stockValue,
            s.name AS supplierName, lastSale.at AS lastSoldAt, ${soldSubquery('i.editionId', 90)} AS sold90,
            COALESCE(DATEDIFF(NOW(), lastSale.at), DATEDIFF(NOW(), firstIn.at), DATEDIFF(NOW(), e.createdAt)) AS idleDays
       FROM Inventory i
       JOIN Edition e ON e.editionId = i.editionId
       JOIN Work w ON w.workId = e.workId
       LEFT JOIN Supplier s ON s.supplierId = i.defaultSupplierId
       LEFT JOIN (SELECT editionId, MAX(createdAt) AS at FROM StockMovement WHERE movementType = 'SALE' GROUP BY editionId) lastSale ON lastSale.editionId = i.editionId
       LEFT JOIN (SELECT editionId, MIN(createdAt) AS at FROM StockMovement WHERE movementType = 'IMPORT' GROUP BY editionId) firstIn ON firstIn.editionId = i.editionId
      WHERE i.qtyOnHand > 0
      ORDER BY idleDays DESC, stockValue DESC`,
  );
  const all = rows.map((r) => {
    const sold90 = Number(r.sold90);
    const coverDays = sold90 > 0 ? Math.round(r.qtyOnHand / (sold90 / 90)) : null;
    const t = r.idleDays >= DEAD_DAYS ? 'DEAD' : r.idleDays >= SLOW_DAYS || (coverDays != null && coverDays > SLOW_COVER_DAYS) ? 'SLOW' : 'OK';
    return { ...r, sold90, coverDays, tier: t };
  });
  const sum = (list) => ({ editions: list.length, qty: list.reduce((a, x) => a + x.qtyOnHand, 0), value: list.reduce((a, x) => a + Number(x.stockValue), 0) });
  const buckets = [
    ['0-30', 0, 30],
    ['31-90', 31, 90],
    ['91-180', 91, 180],
    ['181+', 181, Infinity],
  ].map(([label, lo, hi]) => ({ label, ...sum(all.filter((x) => x.idleDays >= lo && x.idleDays <= hi)) }));
  const tiers = Object.fromEntries(['DEAD', 'SLOW', 'OK'].map((t) => [t, sum(all.filter((x) => x.tier === t))]));
  const items = all.filter((x) => (!tier || x.tier === tier) && Number(x.stockValue) >= minValue).slice(0, limit);
  return { rules: { deadDays: DEAD_DAYS, slowDays: SLOW_DAYS, slowCoverDays: SLOW_COVER_DAYS }, buckets, tiers, items };
}

export async function returnsReport({ limit = 20, ...r }) {
  const [start, end] = range(r);
  const [{ completedOrders }] = await query(
    `SELECT COUNT(*) AS completedOrders FROM Orders WHERE orderStatus = 'COMPLETED' AND completedAt >= ? AND completedAt < ?`,
    [start, end],
  );
  const byReason = await query(
    `SELECT reason, resolution, COUNT(*) AS requests, SUM(status = 'COMPLETED') AS completed, SUM(status = 'REJECTED') AS rejected
       FROM ReturnRequest WHERE createdAt >= ? AND createdAt < ? GROUP BY reason, resolution ORDER BY requests DESC`,
    [start, end],
  );
  const editions = await query(
    `SELECT e.editionId, e.isbn, w.title, ret.returnedQty, COALESCE(sold.soldQty, 0) AS soldQty,
            ROUND(ret.returnedQty / NULLIF(sold.soldQty, 0) * 100, 1) AS returnRatePercent
       FROM (SELECT oi.editionId, SUM(ri.quantity) AS returnedQty
               FROM ReturnRequest rr JOIN ReturnItem ri ON ri.returnId = rr.returnId JOIN OrderItem oi ON oi.orderItemId = ri.orderItemId
              WHERE rr.createdAt >= ? AND rr.createdAt < ? AND rr.status <> 'REJECTED' GROUP BY oi.editionId) ret
       JOIN Edition e ON e.editionId = ret.editionId JOIN Work w ON w.workId = e.workId
       LEFT JOIN (SELECT oi.editionId, SUM(oi.quantity) AS soldQty
                    FROM Orders o JOIN OrderItem oi ON oi.orderId = o.orderId
                   WHERE o.orderStatus = 'COMPLETED' AND o.completedAt >= ? AND o.completedAt < ? GROUP BY oi.editionId) sold ON sold.editionId = ret.editionId
      ORDER BY ret.returnedQty DESC LIMIT ?`,
    [start, end, start, end, limit],
  );
  const num = (v) => Number(v ?? 0);
  const requests = byReason.reduce((s, x) => s + num(x.requests), 0);
  return {
    from: start,
    to: end,
    completedOrders: num(completedOrders),
    requests,
    requestRatePercent: completedOrders ? Math.round((requests / completedOrders) * 1000) / 10 : 0,
    byReason: byReason.map((x) => ({ ...x, requests: num(x.requests), completed: num(x.completed), rejected: num(x.rejected) })),
    editions: editions.map((x) => ({
      ...x,
      returnedQty: num(x.returnedQty),
      soldQty: num(x.soldQty),
      returnRatePercent: x.returnRatePercent == null ? null : Number(x.returnRatePercent),
    })),
  };
}
