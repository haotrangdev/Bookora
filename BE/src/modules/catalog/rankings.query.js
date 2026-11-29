import { query } from '../../db.js';
import { soldByEdition } from './sales.sql.js';
import { COVER_SQL, PRICE_SQL } from '../../utils/sql.js';
import { memo } from '../../lib/memo.js';
import { MINUTE_MS } from '../../utils/date.js';

const DAYS = { week: 7, month: 30, year: 365 };

async function loadRankings({ categoryId, period, limit }) {
  const cat = categoryId
    ? 'AND EXISTS (SELECT 1 FROM WorkCategory wc WHERE wc.workId = e.workId AND wc.categoryId IN (SELECT categoryId FROM Category WHERE categoryId = ? OR parentId = ?))'
    : '';
  const days = DAYS[period];
  const rows = await query(
    `SELECT w.workId, w.title, SUM(x.sold) AS sold, MIN(${PRICE_SQL}) AS price, ANY_VALUE(${COVER_SQL}) AS coverImageUrl
       FROM ${soldByEdition(days)} x
       JOIN Edition e ON e.editionId = x.editionId AND e.businessStatus = 'ON_SALE' ${cat}
       JOIN Work w ON w.workId = e.workId
      GROUP BY w.workId, w.title HAVING sold > 0 ORDER BY sold DESC, w.title, w.workId LIMIT ?`,
    [...(categoryId ? [categoryId, categoryId] : []), limit],
  );
  const authors = rows.length
    ? await query('SELECT wa.workId, a.name FROM WorkAuthor wa JOIN Author a ON a.authorId = wa.authorId WHERE wa.workId IN (?)', [rows.map((r) => r.workId)])
    : [];
  return {
    period,
    categoryId: categoryId ?? null,
    items: rows.map((r, i) => ({
      rank: i + 1,
      ...r,
      sold: Number(r.sold),
      authors: [...new Set(authors.filter((a) => a.workId === r.workId).map((a) => a.name))],
    })),
  };
}

export const rankings = (a) => memo(`rankings:${a.categoryId ?? ''}:${a.period}:${a.limit}`, 5 * MINUTE_MS, () => loadRankings(a), { wide: true });
