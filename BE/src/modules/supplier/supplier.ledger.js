import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { conflict, notFound, unprocessable } from '../../utils/errors.js';
import { dateOnly, isoDateVN } from '../../utils/date.js';
import { toCents } from '../../utils/format.js';

export async function voidPayment(actor, supplierId, paymentId, reason) {
  return withTx(async (conn) => {
    const [p] = await query('SELECT * FROM SupplierPayment WHERE paymentId = ? AND supplierId = ? FOR UPDATE', [paymentId, supplierId], conn);
    if (!p) throw notFound('Không tìm thấy khoản thanh toán của nhà cung cấp này');
    if (p.returnId) throw conflict('Khoản trừ nợ do trả hàng NCC không hủy được, hãy xử lý ở phiếu trả hàng', 'PAYMENT_FROM_RETURN');
    const rows = p.batchId ? await query('SELECT * FROM SupplierPayment WHERE batchId = ? ORDER BY paymentId FOR UPDATE', [p.batchId], conn) : [p];
    if (rows.some((r) => r.voidedAt)) throw conflict('Khoản thanh toán đã bị hủy', 'PAYMENT_ALREADY_VOIDED');
    const vouchers = [];
    for (const r of rows) {
      await query('UPDATE SupplierPayment SET voidedAt = NOW(), voidedBy = ?, voidReason = ? WHERE paymentId = ?', [actor.staffId, reason, r.paymentId], conn);
      await query('UPDATE ImportVoucher SET paidAmount = paidAmount - ? WHERE voucherId = ?', [r.amount, r.voucherId], conn);
      const [v] = await query('SELECT voucherId, voucherCode, totalAmount, paidAmount FROM ImportVoucher WHERE voucherId = ?', [r.voucherId], conn);
      vouchers.push({
        voucherId: v.voucherId,
        voucherCode: v.voucherCode,
        paidAmount: Number(v.paidAmount),
        owed: Number(v.totalAmount) - Number(v.paidAmount),
      });
      await audit(conn, {
        actorId: actor.accountId,
        action: 'VOID_PAY',
        entityType: 'IMPORT_VOUCHER',
        entityId: r.voucherId,
        oldValue: { paidAmount: Number(v.paidAmount) + Number(r.amount), paymentId: r.paymentId },
        newValue: { paidAmount: Number(v.paidAmount), batchId: r.batchId },
        reason,
      });
    }
    return { batchId: p.batchId, voided: rows.length, amount: rows.reduce((a, r) => a + Number(r.amount), 0), vouchers };
  });
}

export async function statement(supplierId, { from, to }) {
  const [s] = await query('SELECT supplierId, name FROM Supplier WHERE supplierId = ?', [supplierId]);
  if (!s) throw notFound('Không tìm thấy nhà cung cấp');
  const today = isoDateVN();
  const end = to ?? today;
  const start = from ?? `${end.slice(0, 8)}01`;
  if (start > end) throw unprocessable('Từ ngày phải trước hoặc bằng đến ngày', 'INVALID_RANGE');
  const [{ importSum }] = await query(
    `SELECT COALESCE(SUM(totalAmount), 0) AS importSum FROM ImportVoucher WHERE supplierId = ? AND status = 'CONFIRMED' AND importDate < ?`,
    [supplierId, start],
  );
  const [{ paidSum }] = await query(
    'SELECT COALESCE(SUM(amount), 0) AS paidSum FROM SupplierPayment WHERE supplierId = ? AND voidedAt IS NULL AND paidAt < ?',
    [supplierId, start],
  );
  const rows = await query(
    `SELECT v.importDate AS date, 'IMPORT' AS kind, v.voucherCode AS ref, v.voucherId, NULL AS paymentId, v.totalAmount AS increase, 0 AS decrease,
            NULL AS method, NULL AS reference, NULL AS note, v.createdAt AS at
       FROM ImportVoucher v WHERE v.supplierId = ? AND v.status = 'CONFIRMED' AND v.importDate BETWEEN ? AND ?
     UNION ALL
     SELECT p.paidAt, IF(p.returnId IS NULL, 'PAYMENT', 'RETURN_CREDIT'), v.voucherCode, p.voucherId, p.paymentId, 0, p.amount,
            p.method, p.reference, p.note, p.createdAt
       FROM SupplierPayment p JOIN ImportVoucher v ON v.voucherId = p.voucherId
      WHERE p.supplierId = ? AND p.voidedAt IS NULL AND p.paidAt BETWEEN ? AND ?
     ORDER BY date, at, ref`,
    [supplierId, start, end, supplierId, start, end],
  );
  const opening = toCents(importSum) - toCents(paidSum);
  let balance = opening,
    totalIncrease = 0,
    totalDecrease = 0;
  const entries = rows.map((r) => {
    const up = toCents(r.increase),
      down = toCents(r.decrease);
    balance += up - down;
    totalIncrease += up;
    totalDecrease += down;
    return {
      date: dateOnly(r.date),
      kind: r.kind,
      ref: r.ref,
      voucherId: r.voucherId,
      paymentId: r.paymentId,
      method: r.method,
      reference: r.reference,
      note: r.note,
      increase: up / 100,
      decrease: down / 100,
      balance: balance / 100,
    };
  });
  return {
    ...s,
    from: start,
    to: end,
    opening: opening / 100,
    totalIncrease: totalIncrease / 100,
    totalDecrease: totalDecrease / 100,
    closing: balance / 100,
    entries,
  };
}
