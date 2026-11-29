import { query } from '../../db.js';
import { escapeLike, nameLike } from '../../utils/text.js';
import { notFound } from '../../utils/errors.js';
import { limitOffset, paged, sortBy, PAGE_SIZE } from '../../utils/pagination.js';

const SUPPLIER_SORT = { name: 'name', status: 'status', leadTimeDays: 'leadTimeDays', paymentTermDays: 'paymentTermDays' };

export async function listSuppliers({ q, status, page, pageSize = PAGE_SIZE.DEFAULT, sort }) {
  const where = [],
    params = [];
  if (q) {
    const n = nameLike(['name'], q);
    where.push(`(${n.sql} OR phone LIKE ? OR email LIKE ?)`);
    const like = `%${escapeLike(q)}%`;
    params.push(...n.params, like, like);
  }
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM Supplier ${w}`, params);
  const items = await query(`SELECT * FROM Supplier ${w} ORDER BY ${sortBy(SUPPLIER_SORT, sort, 'name')} LIMIT ? OFFSET ?`, [
    ...params,
    ...limitOffset(page, pageSize),
  ]);
  return paged(items, total, page, pageSize);
}

export async function getSupplier(supplierId) {
  const [supplier] = await query('SELECT * FROM Supplier WHERE supplierId = ?', [supplierId]);
  if (!supplier) throw notFound('Không tìm thấy nhà cung cấp');
  const editions = await query(
    `SELECT e.editionId, e.isbn, w.title, COUNT(DISTINCT v.voucherId) AS voucherCount,
            SUM(d.quantity) AS totalQuantity, MAX(v.importDate) AS lastImportDate
       FROM ImportVoucher v
       JOIN ImportVoucherDetail d ON d.voucherId = v.voucherId
       JOIN Edition e ON e.editionId = d.editionId
       JOIN Work w ON w.workId = e.workId
      WHERE v.supplierId = ? AND v.status = 'CONFIRMED'
      GROUP BY e.editionId, e.isbn, w.title
      ORDER BY lastImportDate DESC`,
    [supplierId],
  );
  return { ...supplier, editions };
}
