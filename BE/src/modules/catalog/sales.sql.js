export const soldSql = (start, end) => `(
  SELECT editionId, GREATEST(SUM(qty), 0) AS sold, SUM(rev) AS revenue FROM (
    SELECT oi.editionId, oi.quantity AS qty, oi.lineTotal - oi.discountAllocated AS rev FROM OrderItem oi JOIN Orders o ON o.orderId = oi.orderId
     WHERE oi.giftRuleId IS NULL AND o.orderStatus = 'COMPLETED' AND o.completedAt >= ${start} AND o.completedAt < ${end}
    UNION ALL
    SELECT pi.editionId, pi.quantity, pi.lineTotal FROM PosSaleItem pi JOIN PosSale s ON s.saleId = pi.saleId
     WHERE s.status = 'COMPLETED' AND s.createdAt >= ${start} AND s.createdAt < ${end}
    UNION ALL
    SELECT pri.editionId, -pri.quantity, 0 FROM PosSaleReturnItem pri JOIN PosSaleReturn pr ON pr.returnId = pri.returnId JOIN PosSale s ON s.saleId = pr.saleId
     WHERE s.status = 'COMPLETED' AND pr.createdAt >= ${start} AND pr.createdAt < ${end}
    UNION ALL
    SELECT oi.editionId, -ri.quantity, 0 FROM ReturnItem ri JOIN ReturnRequest rr ON rr.returnId = ri.returnId JOIN OrderItem oi ON oi.orderItemId = ri.orderItemId
     WHERE oi.giftRuleId IS NULL AND rr.status = 'COMPLETED' AND COALESCE(rr.inspectedAt, rr.createdAt) >= ${start} AND COALESCE(rr.inspectedAt, rr.createdAt) < ${end}
  ) t GROUP BY editionId
)`;

const CACHED_WINDOWS = [90, 365];

export const soldLive = (days) => soldSql(`NOW() - INTERVAL ${Number(days)} DAY`, `NOW() + INTERVAL 1 DAY`);

export const soldByEdition = (days) =>
  CACHED_WINDOWS.includes(Number(days)) ? `(SELECT editionId, sold${Number(days)} AS sold FROM EditionSold WHERE sold${Number(days)} > 0)` : soldLive(days);
