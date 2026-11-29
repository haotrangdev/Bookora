# Bookora DB

MySQL 8.0.16+ (không dùng MariaDB). 94 bảng, schema đổi bằng migration Flyway. Hướng dẫn cho người; quy ước ngắn cho agent nằm ở [`CLAUDE.md`](CLAUDE.md).

## Mục lục

1. [Cấu trúc thư mục](#cấu-trúc-thư-mục)
2. [Dựng DB](#dựng-db)
3. [Quy ước schema](#quy-ước-schema)
4. [Bản đồ bảng](#bản-đồ-bảng)
5. [Quan hệ chính](#quan-hệ-chính)
6. [Ràng buộc và trigger](#ràng-buộc-và-trigger)
7. [Tham số hệ thống](#tham-số-hệ-thống)
8. [Đổi schema](#đổi-schema)
9. [Dữ liệu mẫu](#dữ-liệu-mẫu)

## Cấu trúc thư mục

| Đường dẫn | Nội dung |
| --- | --- |
| `migrations/V1__baseline.sql` | Toàn bộ bảng, index, CHECK, FK, trigger, procedure |
| `migrations/V2__reference_data.sql` | Dữ liệu nền: các dòng `SystemParameter` |
| `demo/R__demo*.sql` | Dữ liệu mẫu cho dev (idempotent, chỉ dev nạp) |
| `docker-compose.test.yml` | MySQL + Flyway cho test (cổng 3308, `bookstore_test`, tmpfs) |

File V1 dài (~1.800 dòng): đừng đọc cả file, dùng `grep -n "CREATE TABLE <Tên>" migrations/V1__baseline.sql`.

## Dựng DB

### Cách 1: Docker (mặc định của dự án)

Chạy trong `BE/`:

```bash
npm run db:up          # MySQL dev cổng 3307, DB bookstore, áp migration + demo
npm run db:test:up     # MySQL test cổng 3308, DB bookstore_test, không có demo
docker compose down -v # xóa sạch để dựng lại
```

### Cách 2: MySQL có sẵn (không Docker)

1. Tạo DB:

   ```sql
   CREATE DATABASE bookstore CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
   ```

2. Áp schema bằng Flyway CLI (`flyway migrate`, `locations=filesystem:db/migrations`), hoặc nạp tay bằng client `mysql` dòng lệnh theo thứ tự `V1`, `V2`, rồi `demo/` (nếu cần):

   ```bash
   mysql -u root -p bookstore < migrations/V1__baseline.sql
   mysql -u root -p bookstore < migrations/V2__reference_data.sql
   ```

   Dùng client dòng lệnh, không dùng chức năng import của giao diện web: V1 có trigger viết bằng `DELIMITER $$`.
3. Trỏ `BE/.env` (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`) về DB này.

Nạp tay thì không có bảng `flyway_schema_history`; muốn chuyển sang Flyway sau này, chạy một lần `flyway baseline -baselineVersion=2`.

### Yêu cầu máy chủ

| Mục | Giá trị |
| --- | --- |
| Phiên bản | MySQL ≥ 8.0.16 (CHECK chỉ được áp dụng từ bản này) |
| Ký tự | `utf8mb4`, collation `utf8mb4_0900_ai_ci` |
| Múi giờ | Không cần chỉnh: app đặt `time_zone = '+00:00'` cho mỗi kết nối |

## Quy ước schema

- **Khóa chính:** UUID `CHAR(36)` do app sinh, không dùng auto-increment.
- **Thời gian:** lưu UTC (`DATETIME`); app đổi sang giờ Việt Nam khi hiển thị và khi nhóm báo cáo theo ngày.
- **Tiền:** số nguyên đồng `DECIMAL(18,0)`. Riêng giá nhập và phiếu nhập dùng `DECIMAL(18,2)` vì giá vốn tính từ chiết khấu phần trăm.
- **Tên:** bảng và cột `PascalCase`/`camelCase`. Bảng đơn hàng tên `Orders` vì `Order` là từ khóa SQL.
- **Enum:** lưu `VARCHAR` kèm CHECK `IN (...)`; danh sách giá trị tương ứng ở `BE/src/constants.js`.
- **Tên ràng buộc:** `ck_*` (CHECK), `fk_*` (khóa ngoại), `uq_*` (unique), `ix_*` (index).
- **Snapshot:** dữ liệu cần giữ nguyên theo thời điểm đặt (địa chỉ giao `shippingAddressSnapshot`, `unitPrice`, `costPrice` trong `OrderItem`) được chép vào đơn, không tham chiếu lại.

## Bản đồ bảng

| Nhóm | Bảng |
| --- | --- |
| Tài khoản và phân quyền | `Account`, `Customer`, `CustomerGroup`, `Staff`, `StaffPermission`, `AuthToken`, `UserSession`, `LoginAttempt`, `GuestOtp` |
| Danh mục sách | `Work` (tác phẩm), `Edition` (ấn bản, đơn vị bán), `EditionSold`, `EditionImage`, `EditionTranslator`, `Author`, `WorkAuthor`, `Category`, `WorkCategory`, `Series`, `Publisher`, `Shelf`, `WorkTag`, `WorkSlugAlias` |
| Nhà cung cấp và nhập hàng | `Supplier`, `SupplierEdition`, `PurchaseOrder`, `PurchaseOrderDetail`, `ImportVoucher`, `ImportVoucherDetail`, `SupplierPayment`, `SupplierReturn`, `SupplierReturnDetail`, `SupplierRefund`, `CostAdjustment` |
| Tồn kho | `Inventory`, `StockMovement` (nhật ký, chỉ ghi thêm), `StockLot`, `Location`, `LocationStock`, `LocationMove`, `StockIssue`, `StockIssueDetail`, `StockTake`, `StockTakeLine`, `SkuSequence` |
| Giỏ hàng và đặt trước | `CartItem`, `Preorder`, `Address` |
| Khuyến mãi | `Promotion`, `PromotionTarget`, `DiscountCode`, `DiscountCodeCategory`, `DiscountCodeUsage`, `Bundle`, `BundleItem`, `GiftRule` |
| Đơn hàng và thanh toán | `Orders`, `OrderItem`, `PaymentTransaction` |
| Vận chuyển | `Shipment`, `ShipmentEvent`, `CodRemittance` |
| Trả hàng và hoàn tiền | `ReturnRequest`, `ReturnItem`, `Refund` |
| Bán tại quầy | `PosShift`, `PosSale`, `PosSaleItem`, `PosSalePayment`, `PosSaleReturn`, `PosSaleReturnItem` |
| Địa chỉ GHN | `GhnProvince`, `GhnDistrict`, `GhnWard` (mô hình 3 cấp), `GhnProvinceV2`, `GhnWardV2` (mô hình 2 cấp) |
| Nội dung và tương tác | `Review`, `ReviewReport`, `Follow`, `Notification`, `Quotation`, `QuotationLine`, `SupportTicket`, `TicketMessage`, `ReplyTemplate`, `ContentPage`, `Banner`, `SiteInfo` |
| Hệ thống | `SystemParameter`, `AuditLog` (chỉ ghi thêm), `ConsentLog` (chỉ ghi thêm), `ExceptionItem`, `EmailOutbox`, `IntegrationLog` |

## Quan hệ chính

```text
Account 1─1 Customer          Account 1─1 Staff ─< StaffPermission
Work 1─< Edition ─1 Inventory ─< StockMovement
Edition ─< StockLot / LocationStock (tồn theo lô / theo vị trí)

Customer ─< Orders ─< OrderItem >─ Edition
Orders ─< Shipment ─< ShipmentEvent
Orders ─< PaymentTransaction
Orders ─< ReturnRequest ─< ReturnItem >─ OrderItem
Orders / ReturnRequest ─< Refund
ReturnRequest.exchangeOrderId ─ Orders   (đơn đổi sách)

PosShift ─< PosSale ─< PosSaleItem ; PosSale ─< PosSalePayment ; PosSale ─< PosSaleReturn

Supplier ─< PurchaseOrder ─< PurchaseOrderDetail
Supplier ─< ImportVoucher ─< ImportVoucherDetail   (xác nhận phiếu → cộng tồn, tính giá vốn)
```

Điểm cần nhớ:

- **Ấn bản là đơn vị bán.** Giá, tồn kho, ISBN, SKU nằm ở `Edition`/`Inventory`; `Work` chỉ là tác phẩm gộp các ấn bản (bìa mềm, bìa cứng, quà tặng…). ISBN-13 là duy nhất; hàng không có ISBN được cấp mã nội bộ bắt đầu bằng `29`.
- **Tồn kho có hai số:** `qtyOnHand` (thực có) và `qtyReserved` (đã giữ cho đơn chưa xuất), kèm `qtyPendingInspection` (hàng trả chờ kiểm). Mọi biến động ghi `StockMovement` với loại (`IMPORT`, `SALE`, `RETURN_TO_WAREHOUSE`, `ADJUST`…).
- **Ba trạng thái độc lập trên `Orders`:** `orderStatus`, `paymentStatus`, `shippingStatus`. Vòng đời chi tiết: `BE/README.md`.
- **Giảm giá chia xuống dòng:** `OrderItem.discountAllocated` giúp hoàn tiền từng phần và báo cáo theo thể loại/NXB đúng số.
- **`Refund`** gắn với đơn, giao dịch, yêu cầu trả hàng; `source` phân loại (`RETURN`, `RETURN_SHIPBACK`, `RETURNED_TO_WAREHOUSE`…). Số tài khoản nhận tiền lưu mã hóa (`accountNumberEnc`).
- **Khách vãng lai** là `Account` có `status = 'GUEST'`, không cần mật khẩu.

## Ràng buộc và trigger

Chặn dữ liệu sai ngay ở DB, ngoài kiểm tra của app:

| Loại | Ví dụ |
| --- | --- |
| Giá trị hợp lệ | `Edition`: ISBN đúng 13 số, giá bán < giá niêm yết, VAT 0–99; mã giảm `PERCENT` < 100 |
| Số lượng/tiền không âm | `Inventory.qtyOnHand ≥ 0`, `qtyReserved ≤ qtyOnHand`, giá vốn, tổng phiếu, giảm giá POS |
| Nhất quán dòng hàng | `OrderItem.lineTotal = unitPrice × quantity`, `discountAllocated` trong `[0, lineTotal]` |
| Trạng thái | Mọi cột trạng thái đều có CHECK `IN (...)` |
| Khóa ngoại | Toàn bộ quan hệ ở mục trên, gồm `Edition.salePromotionId → Promotion` |

Trigger:

| Trigger | Tác dụng |
| --- | --- |
| `trg_stockmovement_*`, `trg_auditlog_*`, `trg_consent_*`, `trg_locationmove_*` | Bảng chỉ ghi thêm: chặn `UPDATE`/`DELETE` |
| `trg_ivd_lock_*` | Phiếu nhập đã `CONFIRMED` không sửa/xóa được dòng hàng |
| `trg_inventory_trim_locations`, `trg_inventory_trim_lots` | Khi `qtyOnHand` giảm, tự cắt tồn theo vị trí và theo lô cho khớp (procedure `sp_trim_location_stock`, `sp_trim_lots`) |
| `trg_edition_sku` | Tự cấp SKU dạng `SP000001` từ `SkuSequence` khi ấn bản mới không có SKU |

Bảng chỉ ghi thêm nghĩa là sửa dữ liệu qua SQL tay sẽ lỗi `SQLSTATE 45000`: đây là chủ đích để giữ nhật ký đáng tin.

## Tham số hệ thống

`SystemParameter(paramKey, paramValue, description)` giữ khoảng 100 quy tắc chỉnh được không cần deploy: hạn mức COD, ngưỡng freeship, phí thanh toán, chi phí đóng gói, thời hạn đánh giá/đổi trả, công tắc các quy tắc tự động…

- Dòng mặc định nằm ở `V2__reference_data.sql`.
- Sửa lúc chạy qua API `GET/PATCH /api/admin/parameters` (quyền `system.manage`); app kiểm khoảng giá trị hợp lệ (`BE/src/modules/admin/system.service.js`) và ghi `AuditLog`.
- App cache tham số 30 giây.

## Đổi schema

- Mọi thay đổi là một file mới `migrations/V<n>__<mô_tả>.sql` (số kế tiếp là **V3**).
- Không sửa V1, V2 sau khi đã chạy ở môi trường có dữ liệu: Flyway kiểm checksum và sẽ từ chối.
- Seed thêm dùng `INSERT IGNORE`.
- Viết tương thích với bản app trước (thêm cột nullable hoặc có mặc định trước, xóa sau một đợt phát hành) để rollback image không vỡ.
- Rollback DB cũng là một migration mới, hoặc khôi phục từ bản dump.
- Khi đổi schema, cập nhật `BE/src/constants.js` nếu thêm giá trị enum và chạy `npm test`.

Lịch sử: V1–V2 là bản gộp từ toàn bộ migration cũ khi dự án chưa có người dùng thật. DB dev dựng từ bản trước đó phải làm lại từ đầu (`docker compose down -v`).

## Dữ liệu mẫu

Chỉ dùng cho dev; production và test không nạp. File chạy theo thứ tự tên:

| File | Nội dung |
| --- | --- |
| `R__demo.sql` | 13 sách, 5 tài khoản `*@demo.vn` (mật khẩu `Demo12345`) |
| `R__demo_banners.sql` | Banner |
| `R__demo_kho_pos.sql` | Kho, nhà cung cấp, POS |
| `R__demo_shop.sql` | Khách 4–8, khuyến mãi, mã giảm giá, combo |

Đơn hàng và đánh giá mẫu sinh qua API: `npm run seed:demo` trong `BE/` (cần API đang chạy).
