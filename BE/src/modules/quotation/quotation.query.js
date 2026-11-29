import ExcelJS from 'exceljs';
import { query } from '../../db.js';
import { dayFilter } from '../../utils/date.js';
import { isoDateVN } from '../../utils/date.js';
import { notFound } from '../../utils/errors.js';
import { escapeLike } from '../../utils/text.js';
import { limitOffset, paged, sortBy, PAGE_SIZE } from '../../utils/pagination.js';

const COLS = `quotationId, quoteCode, customerId, buyerName, buyerEmail, taxCode, status, DATE_FORMAT(validUntil, '%Y-%m-%d') AS validUntil, note, subtotal, createdAt, sentAt, decidedAt, convertedSaleId`;

export async function getQuotation(quotationId, conn) {
  const [q] = await query(`SELECT ${COLS} FROM Quotation WHERE quotationId = ?`, [quotationId], conn);
  if (!q) throw notFound('Không tìm thấy báo giá');
  const lines = await query(
    `SELECT l.editionId, e.isbn, w.title, l.quantity, l.listPrice, l.unitPrice, l.lineTotal
       FROM QuotationLine l JOIN Edition e ON e.editionId = l.editionId JOIN Work w ON w.workId = e.workId WHERE l.quotationId = ? ORDER BY w.title`,
    [quotationId],
    conn,
  );
  const num = (v) => Number(v);
  return {
    ...q,
    subtotal: num(q.subtotal),
    expired: q.status === 'SENT' && q.validUntil < isoDateVN(),
    lines: lines.map((l) => ({ ...l, listPrice: num(l.listPrice), unitPrice: num(l.unitPrice), lineTotal: num(l.lineTotal) })),
  };
}

const QUOTE_SORT = { createdAt: 'createdAt', quoteCode: 'quoteCode', buyerName: 'buyerName', subtotal: 'subtotal', status: 'status' };

export async function listQuotations({ from, to, q, status, customerId, page, pageSize = PAGE_SIZE.DEFAULT, sort }) {
  const where = [],
    params = [];
  if (q) {
    where.push('(quoteCode LIKE ? OR buyerName LIKE ?)');
    params.push(`%${escapeLike(q)}%`, `%${escapeLike(q)}%`);
  }
  if (status) {
    where.push('status = ?');
    params.push(status);
  }
  if (customerId) {
    where.push('customerId = ?');
    params.push(customerId);
  }
  const d = dayFilter('createdAt', { from, to });
  where.push(...d.sql);
  params.push(...d.params);
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM Quotation ${w}`, params);
  const items = await query(`SELECT ${COLS} FROM Quotation ${w} ORDER BY ${sortBy(QUOTE_SORT, sort, 'createdAt DESC')} LIMIT ? OFFSET ?`, [
    ...params,
    ...limitOffset(page, pageSize),
  ]);
  return paged(items, total, page, pageSize);
}

export async function exportQuotation(quotationId) {
  const q = await getQuotation(quotationId);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Báo giá');
  ws.addRow([`BÁO GIÁ ${q.quoteCode}`]).font = { bold: true, size: 14 };
  ws.addRow(['Khách hàng', q.buyerName]);
  if (q.taxCode) ws.addRow(['Mã số thuế', q.taxCode]);
  ws.addRow(['Hiệu lực đến', q.validUntil]);
  ws.addRow([]);
  ws.addRow(['ISBN', 'Tên sách', 'Số lượng', 'Giá bìa', 'Đơn giá', 'Thành tiền']).font = { bold: true };
  q.lines.forEach((l) => ws.addRow([l.isbn, l.title, l.quantity, l.listPrice, l.unitPrice, l.lineTotal]));
  ws.addRow(['', '', '', '', 'Tổng cộng', q.subtotal]).font = { bold: true };
  if (q.note) ws.addRow(['Ghi chú', q.note]);
  ws.columns = [{ width: 16 }, { width: 50 }, { width: 10 }, { width: 14 }, { width: 14 }, { width: 16 }];
  return { code: q.quoteCode, buffer: Buffer.from(await wb.xlsx.writeBuffer()) };
}
