# refund

hoàn tiền (hủy đơn), khách nhập tài khoản nhận tiền (mã hóa), admin xem + đánh dấu đã chuyển khoản, xuất file lô `GET /api/admin/refunds/batch.xlsx` + xác nhận lô `POST batch/confirm` (`refund.batch.js`)

## File chính

`refund.service.js`, `amount.js`

File lô bỏ dấu tên người nhận (in hoa) và tên ngân hàng để nhập thẳng vào mẫu chuyển lô của ngân hàng; `POST batch/confirm` bỏ qua khoản chưa có tài khoản nhận (`NO_ACCOUNT`) thay vì đánh dấu đã chuyển.
