import { query } from '../../db.js';
import { notFound } from '../../utils/errors.js';
import { escapeLike, foldD, removeAccents } from '../../utils/text.js';
import { limitOffset, paged, PAGE_SIZE } from '../../utils/pagination.js';
import { BUSINESS_STATUS } from '../../constants.js';

const ON_SALE = `e.businessStatus = '${BUSINESS_STATUS.ON_SALE}'`;

const nameFilter = (col, q) => {
  if (!q) return { sql: '', params: [] };
  return { sql: `AND (${col} LIKE ? OR ${foldD(col)} LIKE ?)`, params: [`%${escapeLike(q)}%`, `%${escapeLike(removeAccents(q).toLowerCase())}%`] };
};

const withCount = (r) => ({ ...r, bookCount: Number(r.bookCount) });

async function list({ select, from, group, nameCol, q, page }) {
  const f = nameFilter(nameCol, q);
  const base = `FROM ${from} WHERE ${ON_SALE} ${f.sql}`;
  const [[{ total }], rows] = await Promise.all([
    query(`SELECT COUNT(DISTINCT ${group}) AS total ${base}`, f.params),
    query(`SELECT ${select} ${base} GROUP BY ${group} ORDER BY ${nameCol} LIMIT ? OFFSET ?`, [...f.params, ...limitOffset(page, PAGE_SIZE.DEFAULT)]),
  ]);
  return paged(rows.map(withCount), total, page);
}

export const listPublishers = ({ q, page }) =>
  list({
    select: 'p.publisherId, p.name, COUNT(DISTINCT e.workId) AS bookCount',
    from: 'Publisher p JOIN Edition e ON e.publisherId = p.publisherId',
    group: 'p.publisherId, p.name',
    nameCol: 'p.name',
    q,
    page,
  });

export async function getPublisher(publisherId) {
  const [p] = await query(
    `SELECT p.publisherId, p.name, COUNT(DISTINCT e.workId) AS bookCount FROM Publisher p LEFT JOIN Edition e ON e.publisherId = p.publisherId AND ${ON_SALE}
      WHERE p.publisherId = ? GROUP BY p.publisherId, p.name`,
    [publisherId],
  );
  if (!p) throw notFound('Không tìm thấy nhà xuất bản', 'PUBLISHER_NOT_FOUND');
  return withCount(p);
}

export const listSeries = ({ q, page }) =>
  list({
    select: 's.seriesId, s.name, COUNT(DISTINCT w.workId) AS bookCount',
    from: 'Series s JOIN Work w ON w.seriesId = s.seriesId JOIN Edition e ON e.workId = w.workId',
    group: 's.seriesId, s.name',
    nameCol: 's.name',
    q,
    page,
  });

export async function getSeries(seriesId) {
  const [s] = await query('SELECT seriesId, name FROM Series WHERE seriesId = ?', [seriesId]);
  if (!s) throw notFound('Không tìm thấy bộ sách', 'SERIES_NOT_FOUND');
  const volumes = await query(
    `SELECT w.workId, w.slug, w.title, w.volumeNo FROM Work w
      WHERE w.seriesId = ? AND EXISTS (SELECT 1 FROM Edition e WHERE e.workId = w.workId AND ${ON_SALE})
      ORDER BY w.volumeNo IS NULL, w.volumeNo, w.title`,
    [seriesId],
  );
  return { ...s, bookCount: volumes.length, volumes };
}

export async function listTags({ q, limit }) {
  const f = nameFilter('wt.tag', q);
  const rows = await query(
    `SELECT wt.tag, COUNT(DISTINCT wt.workId) AS bookCount FROM WorkTag wt JOIN Edition e ON e.workId = wt.workId
      WHERE ${ON_SALE} ${f.sql} GROUP BY wt.tag ORDER BY bookCount DESC, wt.tag LIMIT ?`,
    [...f.params, limit],
  );
  return rows.map(withCount);
}
