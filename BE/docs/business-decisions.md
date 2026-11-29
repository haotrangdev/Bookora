# Quyết định nghiệp vụ: giữ hay bỏ

Tiêu chí giữ một nghiệp vụ: tạo doanh thu hoặc thực hiện đơn, kiểm soát tiền hoặc kho, nghĩa vụ pháp lý, hoặc điều hành hằng ngày. Không thuộc nhóm nào thì bỏ.

## Đã bỏ

| Nghiệp vụ | Lý do |
| --- | --- |
| Kệ sách cá nhân, mục tiêu đọc (`reading`), yêu thích | Không phục vụ bán hàng; FE cũng bỏ mục yêu thích. Làm lại khi có đề xuất cá nhân hóa. Gợi ý sách vẫn dựa trên sách đã mua (online + quầy). |
| Thanh toán thử `/api/demo/pay`, tự giao `DEMO_AUTO`, cờ `demoPayment` | Không phải nghiệp vụ; là cửa đánh dấu đơn đã trả. Thay bằng gọi webhook SePay (`scripts/lib/http.js` hàm `pay`). |
| Bản tin `NewsletterSubscriber`, yêu cầu VAT `InvoiceRequest`, 3 tham số không ai đọc | Có bảng nhưng không có code dùng |

## Giữ, kèm mục đích

| Nghiệp vụ | Mục đích |
| --- | --- |
| Theo dõi tác giả/bộ sách (`follow`) | Báo ấn bản mới để khách quay lại mua |
| Đặt trước (`preorder`) | Ghi nhận nhu cầu sách hết hàng, làm căn cứ đặt NCC |
| Nhóm khách, báo giá (`customergroup`, `quotation`) | Bán sỉ cho tổ chức. Báo giá được chấp nhận lập được hóa đơn quầy bằng `quotationId` (giữ giá chốt); chưa tạo đơn online |
| Quà tặng, combo, khuyến mãi theo sách, mã giảm giá | Cơ chế bán hàng; hạn mức suất tính chung online và quầy |
| Nội dung (`content`) | Chính sách, thông tin người bán, đầu mối khiếu nại: bắt buộc theo luật |
| Hỗ trợ (`support`) | Tiếp nhận và theo dõi khiếu nại có hạn phản hồi |
| Đánh giá (`review`) | Chỉ khách đã nhận hàng online mới được đánh giá (người mua thật) |

## Báo cáo doanh thu khi có trả hàng

- **Doanh thu và lợi nhuận gộp** chỉ trừ tiền hàng đã hoàn (giá × số lượng trừ giảm giá phân bổ, làm tròn xuống). Số lượng (`units`) trong báo cáo theo thể loại/NXB cũng trừ số cuốn đã trả.
- **Chi phí trả hàng (`returnShipCost`)** gồm phí ship hoàn lại cho khách, tiền bồi hoàn ship gửi hàng về và phí vận đơn lấy hàng trả; trừ vào lợi nhuận ròng, không trừ vào doanh thu sách.
- **`shipSubsidy`** chỉ tính vận đơn chiều giao.
- Chỉ tính các khoản hoàn đã `REFUNDED`.

## Cố ý không làm

- **Điểm thưởng, hạng thành viên, giới thiệu bạn bè, ebook, đọc thử, yêu thích:** đã gỡ theo phản hồi FE (không cần thiết ở giai đoạn này). "Muốn đọc" nằm ở kệ sách phía FE; khi có đề xuất cá nhân hóa theo danh sách yêu thích mới làm lại.
- **Đánh giá cho khách mua ở quầy:** cần đổi `Review.orderId` và thêm liên kết hóa đơn quầy; lợi ích nhỏ so với chi phí. Khách vẫn đánh giá được khi mua online.
- **Hóa đơn VAT công ty, đóng sổ kỳ, nhiều kho:** ngoài phạm vi hiện tại, xem `business-checklist.md`.
- **Giữ `DiscountCodeUsage.phone` khi xóa tài khoản:** dùng chống lạm dụng mã giảm giá theo số điện thoại.
