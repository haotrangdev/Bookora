import ExcelJS from 'exceljs';
import { query, withTx } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { decryptText } from '../../utils/security.js';
import { removeAccents } from '../../utils/text.js';
import { applyComplete } from './refund.service.js';
import { REFUND_STATUS } from '../../constants.js';

const COLUMNS = [
  ['STT', 'no', 6],
  ['Tên người nhận', 'accountHolderName', 28],
  ['Số tài khoản', 'accountNumber', 20],
  ['Ngân hàng', 'bankName', 24],
  ['Số tiền', 'amount', 16],
  ['Nội dung chuyển khoản', 'content', 28],
  ['Mã hoàn tiền', 'refundCode', 18],
  ['refundId', 'refundId', 38],
];

export async function exportBatch(actor) {
  const rows = await query(
    `SELECT refundId, refundCode, amount, bankName, accountHolderName, accountNumberEnc FROM Refund
      WHERE status = 'AWAITING_TRANSFER' AND method = 'BANK_TRANSFER' AND accountNumberEnc IS NOT NULL ORDER BY createdAt, refundId`,
  );
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Hoàn tiền');
  ws.columns = COLUMNS.map(([header, key, width]) => ({ header, key, width }));
  ws.getRow(1).font = { bold: true };
  rows.forEach((r, i) =>
    ws.addRow({
      no: i + 1,
      accountHolderName: removeAccents(r.accountHolderName ?? '').toUpperCase(),
      accountNumber: decryptText(r.accountNumberEnc),
      bankName: removeAccents(r.bankName ?? ''),
      amount: Number(r.amount),
      content: `HOAN TIEN ${r.refundCode}`,
      refundCode: r.refundCode,
      refundId: r.refundId,
    }),
  );
  ws.getColumn('accountNumber').numFmt = '@';
  await audit(undefined, {
    actorId: actor.accountId,
    action: 'REFUND_BATCH_EXPORT',
    entityType: 'REFUND',
    newValue: { count: rows.length, refundIds: rows.map((r) => r.refundId) },
  });
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function confirmBatch(actor, items) {
  return withTx(async (conn) => {
    const done = [],
      skipped = [];
    for (const { refundId, bankTxnRef } of items) {
      const [r] = await query('SELECT status, accountNumberEnc FROM Refund WHERE refundId = ? FOR UPDATE', [refundId], conn);
      if (!r || r.status === REFUND_STATUS.REFUNDED) {
        skipped.push({ refundId, reason: r ? 'ALREADY_DONE' : 'NOT_FOUND' });
        continue;
      }
      if (!r.accountNumberEnc) {
        skipped.push({ refundId, reason: 'NO_ACCOUNT' });
        continue;
      }
      await applyComplete(conn, actor, refundId, { bankTxnRef, note: 'Chuyển khoản theo lô' });
      done.push(refundId);
    }
    await audit(conn, {
      actorId: actor.accountId,
      action: 'REFUND_BATCH_CONFIRM',
      entityType: 'REFUND',
      newValue: { done: done.length, skipped: skipped.length },
    });
    return { confirmed: done.length, skipped };
  });
}
