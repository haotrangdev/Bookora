import { query } from '../../db.js';
import { escapeLike } from '../../utils/text.js';
import { notFound } from '../../utils/errors.js';
import { limitOffset, paged } from '../../utils/pagination.js';

const phaseSql = `CASE WHEN d.status = 'INACTIVE' THEN 'PAUSED'
                       WHEN d.status = 'EXPIRED' OR d.endAt <= NOW() THEN 'ENDED'
                       WHEN d.totalUsageLimit IS NOT NULL AND d.usedCount >= d.totalUsageLimit THEN 'USED_UP'
                       WHEN d.startAt > NOW() THEN 'SCHEDULED' ELSE 'RUNNING' END`;

export async function listCodes({ q, phase, page }) {
  const where = [],
    params = [];
  if (q) {
    where.push('d.code LIKE ?');
    params.push(`%${escapeLike(q.toUpperCase())}%`);
  }
  if (phase) {
    where.push(`${phaseSql} = ?`);
    params.push(phase);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM DiscountCode d ${w}`, params);
  const items = await query(`SELECT d.*, ${phaseSql} AS phase FROM DiscountCode d ${w} ORDER BY d.startAt DESC, d.code LIMIT ? OFFSET ?`, [
    ...params,
    ...limitOffset(page),
  ]);
  return paged(items, total, page);
}

export async function getCode(discountCodeId) {
  const [d] = await query(`SELECT d.*, ${phaseSql} AS phase FROM DiscountCode d WHERE d.discountCodeId = ?`, [discountCodeId]);
  if (!d) throw notFound('Không tìm thấy mã giảm giá');
  const categories = await query(
    `SELECT c.categoryId, c.name FROM DiscountCodeCategory dc JOIN Category c ON c.categoryId = dc.categoryId WHERE dc.discountCodeId = ? ORDER BY c.name`,
    [discountCodeId],
  );
  const [{ activeUses }] = await query('SELECT COUNT(*) AS activeUses FROM DiscountCodeUsage WHERE discountCodeId = ? AND returnedAt IS NULL', [
    discountCodeId,
  ]);
  return { ...d, categories, activeUses };
}
