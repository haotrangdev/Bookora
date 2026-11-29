export const soldSubquery = (editionCol, days) =>
  `(SELECT GREATEST(COALESCE(-SUM(sm.quantity), 0), 0) FROM StockMovement sm
     WHERE sm.editionId = ${editionCol} AND sm.movementType IN ('SALE','RETURN','RETURN_TO_WAREHOUSE') AND sm.createdAt >= NOW() - INTERVAL ${days} DAY)`;
