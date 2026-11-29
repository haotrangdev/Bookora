# db/ — SQL (MySQL 8.0.16+) + Flyway

Schema đổi qua migration của Flyway (`flyway/flyway` chạy bằng Docker, không cài gì thêm). Flyway ghi lịch sử vào bảng `flyway_schema_history` và kiểm checksum: **sửa file migration đã áp là lỗi** (CI cũng chặn trên PR). Muốn đổi schema/seed: thêm `db/migrations/V<n>__<mô_tả>.sql` kế tiếp (hiện là V3). V1–V2 là bộ đã gộp lại từ toàn bộ lịch sử cũ (kể cả index, CHECK, FK, `EditionSold`, `Edition.onSaleAt`) khi DB chưa có người dùng thật: DB dev dựng từ bản cũ phải làm lại (`down -v`). Seed thêm dùng `INSERT IGNORE`. Rollback DB = viết migration mới (expand/contract, giữ tương thích bản app trước để rollback image không vỡ).

| Đường dẫn | Nội dung |
| --- | --- |
| `migrations/V1__baseline.sql` | Toàn bộ bảng (94) + trigger/procedure: catalog, đơn hàng, POS, kho (phiếu xuất, vị trí, lô, kiểm kê), nhà cung cấp, báo giá… Đừng đọc cả file — `grep -n "CREATE TABLE <Tên>"` |
| `migrations/V2__reference_data.sql` | Dữ liệu nền: `SystemParameter` |
| `demo/R__demo*.sql` | Dữ liệu mẫu dev (đường nạp duy nhất: `npm run db:up`), idempotent, chạy theo thứ tự tên: `R__demo` (13 sách, 5 tài khoản `*@demo.vn`, Demo12345), `R__demo_banners`, `R__demo_kho_pos` (kho/POS), `R__demo_shop` (khách 4–8, khuyến mãi, mã giảm giá, combo). Chỉ dev nạp (production/test không mount thư mục). Ảnh banner: `FE/public/banners/`. Hash mật khẩu demo khai báo một lần ở đầu `R__demo.sql` (`@pw`), các file sau lấy lại từ tài khoản `admin@demo.vn` |

## Dev / test

- Dev: `npm run db:up` (trong `BE/`) — MySQL cổng `3307`, DB `bookstore`, Flyway áp `migrations` + `demo`. Thêm migration: `npm run db:migrate`. Làm lại từ đầu: `docker compose down -v` rồi `npm run db:up`.
- Một lệnh: `npm run setup` (tạo `.env`, cài gói, dựng DB + demo); `npm run docker:up` chạy luôn API trong Docker (cổng 3000, đọc `BE/.env`).
- Test: `npm run db:test:up` — MySQL riêng cổng `3308`, DB `bookstore_test`, tmpfs, chỉ `migrations` (không demo).
- Production: `deploy/` (compose + `deploy.sh`) chạy `flyway migrate` trước khi đổi image, có dump trước migrate. DB đã có dữ liệu mà chưa có `flyway_schema_history`: chạy `flyway baseline -baselineVersion=2` một lần.
