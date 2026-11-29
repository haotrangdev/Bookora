import { query } from '../../db.js';
import { soldSubquery } from './sold.sql.js';
import { escapeLike, isbnQuery, nameLike } from '../../utils/text.js';
import { notFound } from '../../utils/errors.js';
import { getInt } from '../../lib/params.js';
import { forecastReorder } from './costing.js';
import { editionLocations } from './location.query.js';
import { editionLots } from './lot.query.js';
import { keyset, limitOffset, paged, sortBy, PAGE_SIZE } from '../../utils/pagination.js';

const PLACED = '(SELECT COALESCE(SUM(s.qty), 0) FROM LocationStock s WHERE s.editionId = i.editionId)';
const PLACED_LT_ONHAND = `${PLACED} < i.qtyOnHand`;

const INVENTORY_SORT = {
  title: 'w.title',
  isbn: 'e.isbn',
  sku: 'e.sku',
  qtyOnHand: 'i.qtyOnHand',
  qtyAvailable: 'i.qtyAvailable',
  minStockLevel: 'i.minStockLevel',
  costPrice: 'e.costPrice',
};

export async function listInventory({ q, filter, supplierId, publisherId, businessStatus, locationId, zone, page, pageSize = PAGE_SIZE.DEFAULT, sort }) {
  const where = [],
    params = [];
  if (q) {
    const n = nameLike(['w.title'], q);
    const isbn = isbnQuery(q);
    where.push(
      `(${n.sql} OR e.isbn LIKE ? OR e.sku LIKE ?${isbn?.as13 ? ' OR e.isbn = ?' : ''} OR EXISTS (SELECT 1 FROM LocationStock s JOIN Location l ON l.locationId = s.locationId WHERE s.editionId = i.editionId AND l.code LIKE ?))`,
    );
    params.push(...n.params, `%${isbn ? isbn.like : escapeLike(q)}%`, `%${escapeLike(q)}%`, ...(isbn?.as13 ? [isbn.as13] : []), `%${escapeLike(q)}%`);
  }
  for (const [col, v] of [
    ['s.locationId', locationId],
    ['l.zone', zone],
  ])
    if (v)
      (where.push(`EXISTS (SELECT 1 FROM LocationStock s JOIN Location l ON l.locationId = s.locationId WHERE s.editionId = i.editionId AND ${col} = ?)`),
        params.push(v));
  for (const [col, v] of [
    ['e.publisherId', publisherId],
    ['e.businessStatus', businessStatus],
  ])
    if (v) (where.push(`${col} = ?`), params.push(v));
  if (supplierId)
    (where.push('(i.defaultSupplierId = ? OR EXISTS (SELECT 1 FROM SupplierEdition se WHERE se.editionId = i.editionId AND se.supplierId = ?))'),
      params.push(supplierId, supplierId));
  if (filter === 'unassigned') where.push(PLACED_LT_ONHAND);
  if (filter === 'reserved') where.push('i.qtyReserved > 0');
  if (filter === 'in_stock') where.push('i.qtyAvailable > 0');
  if (filter === 'pending_inspection') where.push('i.qtyPendingInspection > 0');
  if (filter === 'below_min') where.push('i.qtyAvailable < i.minStockLevel');
  if (filter === 'out_of_stock') where.push('i.qtyAvailable = 0');
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const from = `FROM Inventory i JOIN Edition e ON e.editionId = i.editionId JOIN Work w ON w.workId = e.workId JOIN Publisher p ON p.publisherId = e.publisherId LEFT JOIN Supplier ds ON ds.supplierId = i.defaultSupplierId`;
  const [{ total }] = await query(`SELECT COUNT(*) AS total ${from} ${w}`, params);
  const items = await query(
    `SELECT e.editionId, e.sku, e.isbn, w.title, p.name AS publisher, e.businessStatus, e.costPrice,
            i.qtyOnHand, i.qtyReserved, i.qtyAvailable, i.qtyPendingInspection, ${PLACED} AS qtyPlaced, i.minStockLevel, i.reorderQty,
            i.defaultSupplierId, ds.name AS defaultSupplierName, (SELECT COUNT(*) FROM SupplierEdition se WHERE se.editionId = i.editionId) AS supplierCount, i.minStockOverridden, i.reorderOverridden, i.supplierOverridden,
            (i.qtyAvailable < i.minStockLevel) AS belowMin
       ${from} ${w} ORDER BY ${sortBy(INVENTORY_SORT, sort, 'belowMin DESC, w.title')} LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(page, pageSize)],
  );
  return paged(
    items.map((r) => ({ ...r, belowMin: !!r.belowMin, qtyPlaced: Number(r.qtyPlaced), supplierCount: Number(r.supplierCount) })),
    total,
    page,
    pageSize,
  );
}

export async function getInventory(editionId) {
  const [row] = await query(
    `SELECT e.editionId, e.sku, e.isbn, w.title, e.businessStatus, e.costPrice, i.*
       FROM Inventory i JOIN Edition e ON e.editionId = i.editionId JOIN Work w ON w.workId = e.workId WHERE i.editionId = ?`,
    [editionId],
  );
  if (!row) throw notFound('Không tìm thấy ấn bản');
  return { ...row, ...(await editionLocations(editionId)), ...(await editionLots(editionId)) };
}

export async function listMovements(editionId, { page, cursor }) {
  const ks = cursor === undefined ? null : keyset({ cursor, limit: PAGE_SIZE.DEFAULT, column: 'm.createdAt', id: 'm.movementId' });
  const total = ks ? 0 : (await query('SELECT COUNT(*) AS total FROM StockMovement WHERE editionId = ?', [editionId]))[0].total;
  const items = await query(
    `SELECT m.movementId, m.movementType, m.quantity, m.qtyAfter, m.referenceType, m.referenceId, m.reason, m.createdAt,
            COALESCE(iv.voucherCode, sr.returnCode, si.issueCode, stk.stockTakeCode, o.orderCode, ps.saleCode) AS referenceCode,
            st.fullName AS performedByName
       FROM StockMovement m LEFT JOIN Staff st ON st.staffId = m.performedBy
       LEFT JOIN ImportVoucher iv ON m.referenceType = 'IMPORT_VOUCHER' AND iv.voucherId = m.referenceId
       LEFT JOIN SupplierReturn sr ON m.referenceType = 'SUPPLIER_RETURN' AND sr.returnId = m.referenceId
       LEFT JOIN StockIssue si ON m.referenceType = 'STOCK_ISSUE' AND si.issueId = m.referenceId
       LEFT JOIN StockTake stk ON m.referenceType = 'STOCK_TAKE' AND stk.stockTakeId = m.referenceId
       LEFT JOIN Orders o ON m.referenceType = 'ORDER' AND o.orderId = m.referenceId
       LEFT JOIN PosSale ps ON m.referenceType = 'POS_SALE' AND ps.saleId = m.referenceId
      WHERE m.editionId = ? ${ks?.where ? `AND ${ks.where}` : ''} ORDER BY ${ks ? ks.orderBy : 'm.createdAt DESC, m.movementId'} LIMIT ? OFFSET ?`,
    [editionId, ...(ks ? [...ks.params, ks.limit, 0] : limitOffset(page, PAGE_SIZE.DEFAULT))],
  );
  return ks ? ks.finish(items) : paged(items, total, page, PAGE_SIZE.DEFAULT);
}

const URGENCY_RANK = { CRITICAL: 0, SOON: 1, OK: 2 };

export async function getReorderForecast({ horizonDays, supplierId, limit = 200 }) {
  const days = await getInt('SALES_AVG_DAYS');
  const safetyStock = await getInt('SAFETY_STOCK_DEFAULT');
  const horizon = horizonDays ?? days;
  const rows = await query(
    `SELECT e.editionId, e.isbn, w.title, i.qtyAvailable, i.minStockLevel, i.defaultSupplierId AS supplierId, s.name AS supplierName, COALESCE(s.leadTimeDays, 7) AS leadTimeDays,
            ${soldSubquery('i.editionId', '?')} AS sold,
            (SELECT COALESCE(SUM(d.qtyOrdered - d.qtyReceived), 0) FROM PurchaseOrderDetail d JOIN PurchaseOrder po ON po.purchaseOrderId = d.purchaseOrderId
              WHERE d.editionId = i.editionId AND po.status IN ('OPEN','PARTIALLY_RECEIVED') AND d.qtyReceived < d.qtyOrdered) AS onOrder
       FROM Inventory i JOIN Edition e ON e.editionId = i.editionId JOIN Work w ON w.workId = e.workId LEFT JOIN Supplier s ON s.supplierId = i.defaultSupplierId
      WHERE e.businessStatus <> 'DISCONTINUED' ${supplierId ? 'AND i.defaultSupplierId = ?' : ''}`,
    supplierId ? [days, supplierId] : [days],
  );
  const items = rows
    .map((r) => ({
      editionId: r.editionId,
      isbn: r.isbn,
      title: r.title,
      supplierId: r.supplierId,
      supplierName: r.supplierName,
      leadTimeDays: Number(r.leadTimeDays),
      qtyAvailable: r.qtyAvailable,
      onOrder: Number(r.onOrder),
      sold: Number(r.sold),
      ...forecastReorder({
        sold: Number(r.sold),
        days,
        qtyAvailable: r.qtyAvailable,
        onOrder: Number(r.onOrder),
        leadTimeDays: Number(r.leadTimeDays),
        safetyStock,
        horizonDays: horizon,
      }),
    }))
    .filter((r) => r.suggestedQty > 0)
    .sort(
      (a, b) => URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency] || (a.daysOfCover ?? 1e9) - (b.daysOfCover ?? 1e9) || a.title.localeCompare(b.title, 'vi'),
    )
    .slice(0, limit);
  const sup = new Map();
  for (const r of items) {
    const k = r.supplierId ?? 'NONE';
    const g = sup.get(k) ?? { supplierId: r.supplierId, supplierName: r.supplierName, lines: 0, totalQty: 0 };
    g.lines++;
    g.totalQty += r.suggestedQty;
    sup.set(k, g);
  }
  return { windowDays: days, horizonDays: horizon, safetyStock, count: items.length, items, bySupplier: [...sup.values()] };
}
