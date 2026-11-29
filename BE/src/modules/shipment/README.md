# shipment

- vận đơn GHN, webhook, thất lạc
- hàng hoàn quá hạn chỉ báo ngoại lệ `RETURN_AWAITING_RECEIPT`, người xác nhận về kho
- đơn nhận tại quầy `PICKUP`: `pickup-ready`/`pickup` (không tạo vận đơn)

## File chính

- `shipment.service.js` (tạo vận đơn GHN, webhook, đồng bộ trạng thái), `shipment.pickup.js` (nhận tại quầy, trừ kho, hoàn tất đơn), `packing.service.js` (quét đóng gói), `shipment.return.js` (hàng hoàn về kho)
- `ghnStatus.js`
- `shipment.loss.js`
- `packing.query.js` (lô đóng gói `GET /api/staff/packing/batch`)

Mỗi mốc GHN báo (webhook hoặc đồng bộ) được ghi vào `ShipmentEvent` (không trùng theo vận đơn, trạng thái GHN, thời điểm; kể cả mốc đến muộn không áp được); chi tiết đơn trả `shipments[].events` theo thứ tự thời gian.
