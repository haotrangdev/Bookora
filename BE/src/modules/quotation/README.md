# quotation

báo giá khách sỉ/tổ chức `/api/staff/quotations` (quyền `quote.manage`): giá nhóm khách hoặc giá chốt từng dòng (không dưới giá vốn), hiệu lực, gửi email, phản hồi, xuất Excel

## File chính

`quotation.service.js`, `quotation.query.js`

Báo giá `ACCEPTED` còn hiệu lực lập được hóa đơn quầy: `POST /api/staff/pos/sales` với `quotationId` (thay cho `lines`). Giữ giá chốt từng dòng, không áp combo hay giảm tay, mỗi báo giá một hóa đơn (`Quotation.convertedSaleId`); hủy hóa đơn thì báo giá lập lại được.
