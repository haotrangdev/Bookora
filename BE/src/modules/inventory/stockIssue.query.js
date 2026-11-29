import { query } from '../../db.js';
import { dayFilter } from '../../utils/date.js';
import { notFound } from '../../utils/errors.js';
import { escapeLike, normalizeIsbn, normalizeSku } from '../../utils/text.js';
import { limitOffset, paged, sortBy, PAGE_SIZE } from '../../utils/pagination.js';

const num = (r) => ({ ...r, totalCost: Number(r.totalCost) });
const SORT = {
  createdAt: 'i.createdAt',
  issueCode: 'i.issueCode',
  totalCost: 'i.totalCost',
  totalQuantity: 'i.totalQuantity',
  status: 'i.status',
  issueType: 'i.issueType',
};

function filters({ q, status, issueType, reasonCode, editionId, isbn, sku, createdBy, from, to }) {
  const where = [],
    params = [];
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push(
      `(i.issueCode LIKE ? OR i.note LIKE ? OR i.recipient LIKE ? OR EXISTS (SELECT 1 FROM StockIssueDetail d JOIN Edition e ON e.editionId = d.editionId JOIN Work w ON w.workId = e.workId WHERE d.issueId = i.issueId AND (e.isbn LIKE ? OR e.sku LIKE ? OR w.title LIKE ?)))`,
    );
    params.push(like, like, like, like, like, like);
  }
  for (const [col, v] of [
    ['i.status', status],
    ['i.issueType', issueType],
    ['i.reasonCode', reasonCode],
    ['i.createdBy', createdBy],
  ])
    if (v) (where.push(`${col} = ?`), params.push(v));
  if (editionId) (where.push('EXISTS (SELECT 1 FROM StockIssueDetail d WHERE d.issueId = i.issueId AND d.editionId = ?)'), params.push(editionId));
  if (isbn)
    (where.push('EXISTS (SELECT 1 FROM StockIssueDetail d JOIN Edition e ON e.editionId = d.editionId WHERE d.issueId = i.issueId AND e.isbn = ?)'),
      params.push(normalizeIsbn(isbn)));
  if (sku)
    (where.push('EXISTS (SELECT 1 FROM StockIssueDetail d JOIN Edition e ON e.editionId = d.editionId WHERE d.issueId = i.issueId AND e.sku = ?)'),
      params.push(normalizeSku(sku)));
  const d = dayFilter('i.createdAt', { from, to });
  where.push(...d.sql);
  params.push(...d.params);
  return { w: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

export async function listIssues({ page, pageSize = PAGE_SIZE.DEFAULT, sort, ...f }) {
  const { w, params } = filters(f);
  const tbl = 'FROM StockIssue i JOIN Staff s ON s.staffId = i.createdBy';
  const [{ total }] = await query(`SELECT COUNT(*) AS total ${tbl} ${w}`, params);
  const items = await query(
    `SELECT i.issueId, i.issueCode, i.issueType, i.reasonCode, i.note, i.recipient, i.status, i.totalQuantity, i.totalCost, i.createdAt, i.confirmedAt, s.fullName AS createdByName
       ${tbl} ${w} ORDER BY ${sortBy(SORT, sort, 'i.createdAt DESC')} LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(page, pageSize)],
  );
  return paged(items.map(num), total, page, pageSize);
}

export async function getIssue(issueId) {
  const [r] = await query('SELECT * FROM StockIssue WHERE issueId = ?', [issueId]);
  if (!r) throw notFound('Không tìm thấy phiếu xuất kho');
  const details = await query(
    `SELECT d.detailId, d.editionId, e.sku, e.isbn, w.title, d.quantity, d.unitCost, d.lineTotal, l.code AS locationCode
       FROM StockIssueDetail d JOIN Edition e ON e.editionId = d.editionId JOIN Work w ON w.workId = e.workId LEFT JOIN Location l ON l.locationId = d.locationId WHERE d.issueId = ? ORDER BY w.title`,
    [issueId],
  );
  return { ...num(r), details };
}

export async function issueReport({ from, to, issueType }) {
  const d = dayFilter('i.confirmedAt', { from, to });
  const where = [`i.status = 'CONFIRMED'`, ...d.sql, ...(issueType ? ['i.issueType = ?'] : [])];
  const rows = await query(
    `SELECT i.issueType, i.reasonCode, COUNT(*) AS issues, SUM(i.totalQuantity) AS quantity, SUM(i.totalCost) AS cost
       FROM StockIssue i WHERE ${where.join(' AND ')} GROUP BY i.issueType, i.reasonCode ORDER BY cost DESC`,
    [...d.params, ...(issueType ? [issueType] : [])],
  );
  const items = rows.map((r) => ({ ...r, issues: Number(r.issues), quantity: Number(r.quantity), cost: Number(r.cost) }));
  return { items, totalQuantity: items.reduce((s, r) => s + r.quantity, 0), totalCost: items.reduce((s, r) => s + r.cost, 0) };
}
