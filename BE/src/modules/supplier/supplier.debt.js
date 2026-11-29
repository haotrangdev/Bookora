import { query, withTx } from '../../db.js';
import { uuid } from '../../utils/security.js';
import { audit } from '../../lib/audit.js';
import { enqueueEmail } from '../../lib/mailer.js';
import { getInt, getStr } from '../../lib/params.js';
import { dateOnly, isoDateVN } from '../../utils/date.js';
import { vnd, toCents, centsStr } from '../../utils/format.js';
import { conflict, notFound, unprocessable } from '../../utils/errors.js';
import { limitOffset, paged, PAGE_SIZE } from '../../utils/pagination.js';
import { VOUCHER_STATUS } from '../../constants.js';

const OWED = '(v.totalAmount - v.paidAmount)';
const OPEN = `v.status = 'CONFIRMED' AND ${OWED} > 0`;

export async function recordPayment(actor, supplierId, { voucherId, amount, paidAt, method, reference, note }) {
  const date = paidAt ?? isoDateVN();
  if (date > isoDateVN()) throw unprocessable('Ngày chi không được ở tương lai', 'PAID_IN_FUTURE');
  return withTx(async (conn) => {
    const [sup] = await query('SELECT supplierId FROM Supplier WHERE supplierId = ? FOR SHARE', [supplierId], conn);
    if (!sup) throw notFound('Không tìm thấy nhà cung cấp');
    let vouchers;
    if (voucherId) {
      vouchers = await query('SELECT * FROM ImportVoucher WHERE voucherId = ? AND supplierId = ? FOR UPDATE', [voucherId, supplierId], conn);
      if (!vouchers.length) throw notFound('Không tìm thấy phiếu nhập của nhà cung cấp này');
      if (vouchers[0].status !== VOUCHER_STATUS.CONFIRMED) throw conflict('Chỉ ghi thanh toán cho phiếu nhập đã xác nhận', 'VOUCHER_NOT_CONFIRMED');
      if (dateOnly(vouchers[0].importDate) > date) throw unprocessable('Ngày chi không được trước ngày nhập hàng', 'PAID_BEFORE_IMPORT');
    } else {
      vouchers = await query(
        `SELECT * FROM ImportVoucher WHERE supplierId = ? AND status = 'CONFIRMED' AND totalAmount > paidAmount AND importDate <= ?
          ORDER BY dueDate, importDate, voucherId FOR UPDATE`,
        [supplierId, date],
        conn,
      );
    }
    const owedCents = (v) => toCents(v.totalAmount) - toCents(v.paidAmount);
    const totalOwed = vouchers.reduce((a, v) => a + Math.max(owedCents(v), 0), 0);
    let left = toCents(amount);
    if (left > totalOwed) throw unprocessable(`Số tiền vượt quá công nợ còn lại (${vnd(totalOwed / 100)})`, 'PAYMENT_EXCEEDS_DEBT', { owed: totalOwed / 100 });
    const batchId = uuid();
    const allocations = [];
    for (const v of vouchers) {
      const take = Math.min(left, owedCents(v));
      if (take <= 0) continue;
      const paymentId = uuid();
      await query(
        `INSERT INTO SupplierPayment (paymentId, voucherId, supplierId, paidAt, amount, method, reference, batchId, note, createdBy) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [paymentId, v.voucherId, supplierId, date, centsStr(take), method ?? null, reference ?? null, batchId, note ?? null, actor.staffId],
        conn,
      );
      await query('UPDATE ImportVoucher SET paidAmount = paidAmount + ? WHERE voucherId = ?', [centsStr(take), v.voucherId], conn);
      const paidAfter = (toCents(v.paidAmount) + take) / 100;
      await audit(conn, {
        actorId: actor.accountId,
        action: 'PAY',
        entityType: 'IMPORT_VOUCHER',
        entityId: v.voucherId,
        oldValue: { paidAmount: Number(v.paidAmount) },
        newValue: { paidAmount: paidAfter, paymentId, batchId, method: method ?? null, reference: reference ?? null },
      });
      allocations.push({
        paymentId,
        voucherId: v.voucherId,
        voucherCode: v.voucherCode,
        amount: take / 100,
        paidAmount: paidAfter,
        owed: (owedCents(v) - take) / 100,
      });
      left -= take;
    }
    if (voucherId) return { batchId, paymentId: allocations[0].paymentId, voucherId, paidAmount: allocations[0].paidAmount, owed: allocations[0].owed };
    return { batchId, amount, allocations, owed: (totalOwed - toCents(amount)) / 100 };
  });
}

export async function listPayments(supplierId, page) {
  const [{ total }] = await query('SELECT COUNT(*) AS total FROM SupplierPayment WHERE supplierId = ?', [supplierId]);
  const items = await query(
    `SELECT p.paymentId, p.batchId, p.voucherId, v.voucherCode, p.paidAt, p.amount, p.method, p.reference, p.note, p.returnId, p.voidedAt, p.voidReason, p.createdAt
       FROM SupplierPayment p JOIN ImportVoucher v ON v.voucherId = p.voucherId
      WHERE p.supplierId = ? ORDER BY p.paidAt DESC, p.createdAt DESC LIMIT ? OFFSET ?`,
    [supplierId, ...limitOffset(page, PAGE_SIZE.DEFAULT)],
  );
  return paged(items, total, page, PAGE_SIZE.DEFAULT);
}

export async function debtsBySupplier({ overdueOnly, page }) {
  const today = isoDateVN();
  const having = overdueOnly ? 'HAVING overdueAmount > 0' : '';
  const base = `FROM ImportVoucher v JOIN Supplier s ON s.supplierId = v.supplierId WHERE ${OPEN} GROUP BY s.supplierId, s.name`;
  const overdue = `SUM(IF(v.dueDate < ?, ${OWED}, 0))`;
  const rows = await query(
    `SELECT s.supplierId, s.name, COUNT(*) AS voucherCount, SUM(${OWED}) AS owed, ${overdue} AS overdueAmount, MIN(v.dueDate) AS nearestDueDate ${base} ${having}
      ORDER BY overdueAmount DESC, owed DESC LIMIT ? OFFSET ?`,
    [today, ...limitOffset(page, PAGE_SIZE.DEFAULT)],
  );
  const [{ total }] = await query(`SELECT COUNT(*) AS total FROM (SELECT s.supplierId, ${overdue} AS overdueAmount ${base} ${having}) t`, [today]);
  const items = rows.map((r) => ({ ...r, owed: Number(r.owed), overdueAmount: Number(r.overdueAmount) }));
  return paged(items, total, page, PAGE_SIZE.DEFAULT);
}

export async function supplierDebts(supplierId) {
  const [s] = await query('SELECT supplierId, name FROM Supplier WHERE supplierId = ?', [supplierId]);
  if (!s) throw notFound('Không tìm thấy nhà cung cấp');
  const today = isoDateVN();
  const vouchers = await query(
    `SELECT v.voucherId, v.voucherCode, v.importDate, v.dueDate, v.totalAmount, v.paidAmount, ${OWED} AS owed, v.dueDate < ? AS overdue
       FROM ImportVoucher v WHERE v.supplierId = ? AND ${OPEN} ORDER BY v.dueDate, v.importDate`,
    [today, supplierId],
  );
  const items = vouchers.map((v) => ({
    ...v,
    totalAmount: Number(v.totalAmount),
    paidAmount: Number(v.paidAmount),
    owed: Number(v.owed),
    overdue: !!v.overdue,
  }));
  return { ...s, owed: items.reduce((a, v) => a + v.owed, 0), overdueAmount: items.filter((v) => v.overdue).reduce((a, v) => a + v.owed, 0), vouchers: items };
}

export async function overdueDebts(limit = 20) {
  const today = isoDateVN();
  const where = `${OPEN} AND v.dueDate < ?`;
  const [{ count }] = await query(`SELECT COUNT(*) AS count FROM ImportVoucher v WHERE ${where}`, [today]);
  const items = await query(
    `SELECT v.voucherId AS id, v.voucherCode AS code, s.name AS supplier, v.dueDate, ${OWED} AS owed
       FROM ImportVoucher v JOIN Supplier s ON s.supplierId = v.supplierId WHERE ${where} ORDER BY v.dueDate LIMIT ?`,
    [today, limit],
  );
  return { count: Number(count), items: items.map((i) => ({ ...i, owed: Number(i.owed) })) };
}

export async function remindSupplierDebts() {
  const to = await getStr('OWNER_EMAIL');
  if (!to) return 0;
  const days = await getInt('SUPPLIER_DEBT_REMIND_DAYS');
  const today = isoDateVN();
  const rows = await query(
    `SELECT s.name, v.voucherCode, v.dueDate, ${OWED} AS owed, v.dueDate < ? AS overdue
       FROM ImportVoucher v JOIN Supplier s ON s.supplierId = v.supplierId
      WHERE ${OPEN} AND v.dueDate IS NOT NULL AND v.dueDate <= DATE_ADD(?, INTERVAL ? DAY) ORDER BY v.dueDate`,
    [today, today, days],
  );
  if (!rows.length) return 0;
  const line = (r) => `- ${r.name} / ${r.voucherCode}: ${vnd(Number(r.owed))}, hạn ${dateOnly(r.dueDate)}`;
  const late = rows.filter((r) => r.overdue),
    soon = rows.filter((r) => !r.overdue);
  const body = [late.length && `Quá hạn:\n${late.map(line).join('\n')}`, soon.length && `Sắp đến hạn (trong ${days} ngày):\n${soon.map(line).join('\n')}`]
    .filter(Boolean)
    .join('\n\n');
  await enqueueEmail(undefined, { dedupeKey: `supplier-debt:${today}`, to, subject: `Công nợ nhà cung cấp cần trả (${rows.length} phiếu)`, body });
  return rows.length;
}
