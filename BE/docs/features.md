# Tính năng (BE)

> Tài liệu tham chiếu — chỉ đọc khi làm đúng tính năng liên quan.
> FE nằm ở `../FE`; SEO (meta, JSON-LD, sitemap, robots) và làm sạch HTML khi hiển thị là việc của FE.

## Cấu hình `.env` theo tính năng

| Chức năng      | Biến                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------- |
| Google         | `GOOGLE_CLIENT_ID`; thêm `http://localhost:3000` vào "Authorized JavaScript origins"                          |
| Facebook       | `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET`; tài khoản có thể chỉ đăng nhập bằng Facebook (`Account.facebookId`) |
| Email xác thực | để trống `SMTP_*` thì email in ra console backend (`[mail:dev]`)                                              |

## Hoàn tiền & ngoại lệ

- Khách: `GET /api/refunds` (khoản hoàn của mình), `PUT /api/refunds/:id/account` `{ bankName, accountNumber (6–20 số), accountHolderName }` khi chưa hoàn tất; số tài khoản lưu mã hóa AES-GCM (khóa `DATA_ENC_KEY`, trống thì dùng `JWT_SECRET`), chỉ trả lại 4 số cuối.
- Admin: `GET /api/admin/refunds` có `hasAccount`; `GET /api/admin/refunds/:id` trả đủ số tài khoản để chuyển khoản (mỗi lần xem ghi `AuditLog` `REFUND_VIEW_ACCOUNT`); `POST …/complete` như cũ.
- Ngoại lệ (`ExceptionItem`): `GET /api/admin/exceptions?status&type&page` (có cờ `overdue` khi quá `dueAt`), `POST /api/admin/exceptions/:id/resolve` `{ resolution }`; job `exception-autoclose` (1 giờ) đóng `AUTO_RESOLVED` khi quá `autoCloseAt`.

## Đổi trả sau giao (module `returns`)

- Chỉ sách giấy lỗi / giao sai (`reason` `DEFECT|WRONG_ITEM`). Khách `POST /api/returns` `{ orderId, reason, imageUrls? (1–5 URL) }` khi đơn `COMPLETED`, đã thanh toán (hoặc COD đã thu), trong `RETURN_WINDOW_DAYS` ngày kể từ khi giao; mỗi đơn một yêu cầu (`RETURN_EXISTS`). `GET /api/returns` xem yêu cầu của mình.
- Nhân viên (`/api/staff/returns`): `GET /` (lọc `status`), `GET /:id`, `POST /:id/approve` (đặt hạn gửi hàng `RETURN_SHIP_BACK_DAYS` ngày, email khách), `POST /:id/reject` `{ note }`, `POST /:id/receive` `{ note? }` khi đã nhận sách về.
- Đổi trả từng dòng: `POST /api/returns` nhận thêm `items: [{ orderItemId, quantity }]` (`orderItemId` có trong chi tiết đơn; bỏ trống = trả cả đơn; sai hoặc vượt số lượng mua => `400 RETURN_BAD_ITEMS`). Trả một phần: `receive` chỉ nhập "chờ kiểm" đúng các dòng trả, hoàn `đơn giá × SL − giảm giá phân bổ theo SL` (không hoàn phí ship), thu hồi điểm tích theo tỷ lệ phần hoàn, đơn vẫn `COMPLETED`/`PAID`, doanh thu trừ phần đã hoàn, không trả lượt mã/điểm đã dùng. Phản hồi `receive` có `partial`. Mỗi đơn vẫn một yêu cầu.
- `receive`: hàng vào "chờ kiểm" (`StockMovement RETURN_TO_WAREHOUSE`), đơn → `RETURNED_TO_WAREHOUSE` + `REFUND_PENDING`, thu hồi điểm và trả lượt mã, tạo `Refund` nguồn `RETURN` hoàn **toàn bộ đơn** (gồm phí ship; đơn COD hoàn theo `totalAmount`).
- **Chính sách phí (mọi lý do đổi trả đều do lỗi cửa hàng nên cửa hàng chịu):** (1) phí ship chiều đi hoàn theo tỷ lệ số lượng trả / tổng số lượng đơn (`shippingRefund`: trả hết = hoàn đủ, trả một phần = hoàn phần tương ứng, làm tròn xuống) cộng vào khoản `RETURN`; (2) phí khách trả để gửi sách về: nhân viên nhập `shipBackFee` (theo biên lai/phiếu gửi) ở `POST /api/staff/returns/:id/receive` `{ note?, shipBackFee? }`, hoàn tối đa `RETURN_SHIP_BACK_REFUND_MAX` (mặc định 50.000đ) thành khoản `Refund` riêng nguồn `RETURN_SHIPBACK` (không tính vào doanh thu bị trả); phản hồi có `shipBackRefund`. Đây là quyết định nghiệp vụ mặc định, đối chiếu với tư vấn pháp lý về bảo vệ người tiêu dùng trước khi mở bán. Khách nhập tài khoản nhận tiền qua `PUT /api/refunds/:id/account`.
- Đổi sách: `POST /api/returns` nhận thêm `resolution: REFUND|EXCHANGE` (mặc định `REFUND`). Với `EXCHANGE`, `POST /api/staff/returns/:id/receive` đưa sách lỗi vào chờ kiểm, không hoàn tiền (chỉ hoàn phí gửi về nếu có) và tạo đơn thay thế 0đ cùng địa chỉ/khách, giữ hàng, tự tạo vận đơn GHN không COD; trả về `exchangeOrderId`, `exchangeOrderCode`. Không đủ hàng thì 409 `EXCHANGE_OUT_OF_STOCK` và yêu cầu giữ `APPROVED`; nhân viên có thể truyền `resolution: REFUND` khi nhận để hoàn tiền thay thế.
- Job `returns-expire` (1 giờ): yêu cầu đã duyệt quá hạn gửi hàng → `EXPIRED`. Đơn đổi trả không bị tính vào giới hạn "COD hoàn về" (`COD_DISABLE_RETURNED_COUNT`). Khách gửi sách về tự lo, chưa tạo vận đơn GHN chiều về.

## Đối soát tiền COD với GHN (module `reconcile`, ADMIN)

- Vận đơn COD giao xong (`DELIVERED`) mà GHN chưa chuyển tiền về nằm trong `GET /api/admin/reconcile/cod/outstanding`: số vận đơn, tổng tiền, ngày giao cũ nhất, phần quá `COD_REMIT_WARN_DAYS` (10, 0 = tắt) và danh sách từng vận đơn kèm số ngày chờ.
- Khi GHN chuyển tiền, nhập theo bảng đối soát của GHN: `POST /api/admin/reconcile/cod/remittances` `{ refCode, receivedAt, amount (thực nhận), feeAmount? (phí GHN trừ), ghnOrderCodes[], note? }`. Hệ thống tính `COD − phí` so với `amount`; lệch thì tạo ngoại lệ `GHN_RECONCILE_COD`. Mã đối soát trùng (`COD_REMIT_EXISTS`) hoặc vận đơn không hợp lệ/đã đối soát (`COD_REMIT_INVALID_SHIPMENTS`) thì từ chối cả đợt. `GET .../cod/remittances` xem lịch sử.
- `GET /api/admin/todo` có nhóm `codOverdue` (COD giao quá `COD_REMIT_WARN_DAYS` ngày mà GHN chưa chuyển về).

## Bán tại quầy (POS)

Nhân viên lấy sách ở cửa hàng phải ghi hóa đơn để tồn kho tự trừ (STAFF/ADMIN, `/api/staff/pos`):

- `GET /lookup?isbn=` quét mã: giá, tồn khả dụng, hàng đang về (`incoming`: đặt NCC chưa nhận, phiếu nhập nháp, chờ kiểm).
- `POST /sales` `{ paymentMethod: CASH|TRANSFER|CARD, customerId?, note?, lines: [{ isbn|editionId, quantity }] }`: trừ `qtyOnHand` ngay, ghi `StockMovement` loại `SALE` (`referenceType = POS_SALE`). Chặn khi vượt **tồn khả dụng** (đã trừ phần giữ cho đơn online) bằng `409 INSUFFICIENT_STOCK` kèm `available` và `incoming`; cả hóa đơn hoàn tác nếu một dòng lỗi. Ebook không bán ở quầy.
- `GET /sales`, `GET /sales/:saleId`, `POST /sales/:saleId/void` (cần lý do; cộng tồn lại đúng một lần, ghi `RETURN`). Hóa đơn thuộc ca đã chốt không hủy được (`409 SHIFT_CLOSED`).
- Chốt ca: phải mở ca trước khi bán (`422 SHIFT_NOT_OPEN`), mỗi nhân viên một ca mở (`409 SHIFT_ALREADY_OPEN`), hóa đơn gắn `PosSale.shiftId`. `POST /shifts/open` `{ openingCash, note? }`, `GET /shifts/current` (tiền dự kiến = đầu ca + tiền mặt các hóa đơn `COMPLETED`; chuyển khoản/thẻ tách riêng), `POST /shifts/close` `{ countedCash, note? }` (lưu `expectedCash`, `countedCash`, `difference` = đếm − dự kiến, âm là thiếu), `GET /shifts`, `GET /shifts/:shiftId` (nhân viên chỉ xem ca của mình, ADMIN xem tất cả). Báo cáo `GET /api/admin/pos/shift-report?from&to` (ADMIN): thiếu/thừa theo từng thu ngân, doanh số theo hình thức thanh toán của các ca đã chốt.

Xuất nội bộ / hư hỏng vẫn dùng kiểm kê (`ADJUST`/`DAMAGE`).

## Gợi ý sách (`catalog/recommend.query.js`)

- `GET /api/books/recommendations?limit=10` (đăng nhập tùy chọn): hồ sơ sở thích từ sách đã mua (đơn hoàn tất, quầy). Mỗi sách ON_SALE chưa biết được chấm = tổng điểm thể loại trùng + 2 × tổng điểm tác giả trùng; chỉ giữ điểm > 0. Thiếu thì bù bằng sách bán chạy 90 ngày (loại sách đã biết). Khách vãng lai/chưa có lịch sử nhận toàn sách bán chạy. Trả `{ personalized, items: [{ workId, title, price, coverImageUrl }] }`.

## So sánh lựa chọn (công khai)

`GET /api/books/:workId/options` trả mỗi ấn bản: định dạng, giá, `buy` (còn hàng, ước tính nhận hàng). Ước tính giao sách giấy lấy từ tham số `ETA_PAPER_DAYS` (ít nhất,nhiều nhất). `GET /api/books/:workId/editions` so sánh NXB, dịch giả, năm in, số trang, giá giữa các ấn bản. Có cả dịch giả: mỗi ấn bản có nhiều dịch giả theo thứ tự (`EditionTranslator`, dùng chung bảng `Author` cho người; nhập `translators: [tên…]` khi tạo ấn bản hoặc sửa qua `PATCH /api/admin/editions/:id/details`, `[]` là xóa hết; bản cũ kế thừa từ bản gốc). Một tác phẩm có nhiều bản dịch khác nhau thì mỗi bản dịch là một ấn bản riêng. Lọc `GET /api/books?translator=<tên>` và facet `translators` tính theo từng người.

## Job chạy nhiều instance

Mỗi job lấy khóa `GET_LOCK` theo tên trước khi chạy; instance không lấy được khóa bỏ qua lượt đó. Không cần Redis.

## Trả hàng nhà cung cấp

`POST /api/supplier-returns` `{ supplierId, voucherId?, reason, lines[{ editionId|isbn, quantity, unitCost? }] }` tạo phiếu nháp; `unitCost` mặc định là giá vốn hiện tại. `POST /api/supplier-returns/:returnId/confirm` trừ `qtyOnHand` (chỉ phần khả dụng, không đụng số đang giữ cho đơn; thiếu thì `409 INSUFFICIENT_STOCK`), ghi `StockMovement` `SUPPLIER_RETURN`, rồi trừ công nợ bằng các dòng `SupplierPayment` có `returnId`: vào `voucherId` nếu chỉ định, không thì lần lượt các phiếu nhập còn nợ theo hạn trả cũ nhất. Phần vượt tổng nợ lưu ở `refundDue` (NCC phải hoàn lại). Giá vốn bình quân không đổi. Hủy chỉ áp dụng cho phiếu nháp. `GET /api/supplier-returns` (lọc `status`, `supplierId`) và `GET /api/supplier-returns/:returnId` (kèm các khoản trừ nợ).

## Đặt trước sách hết hàng / sắp về

Khách đã đăng nhập `POST /api/preorders` `{ editionId, quantity }` (chỉ sách giấy đang bán và đang hết hàng; còn hàng thì `409 IN_STOCK`; tối đa `PREORDER_MAX_QTY` cuốn mỗi lượt, `PREORDER_MAX_ACTIVE` đăng ký cùng lúc). Đăng ký lại cùng ấn bản chỉ đổi số lượng. `GET /api/preorders` trả trạng thái và vị trí hàng đợi; `DELETE /api/preorders/:id` hủy. Job `preorder-notify` (10 phút): đặt trước bị đặt mua thì chuyển `FULFILLED`, quá hạn ưu tiên thì `EXPIRED`, rồi báo email theo thứ tự đăng ký tới khi hết số lượng có thể bán (đã trừ phần đang giữ ưu tiên; gặp người cần nhiều hơn số còn lại thì dừng, giữ đúng thứ tự). Đặt trước **không giữ cứng hàng và không thu tiền**; người được báo có `PREORDER_PRIORITY_HOURS` giờ để đặt mua. Admin đặt ngày dự kiến bằng `PATCH /api/admin/editions/:id/details` `{ expectedAt: 'YYYY-MM-DD' | null }`; `GET /api/books/:workId/options` có `buy.preorder` và `buy.expectedAt`. Tắt cả tính năng bằng `PREORDER_ENABLED=0`.

## Bổ sung: freeship theo vùng, cờ rủi ro, nhắc đánh giá

- Freeship theo vùng: `FREE_SHIPPING_THRESHOLD_URBAN` (đồng, `0` = tắt) là ngưỡng riêng cho địa chỉ ở TP.HCM và Hà Nội; hạng thành viên chỉ được làm ngưỡng thấp hơn (`quote.service.js`, `pickFreeShipThreshold`).
- Cờ rủi ro `Customer.riskFlag`: job `risk-review` (mỗi giờ, `RISK_AUTO`) tự gắn khi khách có từ `COD_DISABLE_RETURNED_COUNT` đơn COD hoàn về hoặc từ `RISK_RETURN_REQUESTS_90D` yêu cầu đổi trả không bị từ chối trong 90 ngày; ghi `AuditLog` hệ thống. Nhân viên đặt/gỡ tay bằng `PUT /api/admin/customers/:customerId/risk` (quyền `account.lock`, bắt buộc lý do); gỡ xong job chỉ tính sự kiện sau `riskReviewedAt`. `RISK_BLOCK_COD=1` chặn COD với khách có cờ. Danh sách khách lọc `?risk=1`.
- Nhắc đánh giá: job `review-remind` gửi email một lần cho mỗi đơn sau `REVIEW_REMIND_DAYS` ngày kể từ khi giao, chỉ liệt kê cuốn chưa đánh giá, bỏ qua đơn có đổi trả và đơn quá hạn đánh giá (`Orders.reviewRemindedAt`).

## ISBN-10 (T76)

Mọi nơi nhận ISBN đều chấp nhận ISBN-10 hợp lệ (có thể có `X`, dấu gạch) và đổi sang ISBN-13 trước khi tra hoặc lưu; chi tiết sách và so sánh ấn bản trả thêm `isbn10`. Gõ dở khi tìm kiếm vẫn là `LIKE`.

## Hạn mức & chặn theo tham số (mặc định đã nới cho khách tổ chức)

- COD: `COD_LIMIT` 2 triệu; khách thuộc nhóm sỉ/tổ chức dùng `GROUP_COD_LIMIT` (10 triệu); vãng lai `GUEST_COD_MAX_AMOUNT` (1 triệu). Vượt thì chỉ thanh toán trước.
- Vãng lai theo SĐT: `GUEST_OPEN_ORDERS_MAX` = 5 đơn chưa hoàn tất, `GUEST_ORDER_PER_DAY_PHONE` = 10 đơn/24 giờ. Trường học/đại lý nên có tài khoản và nhóm khách.
- Đặt trước: `PREORDER_MAX_ACTIVE` = 10 đăng ký, `PREORDER_MAX_QTY` = 20 cuốn mỗi lượt.
- Giỏ hàng: `CART_MAX_QTY_PER_LINE` = 100000 (coi như không giới hạn, chỉ bị chặn bởi tồn kho).
- Đổi trả vì đổi ý: bật (`RETURN_CHANGED_MIND_ENABLED` = 1), 7 ngày, khách chịu phí ship.
- Chiết khấu nhóm khách: trần `GROUP_DISCOUNT_MAX_PERCENT` (mặc định 50, chỉnh được); giá bán vẫn không thấp hơn giá vốn.
- Hóa đơn VAT: MST 10 số, 10 số-3 số chi nhánh, hoặc 12 số (CCCD, MST cá nhân).
- Giảm giá tay POS 10%, đổi trả 7 ngày, chuyển khoản hết hạn 30 phút: giữ nguyên (hợp lý với nghiệp vụ).
