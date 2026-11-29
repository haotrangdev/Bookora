# geo

- tỉnh/quận/phường GHN Hỗ trợ thêm mô hình 2 cấp (tỉnh, phường; danh mục `GhnProvinceV2`/`GhnWardV2` từ GHN v3, đồng bộ `POST /api/admin/geo/sync-v2`, công khai `/api/geo/v2/*`)
- địa chỉ 2 cấp có `ghnDistrictId = NULL`, bật bằng tham số `ADDRESS_MODEL_V2`
- báo giá qua `shipping-order/preview`, tạo đơn với `is_new_to_address`

## File chính

`geo.service.js`
