# gift

Quà tặng kèm theo luật: công khai `/api/gifts`, admin `/api/admin/gifts` (CRUD luật quà). `POST /api/admin/gifts/items` tạo sản phẩm quà không ISBN (bookmark, túi vải): `itemType=GIFT`, mã nội bộ, luôn `HIDDEN`, nhập kho theo SKU như sách.

## File chính

- `gift.service.js`
- `gift.pricing.js` (chọn quà áp vào giỏ/báo giá)
- `gift.query.js`
