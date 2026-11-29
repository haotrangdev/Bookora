import { query } from '../../db.js';
import { dayFilter } from '../../utils/date.js';
import { escapeLike, isbnQuery, nameLike, normalizeIsbn } from '../../utils/text.js';
import { notFound } from '../../utils/errors.js';
import { limitOffset, paged, sortBy, PAGE_SIZE } from '../../utils/pagination.js';

const SORT = { receivedAt: 'l.receivedAt', qtyRemaining: 'l.qtyRemaining', lotCode: 'l.lotCode', title: 'w.title' };
const COLS = `l.lotId, l.lotCode, l.editionId, e.sku, e.isbn, w.title, l.supplierId, s.name AS supplierName, l.voucherId, v.voucherCode,
  l.receivedQty, l.qtyRemaining, l.unitCost, l.receivedAt`;
const FROM = `FROM StockLot l JOIN Edition e ON e.editionId = l.editionId JOIN Work w ON w.workId = e.workId
  JOIN Supplier s ON s.supplierId = l.supplierId JOIN ImportVoucher v ON v.voucherId = l.voucherId`;

export async function listLots({ q, isbn, editionId, supplierId, voucherId, lotCode, status, from, to, page, pageSize = PAGE_SIZE.DEFAULT, sort }) {
  const where = [],
    params = [];
  if (q) {
    const n = nameLike(['w.title'], q);
    const code = isbnQuery(q);
    where.push(`(${n.sql} OR e.isbn LIKE ? OR e.sku LIKE ? OR l.lotCode LIKE ? OR v.voucherCode LIKE ?${code?.as13 ? ' OR e.isbn = ?' : ''})`);
    params.push(
      ...n.params,
      `%${code ? code.like : escapeLike(q)}%`,
      `%${escapeLike(q)}%`,
      `%${escapeLike(q)}%`,
      `%${escapeLike(q)}%`,
      ...(code?.as13 ? [code.as13] : []),
    );
  }
  if (isbn) (where.push('e.isbn = ?'), params.push(normalizeIsbn(isbn)));
  for (const [col, v] of [
    ['l.editionId', editionId],
    ['l.supplierId', supplierId],
    ['l.voucherId', voucherId],
    ['l.lotCode', lotCode],
  ])
    if (v) (where.push(`${col} = ?`), params.push(v));
  if (status === 'OPEN') where.push('l.qtyRemaining > 0');
  if (status === 'DEPLETED') where.push('l.qtyRemaining = 0');
  const d = dayFilter('l.receivedAt', { from, to });
  where.push(...d.sql);
  params.push(...d.params);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await query(`SELECT COUNT(*) AS total ${FROM} ${w}`, params);
  const items = await query(`SELECT ${COLS} ${FROM} ${w} ORDER BY ${sortBy(SORT, sort, 'l.receivedAt DESC, l.lotId')} LIMIT ? OFFSET ?`, [
    ...params,
    ...limitOffset(page, pageSize),
  ]);
  return paged(
    items.map((r) => ({ ...r, unitCost: Number(r.unitCost) })),
    total,
    page,
    pageSize,
  );
}

export async function getLot(lotId) {
  const [r] = await query(`SELECT ${COLS}, l.detailId ${FROM} WHERE l.lotId = ?`, [lotId]);
  if (!r) throw notFound('Không tìm thấy lô hàng');
  return { ...r, unitCost: Number(r.unitCost), soldOrUsed: r.receivedQty - r.qtyRemaining };
}

export async function editionLots(editionId) {
  const lots = await query(`SELECT ${COLS} ${FROM} WHERE l.editionId = ? AND l.qtyRemaining > 0 ORDER BY l.receivedAt, l.lotId`, [editionId]);
  const [inv] = await query('SELECT qtyOnHand FROM Inventory WHERE editionId = ?', [editionId]);
  const inLots = lots.reduce((s, l) => s + l.qtyRemaining, 0);
  return { lots: lots.map((l) => ({ ...l, unitCost: Number(l.unitCost) })), qtyInLots: inLots, qtyNoLot: (inv?.qtyOnHand ?? 0) - inLots };
}
