import { query } from '../../db.js';
import { escapeLike, normalizeIsbn } from '../../utils/text.js';
import { notFound } from '../../utils/errors.js';
import { limitOffset, paged, sortBy, PAGE_SIZE } from '../../utils/pagination.js';

const PO_SORT = { createdAt: 'po.createdAt', poCode: 'po.poCode', status: 'po.status', supplierName: 's.name' };

export async function listPurchaseOrders({ q, status, supplierId, page, pageSize = PAGE_SIZE.DEFAULT, sort }) {
  const where = [],
    params = [];
  if (q) {
    where.push('(po.poCode LIKE ? OR s.name LIKE ?)');
    params.push(`%${escapeLike(q)}%`, `%${escapeLike(q)}%`);
  }
  if (status) {
    where.push('po.status = ?');
    params.push(status);
  }
  if (supplierId) {
    where.push('po.supplierId = ?');
    params.push(supplierId);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM PurchaseOrder po JOIN Supplier s ON s.supplierId = po.supplierId ${w}`, params);
  const items = await query(
    `SELECT po.*, s.name AS supplierName FROM PurchaseOrder po JOIN Supplier s ON s.supplierId = po.supplierId ${w}
      ORDER BY ${sortBy(PO_SORT, sort, 'po.createdAt DESC')} LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(page, pageSize)],
  );
  return paged(items, total, page, pageSize);
}

export async function getPurchaseOrder(purchaseOrderId) {
  const [po] = await query(
    'SELECT po.*, s.name AS supplierName FROM PurchaseOrder po JOIN Supplier s ON s.supplierId = po.supplierId WHERE po.purchaseOrderId = ?',
    [purchaseOrderId],
  );
  if (!po) throw notFound('Không tìm thấy phiếu đặt hàng');
  const details = await query(
    `SELECT d.editionId, e.sku, e.isbn, w.title, d.qtyOrdered, d.qtyReceived
       FROM PurchaseOrderDetail d JOIN Edition e ON e.editionId = d.editionId JOIN Work w ON w.workId = e.workId
      WHERE d.purchaseOrderId = ? ORDER BY w.title`,
    [purchaseOrderId],
  );
  const vouchers = await query(
    'SELECT voucherId, voucherCode, status, importDate, totalQuantity, totalAmount FROM ImportVoucher WHERE purchaseOrderId = ? ORDER BY createdAt',
    [purchaseOrderId],
  );
  return { ...po, details, vouchers };
}

export async function findOpenPurchaseOrdersByIsbn(isbn) {
  return query(
    `SELECT po.purchaseOrderId, po.poCode, po.supplierId, s.name AS supplierName, po.createdAt, d.qtyOrdered, d.qtyReceived
       FROM PurchaseOrder po
       JOIN PurchaseOrderDetail d ON d.purchaseOrderId = po.purchaseOrderId
       JOIN Edition e ON e.editionId = d.editionId
       JOIN Supplier s ON s.supplierId = po.supplierId
      WHERE e.isbn = ? AND po.status IN ('OPEN','PARTIALLY_RECEIVED') AND d.qtyReceived < d.qtyOrdered
      ORDER BY po.createdAt`,
    [normalizeIsbn(isbn)],
  );
}

export const draftVouchersOfPo = async (conn, purchaseOrderId) =>
  (
    await query(`SELECT voucherCode FROM ImportVoucher WHERE purchaseOrderId = ? AND status = 'DRAFT' ORDER BY voucherCode LIMIT 5`, [purchaseOrderId], conn)
  ).map((v) => v.voucherCode);
