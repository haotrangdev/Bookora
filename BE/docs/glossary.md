# Thuật ngữ

## Sách và kho

| Thuật ngữ | Nghĩa |
| --- | --- |
| `Work` (tác phẩm) | Một đầu sách về mặt nội dung. Tác giả, thể loại, thẻ gắn vào `Work`. |
| `Edition` (ấn bản) | Một bản cụ thể của `Work` (bìa mềm, bìa cứng, sách cũ, ISBN riêng). Giá, tồn kho, đơn hàng đều gắn vào `Edition`. |
| `Inventory.qtyOnHand` | Số cuốn thực tế đang có trong kho. |
| `Inventory.qtyReserved` | Số cuốn đã giữ cho đơn chưa giao. Có thể bán = `qtyOnHand − qtyReserved`. |
| `ImportVoucher` | Phiếu nhập kho. Không liên quan đến mã giảm giá. |
| `StockIssue` | Phiếu xuất kho thủ công (hủy, dùng nội bộ, tặng, mẫu khuyến mãi). |
| `StockTake` | Phiếu kiểm kê. `movedSince` là số biến động sau lúc đếm; `expectedAtCount` là tồn dự kiến tại lúc đếm (tồn hiện tại trừ `movedSince`). |
| `OFF_HAND_MOVEMENTS` | Loại biến động không làm đổi tồn thực tế, bị bỏ khi tính `movedSince`. |

## Bán hàng và giảm giá

| Thuật ngữ | Nghĩa |
| --- | --- |
| `Promotion` | Khuyến mãi theo sách, theo danh mục hoặc NXB, tự áp dụng, không cần nhập mã. |
| `DiscountCode` | Mã giảm giá khách nhập (PERCENT, FIXED, FREESHIP). |
| `Bundle` | Combo nhiều sách bán chung một giá. |
| `Gift` | Quà tặng kèm khi đơn đạt điều kiện. |
| `Orders` | Bảng đơn hàng (số nhiều vì `Order` là từ khóa SQL). |
| `fulfillment` | `SHIP` giao tận nơi, `PICKUP` nhận tại quầy. |
| `COD_COLLECTED` | Shipper đã thu tiền mặt. Tiền về cửa hàng sau khi GHN đối soát (`/cod/remittances`). |
| `AWAITING_TRANSFER` | Hoàn tiền đã duyệt, chờ nhân viên chuyển khoản cho khách. |

## Trạng thái hay nhầm

| Trạng thái | Nghĩa |
| --- | --- |
| `EXPIRED` (đơn) | Quá hạn thanh toán, tự hủy. |
| `EXPIRED` (đổi trả) | Đã duyệt nhưng khách không gửi hàng về đúng hạn. |
| `RETURNED` | Đơn bị hoàn về, hàng đang trên đường hoặc chưa nhận. |
| `RETURNED_TO_WAREHOUSE` | Kho đã nhận hàng hoàn và kiểm. |
| `REJECTED` (đổi trả) | Bị từ chối; khách được gửi yêu cầu mới. |

## Tài khoản

| Thuật ngữ | Nghĩa |
| --- | --- |
| `Account` | Thông tin đăng nhập, dùng chung cho khách và nhân viên. |
| `Customer`, `Staff` | Hồ sơ gắn với `Account` theo vai trò. |
| `GUEST` | Trạng thái `Account` của khách đặt hàng không đăng ký; có thể nâng thành tài khoản thường qua liên kết email. |
| `finance.replay` | Quyền chỉ admin: phát lại giao dịch SePay còn thiếu, đánh dấu đơn đã thanh toán. |
