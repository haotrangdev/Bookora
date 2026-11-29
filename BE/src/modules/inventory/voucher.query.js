import { query } from '../../db.js';
import { notFound } from '../../utils/errors.js';
import { escapeLike, normalizeSku } from '../../utils/text.js';
import { limitOffset, paged, sortBy, PAGE_SIZE } from '../../utils/pagination.js';

export async function getVoucher(voucherId) {
  const [v] = await query(
    `SELECT v.*, s.name AS supplierName, po.poCode FROM ImportVoucher v JOIN Supplier s ON s.supplierId = v.supplierId
       LEFT JOIN PurchaseOrder po ON po.purchaseOrderId = v.purchaseOrderId WHERE v.voucherId = ?`,
    [voucherId],
  );
  if (!v) throw notFound('Không tìm thấy phiếu nhập');
  const details = await query(
    `SELECT d.detailId, d.editionId, e.sku, e.isbn, w.title, d.quantity, d.unitCost, d.lineTotal, d.lotCode
       FROM ImportVoucherDetail d JOIN Edition e ON e.editionId = d.editionId JOIN Work w ON w.workId = e.workId
      WHERE d.voucherId = ? ORDER BY w.title`,
    [voucherId],
  );
  const adjustments = await query('SELECT * FROM CostAdjustment WHERE voucherId = ? ORDER BY createdAt', [voucherId]);
  const supplierReturns = await query(
    'SELECT returnId, returnCode, status, totalQuantity, totalAmount FROM SupplierReturn WHERE voucherId = ? ORDER BY createdAt',
    [voucherId],
  );
  return { ...v, details, adjustments, supplierReturns };
}

const VOUCHER_SORT = {
  createdAt: 'v.createdAt',
  importDate: 'v.importDate',
  voucherCode: 'v.voucherCode',
  totalAmount: 'v.totalAmount',
  supplierName: 's.name',
  dueDate: 'v.dueDate',
};

export async function listVouchers({ q, status, supplierId, sku, from, to, page, pageSize = PAGE_SIZE.DEFAULT, sort }) {
  const where = [],
    params = [];
  if (q) {
    const like = `%${escapeLike(q)}%`;
    where.push(
      `(v.voucherCode LIKE ? OR s.name LIKE ? OR EXISTS (SELECT 1 FROM ImportVoucherDetail d JOIN Edition e ON e.editionId = d.editionId JOIN Work w ON w.workId = e.workId WHERE d.voucherId = v.voucherId AND (e.sku LIKE ? OR e.isbn LIKE ? OR w.title LIKE ?)))`,
    );
    params.push(like, like, like, like, like);
  }
  if (status) {
    where.push('v.status = ?');
    params.push(status);
  }
  if (supplierId) {
    where.push('v.supplierId = ?');
    params.push(supplierId);
  }
  if (sku) {
    where.push('EXISTS (SELECT 1 FROM ImportVoucherDetail d JOIN Edition e ON e.editionId = d.editionId WHERE d.voucherId = v.voucherId AND e.sku = ?)');
    params.push(normalizeSku(sku));
  }
  if (from) {
    where.push('v.importDate >= ?');
    params.push(from);
  }
  if (to) {
    where.push('v.importDate <= ?');
    params.push(to);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM ImportVoucher v JOIN Supplier s ON s.supplierId = v.supplierId ${w}`, params);
  const items = await query(
    `SELECT v.voucherId, v.voucherCode, v.supplierId, s.name AS supplierName, v.importDate, v.status, v.totalQuantity, v.totalAmount, v.paidAmount, v.dueDate, v.createdAt, v.confirmedAt
       FROM ImportVoucher v JOIN Supplier s ON s.supplierId = v.supplierId ${w}
      ORDER BY ${sortBy(VOUCHER_SORT, sort, 'v.createdAt DESC')} LIMIT ? OFFSET ?`,
    [...params, ...limitOffset(page, pageSize)],
  );
  return paged(items, total, page, pageSize);
}
