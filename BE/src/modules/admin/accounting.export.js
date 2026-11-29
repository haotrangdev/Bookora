import ExcelJS from 'exceljs';
import { reportQuery as query } from '../../db.js';
import { revenueSummary } from './revenue.query.js';

const sheet = (wb, name, columns, rows) => {
  const ws = wb.addWorksheet(name);
  ws.columns = columns.map(([header, key, width]) => ({ header, key, width }));
  ws.getRow(1).font = { bold: true };
  rows.forEach((r) => ws.addRow(r));
};

export async function exportAccounting(range) {
  const rev = await revenueSummary({ groupBy: 'day', ...range });
  const debts = await query(
    `SELECT s.name, v.voucherCode, v.dueDate, v.totalAmount, v.paidAmount, v.totalAmount - v.paidAmount AS owed
       FROM ImportVoucher v JOIN Supplier s ON s.supplierId = v.supplierId
      WHERE v.status = 'CONFIRMED' AND v.totalAmount - v.paidAmount > 0 ORDER BY v.dueDate, s.name`,
  );
  const cod = await query(
    `SELECT refCode, receivedAt, codTotal, feeAmount, amount, amount - (codTotal - feeAmount) AS difference, shipmentCount
       FROM CodRemittance WHERE receivedAt >= ? AND receivedAt < ? ORDER BY receivedAt`,
    [rev.from, rev.to],
  );
  const wb = new ExcelJS.Workbook();
  sheet(
    wb,
    'Doanh thu',
    [
      ['Ngày', 'period', 14],
      ['Bán online', 'onlineSale', 16],
      ['Bán tại quầy', 'pos', 16],
      ['Tổng', 'total', 16],
    ],
    [...rev.rows, { period: 'Tổng', ...rev.totals }],
  );
  sheet(
    wb,
    'Công nợ NCC',
    [
      ['Nhà cung cấp', 'name', 28],
      ['Phiếu nhập', 'voucherCode', 20],
      ['Hạn thanh toán', 'dueDate', 16],
      ['Tổng tiền', 'totalAmount', 16],
      ['Đã trả', 'paidAmount', 16],
      ['Còn nợ', 'owed', 16],
    ],
    debts.map((d) => ({ ...d, totalAmount: Number(d.totalAmount), paidAmount: Number(d.paidAmount), owed: Number(d.owed) })),
  );
  sheet(
    wb,
    'COD GHN',
    [
      ['Mã đối soát', 'refCode', 22],
      ['Ngày nhận', 'receivedAt', 14],
      ['COD', 'codTotal', 16],
      ['Phí GHN', 'feeAmount', 14],
      ['Thực nhận', 'amount', 16],
      ['Chênh lệch', 'difference', 14],
      ['Số vận đơn', 'shipmentCount', 12],
    ],
    cod.map((c) => ({ ...c, codTotal: Number(c.codTotal), feeAmount: Number(c.feeAmount), amount: Number(c.amount), difference: Number(c.difference) })),
  );
  return wb.xlsx.writeBuffer();
}
