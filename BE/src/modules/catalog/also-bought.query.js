import { query } from '../../db.js';
import { COVER_SQL, PRICE_SQL } from '../../utils/sql.js';

export const alsoBought = (workId, limit) =>
  query(
    `SELECT w.workId, w.title, MIN(${PRICE_SQL}) AS price, ANY_VALUE(${COVER_SQL}) AS coverImageUrl,
            COUNT(DISTINCT oi.orderId) AS orders
       FROM OrderItem base
       JOIN Edition be ON be.editionId = base.editionId AND be.workId = ?
       JOIN Orders o ON o.orderId = base.orderId AND o.orderStatus = 'COMPLETED'
       JOIN OrderItem oi ON oi.orderId = o.orderId AND oi.editionId <> base.editionId
       JOIN Edition e ON e.editionId = oi.editionId AND e.workId <> be.workId AND e.businessStatus = 'ON_SALE'
       JOIN Work w ON w.workId = e.workId
      GROUP BY w.workId, w.title ORDER BY orders DESC, MAX(w.createdAt) DESC LIMIT ?`,
    [workId, limit],
  );
