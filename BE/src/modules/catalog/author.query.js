import { query } from '../../db.js';
import { notFound } from '../../utils/errors.js';
import { escapeLike, foldD, removeAccents } from '../../utils/text.js';
import { limitOffset, paged, PAGE_SIZE } from '../../utils/pagination.js';
import { BUSINESS_STATUS } from '../../constants.js';

const ON_SALE = `e.businessStatus = '${BUSINESS_STATUS.ON_SALE}'`;

const COUNTS = `
  (SELECT COUNT(DISTINCT wa.workId) FROM WorkAuthor wa JOIN Edition e ON e.workId = wa.workId WHERE wa.authorId = a.authorId AND ${ON_SALE}) AS authoredCount,
  (SELECT COUNT(DISTINCT e.workId) FROM EditionTranslator et JOIN Edition e ON e.editionId = et.editionId WHERE et.authorId = a.authorId AND ${ON_SALE}) AS translatedCount`;

const numbers = (r) => ({ ...r, authoredCount: Number(r.authoredCount), translatedCount: Number(r.translatedCount) });

export async function searchAuthors({ q, role, page }) {
  const where = ['(t.authoredCount > 0 OR t.translatedCount > 0)'];
  const params = [];
  if (role === 'author') where.push('t.authoredCount > 0');
  if (role === 'translator') where.push('t.translatedCount > 0');
  const plain = removeAccents(q ?? '').toLowerCase();
  if (q) {
    where.push(`(t.name LIKE ? OR ${foldD('t.name')} LIKE ?)`);
    params.push(`%${escapeLike(q)}%`, `%${escapeLike(plain)}%`);
  }
  const from = `FROM (SELECT a.authorId, a.name, ${COUNTS} FROM Author a) t WHERE ${where.join(' AND ')}`;
  const [[{ total }], rows] = await Promise.all([
    query(`SELECT COUNT(*) AS total ${from}`, params),
    query(`SELECT t.* ${from} ORDER BY (${foldD('LOWER(t.name)')} LIKE ?) DESC, t.name LIMIT ? OFFSET ?`, [
      ...params,
      `${escapeLike(plain)}%`,
      ...limitOffset(page, PAGE_SIZE.DEFAULT),
    ]),
  ]);
  return paged(rows.map(numbers), total, page);
}

export async function getAuthor(authorId) {
  const [a] = await query(`SELECT a.authorId, a.name, a.biography, ${COUNTS} FROM Author a WHERE a.authorId = ?`, [authorId]);
  if (!a) throw notFound('Không tìm thấy tác giả');
  return numbers(a);
}
