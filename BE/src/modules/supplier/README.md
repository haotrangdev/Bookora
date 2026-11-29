# supplier

nhà cung cấp, công nợ NCC (`supplier.debt.js`: `ImportVoucher.paidAmount`/`dueDate`, `SupplierPayment`, `POST :id/payments`, `GET /debts`, `GET :id/debts`, job `supplier-debt-remind` gửi `OWNER_EMAIL`)

## Sổ công nợ (`supplier.ledger.js`)

- `POST :id/payments`: có `voucherId` thì trả đúng phiếu, bỏ `voucherId` thì trả gộp, phân bổ phiếu hạn trả cũ nhất trước (chỉ phiếu nhập không sau ngày chi); vượt tổng nợ `422 PAYMENT_EXCEEDS_DEBT` kèm `details.owed`. Ghi `method` (`CASH`|`BANK_TRANSFER`), `reference` (mã giao dịch ngân hàng), `batchId` chung cho một lần trả. Ngày chi không ở tương lai (`PAID_IN_FUTURE`), không trước ngày nhập (`PAID_BEFORE_IMPORT`).
- `POST :id/payments/:paymentId/void { reason }` (quyền `supplier.pay`): hủy cả đợt trả nhầm, hoàn `paidAmount`, giữ dòng cũ với `voidedAt`/`voidReason`, audit `VOID_PAY`. Khoản trừ nợ do trả hàng NCC (`returnId`) không hủy ở đây (`PAYMENT_FROM_RETURN`).
- `GET :id/statement?from=&to=` (quyền `supplier.read`): sao kê đối chiếu với NCC, số dư đầu kỳ, từng dòng `IMPORT` (tăng) / `PAYMENT` / `RETURN_CREDIT` (giảm) kèm số dư chạy, số dư cuối; bỏ khoản đã hủy; mặc định từ đầu tháng đến hôm nay.

## File chính

`supplier.service.js`
