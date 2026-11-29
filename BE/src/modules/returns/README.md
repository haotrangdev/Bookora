# returns

đổi trả sách giấy lỗi/giao sai sau khi giao: khách yêu cầu, nhân viên duyệt/từ chối/nhận hàng → khoản hoàn `RETURN`, hàng chờ kiểm; tự duyệt theo quy tắc `RETURN_AUTO*` (mặc định tắt, ghi `AuditLog` hệ thống)

## File chính

`returns.service.js`, `returns.pickup.js` (vận đơn GHN `RETURN_PICKUP` lấy sách từ khách về kho khi `RETURN_PICKUP_ENABLED=1`, lý do lỗi của shop, shop chịu phí; kho nhận `GHN_RETURN_TO_*`; job `return-pickups-retry`)
