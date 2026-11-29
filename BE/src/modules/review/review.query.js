import { query } from '../../db.js';
import { notFound } from '../../utils/errors.js';
import { escapeLike, nameLike } from '../../utils/text.js';
import { limitOffset, paged, PAGE_SIZE } from '../../utils/pagination.js';
import { maskName } from './review.filter.js';

export async function listMine(customerId) {
  const items = await query(
    `SELECT r.reviewId, r.editionId, r.rating, r.comment, r.status, r.createdAt, w.workId, w.title
       FROM Review r JOIN Edition e ON e.editionId = r.editionId JOIN Work w ON w.workId = e.workId
      WHERE r.customerId = ? ORDER BY r.createdAt DESC`,
    [customerId],
  );
  return { items, total: items.length };
}

export async function listWorkReviews(workId, { rating, page }) {
  const [work] = await query('SELECT workId FROM Work WHERE workId = ?', [workId]);
  if (!work) throw notFound('Không tìm thấy sách');
  const from = `FROM Review r JOIN Edition e ON e.editionId = r.editionId JOIN Customer c ON c.customerId = r.customerId WHERE e.workId = ? AND r.status = 'VISIBLE'`;
  const params = rating ? [workId, rating] : [workId];
  const [dist, rows] = await Promise.all([
    query(`SELECT r.rating, COUNT(*) AS n ${from} GROUP BY r.rating`, [workId]),
    query(
      `SELECT r.reviewId, r.rating, r.comment, r.createdAt, e.format, c.fullName ${from} ${rating ? 'AND r.rating = ?' : ''}
      ORDER BY r.createdAt DESC, r.reviewId LIMIT ? OFFSET ?`,
      [...params, ...limitOffset(page, PAGE_SIZE.SMALL)],
    ),
  ]);
  const counts = Object.fromEntries([1, 2, 3, 4, 5].map((s) => [s, dist.find((d) => d.rating === s)?.n ?? 0]));
  const count = Object.values(counts).reduce((a, b) => a + b, 0);
  const average = count ? Math.round((Object.entries(counts).reduce((a, [s, n]) => a + s * n, 0) / count) * 10) / 10 : null;

  const items = rows.map(({ fullName, ...r }) => ({ ...r, reviewer: maskName(fullName) }));
  return { average, count, counts, ...paged(items, rating ? counts[rating] : count, page, PAGE_SIZE.SMALL) };
}

export async function listAllReviews({ status, q, page }) {
  const where = [],
    params = [];
  if (status) {
    where.push('r.status = ?');
    params.push(status);
  }
  if (q) {
    const n = nameLike(['w.title', 'r.comment'], q);
    where.push(`(${n.sql} OR e.isbn LIKE ?)`);
    params.push(...n.params, `%${escapeLike(q)}%`);
  }
  const from = `FROM Review r JOIN Edition e ON e.editionId = r.editionId JOIN Work w ON w.workId = e.workId JOIN Customer c ON c.customerId = r.customerId
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
  const [[{ total }], items] = await Promise.all([
    query(`SELECT COUNT(*) AS total ${from}`, params),
    query(
      `SELECT r.reviewId, r.rating, r.comment, r.status, r.hiddenBy, r.createdAt, e.isbn, w.title, c.fullName AS customerName,
            (SELECT COUNT(*) FROM ReviewReport rp WHERE rp.reviewId = r.reviewId) AS reportCount
       ${from} ORDER BY reportCount DESC, r.createdAt DESC, r.reviewId LIMIT ? OFFSET ?`,
      [...params, ...limitOffset(page, PAGE_SIZE.SMALL)],
    ),
  ]);
  return paged(items, total, page, PAGE_SIZE.SMALL);
}
