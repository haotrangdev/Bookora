# inventory

- phiếu nhập (`voucher`): xác nhận kiểm lại NCC còn hoạt động (`SUPPLIER_INACTIVE`) và PO còn mở (khóa dòng PO `FOR UPDATE`); sửa nháp kiểm PO cả khi chỉ đổi `purchaseOrderId`
- điều chỉnh giá nhập (`POST /import-vouchers/:id/cost-adjustments`, `inventory.cost`): ngoài giá vốn còn đổi `ImportVoucher.totalAmount` (công nợ) theo chênh lệch × số cuốn chưa trả NCC và `StockLot.unitCost`; tổng mới thấp hơn số đã trả thì chặn (`ADJUST_BELOW_PAID`)
- liên kết chứng từ: `GET /purchase-orders/:id` trả `vouchers` (phiếu nhập gắn vào), `GET /import-vouchers/:id` trả `purchaseOrderId`/`poCode` và `supplierReturns`, `GET /inventory/:id/movements` trả `referenceCode` (mã phiếu nhập, trả NCC, xuất kho, kiểm kê, đơn hàng, hóa đơn quầy) cùng `referenceType/referenceId`
- đặt hàng NCC (`purchaseOrder`): hủy PO và job tự đóng PO bị chặn khi còn phiếu nhập nháp gắn vào (`PO_HAS_DRAFT_VOUCHERS`, báo mã phiếu)
- trả hàng NCC (`supplierReturn.*`: nháp → xác nhận trừ tồn + trừ công nợ, `/api/supplier-returns`; có `voucherId` thì dòng trả phải thuộc phiếu đó và đơn giá mặc định lấy từ phiếu (đã tính điều chỉnh gần nhất; không có thì giá vốn bình quân), không vượt số nhận trừ số đã trả (`INVALID_RETURN_LINES`) và trừ đúng lô của phiếu; phần NCC phải hoàn (`refundDue`) ghi nhận từng đợt qua `POST :id/refunds` (`supplier.pay`, `SupplierRefund`, `refundedAmount`, không vượt `REFUND_EXCEEDS_DUE`))
- xuất kho thủ công (`stockIssue.*`, `/api/stock-issues`: loại `DISPOSAL|INTERNAL|GIFT|PROMO` + lý do `reasonCode` để báo cáo `GET /report`; dòng hàng theo `isbn` hoặc `editionId`; `confirm: true` (mặc định) xuất ngay (khi bật `STOCK_ISSUE_REQUIRE_APPROVAL` thì phiếu luôn lưu nháp, người khác có `inventory.approve` xác nhận qua `POST :id/confirm`, người tạo không tự xác nhận `SELF_APPROVAL`, ADMIN được miễn), `false` lưu nháp rồi `POST :id/confirm`; trừ tồn khả dụng, ghi `StockMovement.ISSUE`, chốt giá vốn lúc xuất)
- vị trí trong kho (`location.*`, `/api/locations`; cửa hàng chỉ có một kho nên không có bảng/route kho: `Location` (mã duy nhất, khu/kệ/ô; ngừng sử dụng chỉ khi hết hàng, `LOCATION_NOT_EMPTY`; vị trí ngừng không nhận hàng, `LOCATION_INACTIVE`) → `LocationStock`; `Inventory.qtyOnHand` vẫn là tổng, chưa xếp = tồn − tổng đã xếp; xếp/chuyển `POST /locations/transfers`; dòng nhập/xuất/kiểm kê nhận `locationId|locationCode`, nhập thẳng `confirm: true` ở `POST /import-vouchers`; trừ tồn không chọn vị trí (bán, POS, trả NCC) do trigger DB tự trừ: phần chưa xếp trước, rồi ô ít hàng nhất)
- lô hàng (`lot.*`, `/api/lots`: xác nhận phiếu nhập tạo `StockLot` theo dòng, mã lô `lotCode` (mặc định = mã phiếu) nhập ở dòng phiếu; truy vết lô → NCC → phiếu nhập; tồn giảm do bất kỳ luồng nào thì trigger DB trừ lô nhập trước (FIFO); phần tồn chưa gắn lô = `qtyNoLot` ở `GET /inventory/:id`; lọc `status=OPEN|DEPLETED`)
- kiểm hàng hoàn (`POST /inventory/:id/inspections`): phần tốt ghi `RESTORE`, phần hỏng ghi `WRITE_OFF` (quantity âm, `qtyAfter` giữ nguyên tồn), cùng `referenceType=INSPECTION`, `referenceId=inspectionId` trả về trong response; `WRITE_OFF` và `RETURN_TO_WAREHOUSE` không tính vào chênh lệch kiểm kê (`OFF_HAND_MOVEMENTS`)
- điều chỉnh tồn lẻ (`POST /inventory/adjustments`, `countedAt` tính lại theo thời điểm đếm; bị chặn với sách đang nằm trong phiên kiểm kê mở: `EDITION_IN_STOCKTAKE`)
- phiên kiểm kê (`stocktake.*`, `/api/stocktakes`): `COUNTING` → `SUBMITTED` → `APPROVED` (hoặc `CANCELLED`)
  - chốt: `POST /` chụp tồn sổ sách (`systemQty`, `snapshotAt`) cho toàn bộ sách còn tồn, hoặc `lines` (isbn/editionId); một sách chỉ nằm trong một phiên mở
  - đếm: `PUT /:id/counts` (`countedQty`, `countedAt`, `type` ADJUST|DAMAGE, vị trí); sách ngoài danh sách tự thêm dòng; chưa đổi tồn
  - đối chiếu: `GET /:id` (tổng hợp thừa/thiếu theo SL và giá trị vốn), `GET /:id/lines?filter=uncounted|variance|problem`; chênh lệch = số đếm − (tồn hiện tại − biến động sau `countedAt`)
  - nộp: `POST /:id/submit` (còn dòng chưa đếm thì `UNCOUNTED_LINES`, `skipUncounted: true` để bỏ các dòng đó)
  - duyệt (`inventory.approve`): `POST /:id/approve` điều chỉnh tồn một lần qua `applyCounts` (ghi `StockMovement` `referenceType=STOCK_TAKE`, `referenceId=stockTakeId`; vi phạm `NEGATIVE_AFTER`/`BELOW_RESERVED`/`DAMAGE_INCREASE` thì cả phiếu bị từ chối `ADJUST_REJECTED`); người nộp không tự duyệt (`SELF_APPROVAL`, ADMIN được miễn)
  - trả lại: `POST /:id/reject` (`reason`, `recountEditionIds` xóa số đếm các dòng cần đếm lại) → về `COUNTING`; hủy: `POST /:id/cancel`
  - đếm theo tổng tồn của ấn bản, vị trí chỉ dùng để ghi nhận phần chênh lệch
- giá vốn thuần + dự báo nhập hàng (`costing`, `GET /api/inventory/forecast`)
- lượng bán dùng chung `sold.sql.js` (`soldSubquery`: SALE trừ RETURN và RETURN_TO_WAREHOUSE, tối thiểu 0; dùng cho tồn tối thiểu, dự báo nhập, báo cáo hàng tồn chậm)
- job kho (`inventory.jobs`)

## File chính

routes tách theo router: `stocktake.routes.js` (`stockTakeRouter`), `voucher.routes.js` (`importRouter`), `purchaseOrder.routes.js`, `inventory.routes.js`, `supplierReturn.routes.js`, `stockIssue.routes.js`; schema zod dùng chung: `inventory.schema.js`
- ghi biến động tồn dùng chung `movement.js` (`recordMovement`, `moveOnHand`); loại biến động và loại tham chiếu lấy từ `MOVEMENT_TYPE`/`MOVEMENT_REF` ở `constants.js`
- file lớn: `voucher.service.js` (`confirmTx` tách thành các bước nhỏ: nạp phiếu, đối chiếu thực nhận, chốt dòng, nhập từng dòng, chốt phiếu), `lines.js` (dùng chung)

Đóng thiếu đơn đặt NCC: `POST /api/purchase-orders/:id/close { reason }` (quyền `inventory.write`) cho đơn đã nhận một phần mà NCC không giao nốt; trạng thái `SHORT_CLOSED`, ghi phần còn thiếu vào `AuditLog`, không còn tính vào hàng đang đặt. Đơn chưa nhận gì thì hủy (`PO_NOTHING_RECEIVED`), còn phiếu nhập nháp thì bị chặn (`PO_HAS_DRAFT_VOUCHERS`).
