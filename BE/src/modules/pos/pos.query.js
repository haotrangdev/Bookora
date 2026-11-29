import { query } from '../../db.js';
import { notFound } from '../../utils/errors.js';
import { limitOffset, paged, PAGE_SIZE } from '../../utils/pagination.js';
import { escapeLike, isbnQuery, nameLike, normalizeIsbn, normalizeSku } from '../../utils/text.js';
import { PRICE_SQL } from '../../utils/sql.js';

export async function incoming(editionId, conn) {
  const [r] = await query(
    `SELECT
       (SELECT COALESCE(SUM(pod.qtyOrdered - pod.qtyReceived), 0) FROM PurchaseOrderDetail pod JOIN PurchaseOrder po ON po.purchaseOrderId = pod.purchaseOrderId
         WHERE pod.editionId = ? AND po.status IN ('OPEN','PARTIALLY_RECEIVED')) AS onOrder,
       (SELECT COALESCE(SUM(d.quantity), 0) FROM ImportVoucherDetail d JOIN ImportVoucher v ON v.voucherId = d.voucherId
         WHERE d.editionId = ? AND v.status = 'DRAFT') AS inDraftVoucher,
       (SELECT qtyPendingInspection FROM Inventory WHERE editionId = ?) AS pendingInspection`,
    [editionId, editionId, editionId],
    conn,
  );
  return { onOrder: Number(r.onOrder), inDraftVoucher: Number(r.inDraftVoucher), pendingInspection: r.pendingInspection ?? 0 };
}

export async function lookup(isbn) {
  const [e] = await query(
    `SELECT e.editionId, e.sku, e.isbn, e.format, e.businessStatus, e.listPrice, ${PRICE_SQL} AS price, w.title,
            i.qtyOnHand, i.qtyReserved, i.qtyAvailable
       FROM Edition e JOIN Work w ON w.workId = e.workId LEFT JOIN Inventory i ON i.editionId = e.editionId WHERE e.isbn = ? OR e.sku = ?`,
    [normalizeIsbn(isbn), normalizeSku(isbn)],
  );
  if (!e) throw notFound('Không tìm thấy sách');
  return { ...e, incoming: e.qtyAvailable === null ? null : await incoming(e.editionId) };
}

export async function search({ q }) {
  const text = q ? `%${q}%` : null;
  const isbn = q ? isbnQuery(q) : null;
  const items = await query(
    `SELECT e.editionId, e.sku, e.isbn, e.coverImageUrl, e.listPrice, ${PRICE_SQL} AS price, w.title, i.qtyAvailable
       FROM Edition e JOIN Work w ON w.workId = e.workId LEFT JOIN Inventory i ON i.editionId = e.editionId
      WHERE e.businessStatus = 'ON_SALE' ${q ? "AND (w.title LIKE ? OR e.sku LIKE ? OR (? <> '' AND (e.isbn LIKE ? OR e.isbn = ?)))" : 'AND i.qtyAvailable > 0'}
      ORDER BY ${q ? 'w.title' : 'e.updatedAt DESC'}, e.editionId LIMIT 24`,
    q ? [text, text, isbn?.like ?? '', `%${isbn?.like}%`, isbn?.as13 ?? ''] : [],
  );
  return items.map((r) => ({ ...r, qtyAvailable: r.qtyAvailable ?? 0 }));
}

export async function findCustomers({ q }) {
  const like = `%${escapeLike(q)}%`;
  const n = nameLike(['c.fullName'], q);
  return query(
    `SELECT c.customerId, c.fullName, c.phone
       FROM Customer c JOIN Account a ON a.accountId = c.accountId
      WHERE a.deletedAt IS NULL AND (${n.sql} OR c.phone LIKE ? OR a.email LIKE ?) ORDER BY c.fullName LIMIT 8`,
    [...n.params, like, like],
  );
}

export async function getSale(saleId, conn) {
  const [s] = await query(
    `SELECT s.*, st.fullName AS staffName, c.fullName AS customerName
       FROM PosSale s JOIN Staff st ON st.staffId = s.staffId LEFT JOIN Customer c ON c.customerId = s.customerId WHERE s.saleId = ?`,
    [saleId],
    conn,
  );
  if (!s) throw notFound('Không tìm thấy hóa đơn');
  const items = await query(
    `SELECT i.editionId, e.isbn, w.title, i.quantity, i.unitPrice, i.lineTotal,
            COALESCE((SELECT SUM(ri.quantity) FROM PosSaleReturnItem ri JOIN PosSaleReturn pr ON pr.returnId = ri.returnId WHERE pr.saleId = i.saleId AND ri.editionId = i.editionId), 0) AS returnedQty
       FROM PosSaleItem i
       JOIN Edition e ON e.editionId = i.editionId JOIN Work w ON w.workId = e.workId WHERE i.saleId = ? ORDER BY w.title`,
    [saleId],
    conn,
  );
  const returns = await query(
    'SELECT returnId, amount, cashAmount, reason, shiftId, createdAt FROM PosSaleReturn WHERE saleId = ? ORDER BY createdAt',
    [saleId],
    conn,
  );
  const payments = await query('SELECT method, amount FROM PosSalePayment WHERE saleId = ? ORDER BY method', [saleId], conn);
  return {
    ...s,
    payments,
    items: items.map((i) => ({ ...i, returnedQty: Number(i.returnedQty) })),
    returns,
    returnedAmount: returns.reduce((n, r) => n + Number(r.amount), 0),
  };
}

export async function listSales({ q, page }) {
  const where = q ? 'WHERE s.saleCode LIKE ?' : '';
  const params = q ? [`%${q}%`] : [];
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM PosSale s ${where}`, params);
  const items = await query(
    `SELECT s.saleId, s.saleCode, s.paymentMethod, s.totalAmount, s.status, s.createdAt, st.fullName AS staffName
       FROM PosSale s JOIN Staff st ON st.staffId = s.staffId ${where} ORDER BY s.createdAt DESC, s.saleId LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(page, PAGE_SIZE.DEFAULT)],
  );
  return paged(items, total, page, PAGE_SIZE.DEFAULT);
}
