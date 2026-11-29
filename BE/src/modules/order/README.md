# order

báo giá checkout, tạo/hủy/hết hạn đơn, tra cứu, email đơn; khách vãng lai (bắt buộc xác nhận SĐT bằng OTP trước khi đặt: `POST /api/guest/phone/otp` → `/phone/verify` → `phoneToken` gửi kèm `POST /api/guest/orders`, tắt bằng `GUEST_PHONE_OTP_REQUIRED`; chống spam/bom hàng: Turnstile, giới hạn IP/SĐT, tối đa `GUEST_OPEN_ORDERS_MAX` đơn chưa hoàn tất mỗi SĐT, COD chỉ nhận bằng SĐT đã xác nhận, COD tự khóa khi từng hoàn hàng; giỏ cookie `cart_sid`, địa chỉ nhập tay lưu snapshot, tra cứu/hủy/xem QR bằng token HMAC `GUEST_ORDER_TOKEN_DAYS` hoặc OTP SMS/email, chống lạm dụng: giới hạn IP/SĐT, Turnstile, hạn mức COD riêng; mọi giới hạn tắt được bằng tham số `GUEST_*`, `0` = tắt)

## File chính

- `quote.service.js` (`fulfillment: PICKUP` = nhận tại quầy)
- `order.service.js` (`updateShippingAddress`: sửa địa chỉ trước đóng gói)
- `allocate.js` (chia giảm giá theo dòng → `OrderItem.discountAllocated`)
- `order.query.js`
- `order.notify.js`
- `guest.service.js`/`guest.routes.js`/`guest.token.js` (khách vãng lai đặt sách giấy `/api/guest/*`)
