# exception

hàng đợi ngoại lệ (GHN thất lạc/hủy, giao dịch SePay lạ): admin xem/xử lý, job tự đóng quá hạn; giao dịch SePay lạ: `GET :id/candidates` (đơn `PENDING_PAYMENT` đúng số tiền trong 24h trước), `POST :id/assign` (chạy lại luồng xác nhận thanh toán), `POST :id/refund` (Refund `UNKNOWN_TXN`)

## Tạo ngoại lệ

Mọi module tạo ngoại lệ qua `raiseException(conn, { type, refType, refId, detail, level?, skipIfOpen?, ignoreDuplicate? })` trong `src/lib/exception.js`; hạn xử lý/tự đóng (3/30 ngày, ticket 1 ngày, hàng hoàn chờ xác nhận 365 ngày) khai báo một chỗ ở đó. Không `INSERT INTO ExceptionItem` trực tiếp.

## File chính

`exception.service.js`, `exception.query.js`
