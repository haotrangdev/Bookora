import { config } from '../config.js';
import { AppError } from '../utils/errors.js';

export function sepayTransfer(amount, code) {
  const { bank, accountNo, accountName } = config.sepay;
  if (!bank || !accountNo) throw new AppError(503, 'SEPAY_NOT_CONFIGURED', 'Chưa cấu hình tài khoản nhận tiền SePay');
  const qs = new URLSearchParams({ acc: accountNo, bank, amount: String(amount), des: code });
  return { amount, bank, accountNo, accountName, content: code, qrUrl: `https://qr.sepay.vn/img?${qs}` };
}
