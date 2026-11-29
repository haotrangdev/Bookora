import { soldByEdition } from './sales.sql.js';
import { query } from '../../db.js';
import { COVER_SQL, PRICE_SQL } from '../../utils/sql.js';
import { memo } from '../../lib/memo.js';
import { MINUTE_MS } from '../../utils/date.js';

const SEEN = `SELECT e.workId, 3 AS w FROM OrderItem oi JOIN Orders o ON o.orderId = oi.orderId AND o.customerId = ? AND o.orderStatus = 'COMPLETED' JOIN Edition e ON e.editionId = oi.editionId
  UNION ALL SELECT e.workId, 3 FROM PosSaleItem pi JOIN PosSale s ON s.saleId = pi.saleId AND s.customerId = ? AND s.status = 'COMPLETED' JOIN Edition e ON e.editionId = pi.editionId`;

const popularTop = (size) =>
  memo(`popular:${size}`, 5 * MINUTE_MS, () =>
    query(
      `SELECT w.workId, w.title, MIN(${PRICE_SQL}) AS price, ANY_VALUE(${COVER_SQL}) AS coverImageUrl,
              COALESCE(SUM(s.sold), 0) AS sold
         FROM Work w JOIN Edition e ON e.workId = w.workId AND e.businessStatus = 'ON_SALE'
         LEFT JOIN ${soldByEdition(90)} s ON s.editionId = e.editionId
        GROUP BY w.workId, w.title ORDER BY sold DESC, MAX(w.createdAt) DESC LIMIT ?`,
      [size],
    ),
  );

async function popular(exclude, limit) {
  const skip = new Set(exclude);
  const top = await popularTop(Math.ceil((limit + skip.size) / 50) * 50);
  return top.filter((r) => !skip.has(r.workId)).slice(0, limit);
}

export const recommend = (customerId, limit) =>
  customerId
    ? memo(`recommend:${customerId}:${limit}`, 2 * MINUTE_MS, () => loadRecommend(customerId, limit), { wide: true })
    : loadRecommend(customerId, limit);

async function loadRecommend(customerId, limit) {
  let items = [];
  let seenIds = [];
  if (customerId) {
    const p = [customerId, customerId];
    seenIds = (await query(`SELECT DISTINCT workId FROM (${SEEN}) x`, p)).map((r) => r.workId);
    items = await query(
      `WITH seen AS (${SEEN}),
       cat AS (SELECT wc.categoryId, SUM(s.w) AS w FROM seen s JOIN WorkCategory wc ON wc.workId = s.workId GROUP BY wc.categoryId),
       au AS (SELECT wa.authorId, SUM(s.w) AS w FROM seen s JOIN (SELECT DISTINCT workId, authorId FROM WorkAuthor) wa ON wa.workId = s.workId GROUP BY wa.authorId),
       scored AS (
         SELECT workId, SUM(w) AS score FROM (
           SELECT wc.workId, cat.w FROM WorkCategory wc JOIN cat ON cat.categoryId = wc.categoryId
           UNION ALL
           SELECT wa.workId, 2 * au.w FROM au JOIN WorkAuthor wa ON wa.authorId = au.authorId GROUP BY wa.workId, au.authorId, au.w
         ) t WHERE workId NOT IN (SELECT workId FROM seen) GROUP BY workId),
       top AS (
         SELECT sc.workId, sc.score, w.createdAt FROM scored sc JOIN Work w ON w.workId = sc.workId
          WHERE EXISTS (SELECT 1 FROM Edition e WHERE e.workId = sc.workId AND e.businessStatus = 'ON_SALE')
          ORDER BY sc.score DESC, w.createdAt DESC, sc.workId LIMIT ?)
       SELECT w.workId, w.title, MIN(${PRICE_SQL}) AS price, ANY_VALUE(${COVER_SQL}) AS coverImageUrl
         FROM top JOIN Work w ON w.workId = top.workId JOIN Edition e ON e.workId = w.workId AND e.businessStatus = 'ON_SALE'
        GROUP BY w.workId, w.title, top.score, top.createdAt ORDER BY top.score DESC, top.createdAt DESC, w.workId`,
      [...p, limit],
    );
  }
  const personalized = items.length > 0;
  if (items.length < limit) {
    const taken = [...seenIds, ...items.map((i) => i.workId)];
    items = [...items, ...(await popular(taken, limit - items.length)).map(({ sold, ...i }) => i)];
  }
  return { personalized, items };
}
