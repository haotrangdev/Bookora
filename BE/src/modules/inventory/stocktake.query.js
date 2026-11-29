import { query } from '../../db.js';
import { dayFilter } from '../../utils/date.js';
import { notFound } from '../../utils/errors.js';
import { escapeLike } from '../../utils/text.js';
import { limitOffset, paged, sortBy, PAGE_SIZE } from '../../utils/pagination.js';
import { STOCKTAKE_STATUS } from '../../constants.js';
import { toCents } from '../../utils/format.js';
import { lineProblem, OFF_HAND_MOVEMENTS } from './stocktake.rules.js';

const SORT = { createdAt: 't.createdAt', stockTakeCode: 't.stockTakeCode', status: 't.status', varianceValue: 't.varianceValue' };
const val = (cents) => cents / 100;

export async function loadLines(stockTakeId, status, conn) {
  const rows = await query(
    `SELECT l.lineId, l.editionId, e.sku, e.isbn, w.title, l.systemQty, l.countedQty, l.countedAt, l.lineType, l.note, l.expectedQty, l.diffQty, l.unitCost,
            l.locationId, loc.code AS locationCode, i.qtyOnHand, i.qtyReserved, e.costPrice,
            COALESCE((SELECT SUM(m.quantity) FROM StockMovement m WHERE m.editionId = l.editionId AND m.createdAt > l.countedAt AND m.movementType NOT IN ${OFF_HAND_MOVEMENTS}), 0) AS moved
       FROM StockTakeLine l JOIN Edition e ON e.editionId = l.editionId JOIN Work w ON w.workId = e.workId JOIN Inventory i ON i.editionId = l.editionId
       LEFT JOIN Location loc ON loc.locationId = l.locationId WHERE l.stockTakeId = ? ORDER BY w.title, l.editionId`,
    [stockTakeId],
    conn,
  );
  return rows.map((r) => {
    const base = {
      lineId: r.lineId,
      editionId: r.editionId,
      sku: r.sku,
      isbn: r.isbn,
      title: r.title,
      type: r.lineType,
      locationId: r.locationId,
      locationCode: r.locationCode,
      note: r.note,
      systemQty: r.systemQty,
      countedQty: r.countedQty,
      countedAt: r.countedAt,
    };
    if (r.countedQty === null) return { ...base, state: 'UNCOUNTED' };
    if (status === STOCKTAKE_STATUS.APPROVED)
      return {
        ...base,
        state: 'OK',
        expectedQty: r.expectedQty,
        diffQty: r.diffQty,
        unitCost: Number(r.unitCost),
        diffValue: val(r.diffQty * toCents(Number(r.unitCost))),
      };
    const moved = Number(r.moved),
      expectedQty = r.qtyOnHand - moved,
      diffQty = r.countedQty - expectedQty;
    const problem = lineProblem({ type: r.lineType, counted: r.countedQty, moved, diff: diffQty, actual: r.qtyOnHand + diffQty, reserved: r.qtyReserved });
    return {
      ...base,
      state: problem ? 'PROBLEM' : 'OK',
      problem,
      qtyOnHand: r.qtyOnHand,
      movedSince: moved,
      expectedQty,
      diffQty,
      unitCost: Number(r.costPrice),
      diffValue: val(diffQty * toCents(Number(r.costPrice))),
    };
  });
}

export function summarize(lines) {
  const s = {
    total: lines.length,
    counted: 0,
    uncounted: 0,
    matched: 0,
    surplusLines: 0,
    shortageLines: 0,
    problems: 0,
    surplusQty: 0,
    shortageQty: 0,
    surplusValue: 0,
    shortageValue: 0,
  };
  let surplusCents = 0,
    shortageCents = 0;
  for (const l of lines) {
    if (l.state === 'UNCOUNTED') {
      s.uncounted++;
      continue;
    }
    s.counted++;
    if (l.state === 'PROBLEM') s.problems++;
    if (l.diffQty === 0) s.matched++;
    const cents = l.diffQty * toCents(l.unitCost);
    if (l.diffQty > 0) (s.surplusLines++, (s.surplusQty += l.diffQty), (surplusCents += cents));
    if (l.diffQty < 0) (s.shortageLines++, (s.shortageQty -= l.diffQty), (shortageCents -= cents));
  }
  return {
    ...s,
    surplusValue: val(surplusCents),
    shortageValue: val(shortageCents),
    netQty: s.surplusQty - s.shortageQty,
    netValue: val(surplusCents - shortageCents),
  };
}

const people = `LEFT JOIN Staff c ON c.staffId = t.createdBy LEFT JOIN Staff s ON s.staffId = t.submittedBy LEFT JOIN Staff r ON r.staffId = t.reviewedBy`;
const cols = `t.*, c.fullName AS createdByName, s.fullName AS submittedByName, r.fullName AS reviewedByName`;
const num = (t) => ({ ...t, varianceValue: Number(t.varianceValue) });

export async function listStockTakes({ page, pageSize = PAGE_SIZE.DEFAULT, sort, q, status, from, to }) {
  const where = [],
    params = [];
  if (q) (where.push('(t.stockTakeCode LIKE ? OR t.note LIKE ?)'), params.push(`%${escapeLike(q)}%`, `%${escapeLike(q)}%`));
  if (status) (where.push('t.status = ?'), params.push(status));
  const d = dayFilter('t.createdAt', { from, to });
  where.push(...d.sql);
  params.push(...d.params);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM StockTake t ${w}`, params);
  const items = await query(
    `SELECT ${cols}, (SELECT COUNT(*) FROM StockTakeLine l WHERE l.stockTakeId = t.stockTakeId) AS totalLines,
            (SELECT COUNT(*) FROM StockTakeLine l WHERE l.stockTakeId = t.stockTakeId AND l.countedQty IS NOT NULL) AS countedLines
       FROM StockTake t ${people} ${w} ORDER BY ${sortBy(SORT, sort, 't.createdAt DESC')} LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(page, pageSize)],
  );
  return paged(items.map(num), total, page, pageSize);
}

export async function getStockTake(stockTakeId, conn) {
  const [t] = await query(`SELECT ${cols} FROM StockTake t ${people} WHERE t.stockTakeId = ?`, [stockTakeId], conn);
  if (!t) throw notFound('Không tìm thấy phiếu kiểm kê');
  const lines = await loadLines(stockTakeId, t.status, conn);
  return { ...num(t), summary: summarize(lines) };
}

export async function listStockTakeLines(stockTakeId, { page, pageSize = PAGE_SIZE.LARGE, filter, q }) {
  const [t] = await query('SELECT status FROM StockTake WHERE stockTakeId = ?', [stockTakeId]);
  if (!t) throw notFound('Không tìm thấy phiếu kiểm kê');
  const key = q?.toLowerCase();
  const items = (await loadLines(stockTakeId, t.status)).filter(
    (l) =>
      (!key || l.isbn.includes(key) || l.sku?.toLowerCase().includes(key) || l.title.toLowerCase().includes(key)) &&
      (!filter ||
        (filter === 'uncounted' && l.state === 'UNCOUNTED') ||
        (filter === 'variance' && l.diffQty) ||
        (filter === 'problem' && l.state === 'PROBLEM')),
  );
  const [from, size] = limitOffset(page, pageSize);
  return paged(items.slice(size, size + from), items.length, page, pageSize);
}
