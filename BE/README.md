# Bookora BE

API cho cửa hàng sách: bán online (COD + chuyển khoản SePay, giao hàng GHN), bán tại quầy (POS), kho, nhà cung cấp, khuyến mãi, đổi trả/hoàn tiền, báo cáo.

Node ≥ 20.12 · Express 5 · MySQL 8.0.16+ · ESM (không TypeScript) · zod · JWT · pino. Mọi lệnh chạy trong thư mục `BE/`.

## Mục lục

1. [Chạy nhanh](#chạy-nhanh)
2. [Cấu hình `.env`](#cấu-hình-env)
3. [Kiến trúc](#kiến-trúc)
4. [Luồng một request](#luồng-một-request)
5. [Nhóm API](#nhóm-api)
6. [Phân quyền](#phân-quyền)
7. [Vòng đời đơn hàng](#vòng-đời-đơn-hàng)
8. [Job nền](#job-nền)
9. [Dịch vụ bên ngoài](#dịch-vụ-bên-ngoài)
10. [Test](#test)
11. [Quy ước code](#quy-ước-code)
12. [Tài liệu khác](#tài-liệu-khác)

## Chạy nhanh

Cần MySQL 8.0.16+ (không dùng MariaDB). Cách dựng DB: xem [`../db/README.md`](../db/README.md).

```bash
cp .env.example .env
npm install
npm run dev
```

| Lệnh | Việc |
| --- | --- |
| `npm run dev` / `npm start` | Chạy API (có/không watch), cổng `PORT` (mặc định 3000) |
| `npm run setup` | Tạo `.env`, cài gói, dựng DB + dữ liệu mẫu bằng Docker |
| `npm run db:up` / `db:migrate` | Dựng MySQL dev (cổng 3307) / áp migration (Docker + Flyway) |
| `npm run db:test:up` | MySQL test riêng (cổng 3308, `bookstore_test`) |
| `npm run create-admin` | Tạo tài khoản admin từ `ADMIN_EMAIL`, `ADMIN_PASSWORD` |
| `npm run seed:demo` | Sinh đơn hàng, đánh giá mẫu qua API (`--orders=60`) |
| `npm run openapi:export` | Ghi lại `openapi.json` |
| `npm test` · `npm run test:unit` | Toàn bộ test · chỉ test hàm thuần (không cần DB) |
| `npm run check` | Lint + kiểm tra format |

Sau khi chạy: `GET /health` (kiểm tra DB), Swagger ở `/api/docs` (tắt ở production trừ khi `DOCS_ENABLED=1`).
Tài khoản demo (khi nạp `db/demo`): `*@demo.vn`, mật khẩu `Demo12345`.

## Cấu hình `.env`

`src/config.js` đọc biến môi trường và kiểm kiểu bằng zod khi khởi động; thiếu SePay/GHN/SMTP thì chỉ cảnh báo trong log.

| Nhóm | Biến chính |
| --- | --- |
| Server | `NODE_ENV`, `PORT`, `APP_URL`, `CORS_ORIGIN`, `TRUST_PROXY`, `LOG_LEVEL` |
| DB | `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_POOL` (mặc định 20) |
| Bảo mật | `JWT_SECRET`, `DATA_ENC_KEY` (mã hóa số tài khoản hoàn tiền, khóa TOTP), `REQUIRE_STAFF_2FA`, `TURNSTILE_*` |
| Thanh toán | `SEPAY_API_KEY`, `SEPAY_BANK`, `SEPAY_ACCOUNT_NO`, `SEPAY_ACCOUNT_NAME` |
| Vận chuyển | `GHN_TOKEN`, `GHN_SHOP_ID`, `GHN_FROM_DISTRICT_ID`, `GHN_WEBHOOK_TOKEN`, `GHN_AUTO_CREATE`, `GHN_RETURN_TO_*` |
| Email / SMS | `SMTP_*`, `MAIL_FROM`, `SMS_DRIVER`, `SPEEDSMS_*` (để trống thì in ra console) |
| Đăng nhập xã hội | `GOOGLE_CLIENT_ID`, `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` |
| File | `STORAGE_DRIVER=local\|s3` |

Production bắt buộc: `JWT_SECRET` và `DATA_ENC_KEY` mỗi biến ≥ 32 ký tự và khác nhau, `TRUST_PROXY` đặt rõ, `TURNSTILE_SECRET`. Chi tiết: [`docs/deploy.md`](docs/deploy.md), [`docs/features.md`](docs/features.md).

Ngoài `.env`, các quy tắc nghiệp vụ chỉnh được (hạn mức COD, ngưỡng freeship, phí thanh toán, thời hạn đánh giá…) nằm trong bảng `SystemParameter`, sửa qua `GET/PATCH /api/admin/parameters` (quyền `system.manage`), không cần deploy.

## Kiến trúc

```text
src/
  server.js        listen + khởi động job + tắt êm
  app.js           middleware chung, Swagger, /health
  routes/index.js  mount router (thứ tự quan trọng, xem CLAUDE.md)
  config.js        env → cấu hình
  constants.js     enum dùng chung
  db.js            pool MySQL: query, reportQuery, withTx, drain
  middleware/      auth, validate, rateLimit, cache, error
  lib/             hạ tầng dùng chung: logger, audit, params, mailer, storage, ghn, sepay…
  utils/           errors, http, pagination, date, text, schemas…
  jobs/index.js    toàn bộ job nền khai báo một chỗ
  modules/<tên>/   theo nghiệp vụ, mỗi module có README.md
  openapi/         sinh OpenAPI từ route + zod
scripts/           create-admin, seed-demo, export-openapi
test/              theo module, test/core xuyên module, test/unit hàm thuần
docs/              tài liệu nghiệp vụ và vận hành
```

Mỗi module theo mẫu:

| File | Vai trò |
| --- | --- |
| `*.routes.js` | Khai báo route + schema zod, gọi service/query |
| `*.query.js` | Chỉ đọc (list, get, search) |
| `*.service.js` | Ghi, giao dịch (`withTx`), quy tắc nghiệp vụ |
| `index.js` | Cổng duy nhất để module khác import |

Module khác chỉ import qua `../<module>/index.js`.

## Luồng một request

`pino-http` (gắn `x-request-id`) → `helmet` → `compression` → `cors` → `json` (giữ `rawBody` cho `/api/webhooks`) → router → `rateLimit` / `auth` / `requirePerm` / `validate(zod)` → handler → `errorHandler`.

Lỗi nghiệp vụ ném từ `utils/errors` với mã (`code`) ổn định để FE xử lý. Express 5 tự bắt lỗi trong handler async.

## Nhóm API

| Tiền tố | Ai dùng | Nội dung |
| --- | --- | --- |
| `/api/auth`, `/api/addresses`, `/api/notifications`, `/api/follows` | Khách | Tài khoản, địa chỉ, thông báo, theo dõi tác giả/bộ sách |
| `/api/books`, `/api/categories`, `/api/bundles`, `/api/promotions`, `/api/content` | Công khai | Danh mục, tìm kiếm, khuyến mãi, CMS |
| `/api/cart`, `/api/checkout`, `/api/orders`, `/api/guest` | Khách / vãng lai | Giỏ, báo giá, đặt và theo dõi đơn |
| `/api/returns`, `/api/refunds`, `/api/preorders`, `/api/support` | Khách | Đổi trả, hoàn tiền, đặt trước, liên hệ |
| `/api/staff/*` | Nhân viên | POS, xử lý đơn, đóng gói, đổi trả, CSKH, báo giá |
| `/api/suppliers`, `/api/import-vouchers`, `/api/purchase-orders`, `/api/inventory`, `/api/stock-issues`, `/api/stocktakes`, `/api/locations`, `/api/lots` | Nhân viên kho | Nhà cung cấp và kho |
| `/api/admin/*` | Admin / nhân viên có quyền | Danh mục, tài khoản, báo cáo, khuyến mãi, hoàn tiền, đối soát, tham số hệ thống |
| `/api/webhooks/*` | Dịch vụ ngoài | SePay, GHN |

Danh sách đầy đủ và schema: Swagger `/api/docs` hoặc `openapi.json`.

### Module

| Module | Phạm vi |
| --- | --- |
| `auth` | Đăng ký/đăng nhập, Google/Facebook, 2FA, khách vãng lai, đồng ý, xuất/xóa dữ liệu |
| `catalog` | Tìm/lọc/chi tiết sách, gợi ý, quản trị ấn bản, tra ISBN, tác giả/NXB/series |
| `cart`, `address`, `geo` | Giỏ hàng, sổ địa chỉ, tỉnh/quận/phường GHN |
| `order`, `payment`, `shipment` | Đặt hàng, SePay, vận đơn GHN |
| `returns`, `refund`, `exception`, `reconcile` | Đổi trả, hoàn tiền, ngoại lệ, đối soát SePay/COD |
| `pos` | Bán tại quầy, ca, chia nhiều phương thức |
| `inventory`, `supplier` | Phiếu nhập, đặt hàng NCC, trả NCC, xuất kho, vị trí, lô, kiểm kê, công nợ |
| `promotion`, `discount`, `bundle`, `gift`, `customergroup`, `quotation` | Khuyến mãi, mã giảm giá, combo, quà tặng, giá theo nhóm, báo giá sỉ |
| `review`, `preorder`, `follow`, `notification`, `support`, `content` | Đánh giá, đặt trước, theo dõi, thông báo, CSKH, CMS |
| `admin` | Tài khoản, phân quyền, báo cáo, kế toán, tham số, việc cần làm |

Nghiệp vụ chi tiết, endpoint và file chính của từng module: `src/modules/<tên>/README.md`.

## Phân quyền

- `Account.role`: `CUSTOMER`, `STAFF`, `ADMIN`. Nhân viên có thêm vai trò công việc (`Staff.jobRole`) và quyền cấp riêng (`StaffPermission` GRANT/DENY). ADMIN luôn đủ quyền.
- Route bảo vệ bằng `requirePerm('x.y')`. Quyền đọc từ DB mỗi request, không nhúng vào JWT.
- Một số quyền chỉ ADMIN (`staff.manage`, `account.lock`, `system.manage`, `audit.read`, `pos.report`).
- `REQUIRE_STAFF_2FA=1` buộc nhân viên bật 2FA.
- Mọi thao tác nhạy cảm ghi `AuditLog`; bảng này không sửa/xóa được (trigger DB).

## Vòng đời đơn hàng

Đơn có ba trạng thái độc lập:

| Trạng thái | Giá trị |
| --- | --- |
| `orderStatus` | `PENDING_PAYMENT` → `CONFIRMED` → `PACKING` → `COMPLETED`; nhánh `CANCELLED`, `EXPIRED`, `RETURNED`, `RETURNED_TO_WAREHOUSE` |
| `paymentStatus` | `UNPAID`, `PAID`, `COD_COLLECTED`, `FAILED`, `EXPIRED`, `REFUND_PENDING`, `REFUNDED` |
| `shippingStatus` | `NOT_CREATED`, `WAITING_PICKUP`, `DELIVERING`, `DELIVERED`, `FAILED`, `RETURNING`, `RETURNED`, `CANCELLED`, `LOST`, `DAMAGED` |

Phương thức thanh toán: `COD`, `SEPAY` (chuyển khoản QR, đơn hết hạn thanh toán sẽ tự `EXPIRED` và hoàn kho).
Tồn kho: đặt đơn thì giữ chỗ (`qtyReserved`), trừ tồn thật (`qtyOnHand`) khi hàng được xuất đi (giao cho vận chuyển hoặc khách nhận tại quầy); hủy/hết hạn thì nhả giữ chỗ và hoàn kho đúng một lần (`stockRestoredAt`).
Tiền là số nguyên đồng (`DECIMAL(18,0)`); giảm giá của đơn được chia xuống từng dòng (`OrderItem.discountAllocated`) để hoàn tiền từng phần chính xác.

Quy ước báo cáo khi có trả hàng: xem [`docs/business-decisions.md`](docs/business-decisions.md).

## Job nền

Khai báo trong `src/jobs/index.js` dạng `[tên, chu kỳ, hàm, bật?]`. Mỗi job lấy khóa `GET_LOCK` theo tên nên chạy nhiều instance vẫn an toàn.

| Nhóm | Job (chu kỳ) |
| --- | --- |
| Thông báo | `outbox` gửi email (15 giây) |
| Đơn hàng | `expire-orders` (1 phút), `pickup-expire` (1 giờ), `review-remind`, `abandoned-cart-remind` (10 phút) |
| Vận chuyển (cần `GHN_TOKEN`) | `shipments-sync` (5 phút), `shipments-retry` (1 phút), `ghn-catalog` (1 ngày) |
| Đổi trả | `returns-expire`, `returned-flag` (1 giờ), `return-pickups-retry` (1 phút) |
| Khuyến mãi | `promotions`, `discount-expire` (1 phút), `birthday-codes` (1 giờ) |
| Kho / NCC | `inventory` (1 giờ), `supplier-debt-remind` (1 giờ), `preorder-notify` (10 phút) |
| Số liệu | `edition-sold` làm mới số bán 90/365 ngày (5 phút), `reconcile-daily` |
| Dọn dẹp / rủi ro | `cleanup-*` (1 giờ), `risk-review`, `ticket-overdue`, `exception-autoclose`, `follow-new-editions` |

Quy tắc tự động có công tắc trong `SystemParameter` và ghi `AuditLog` (`auditSystem`).

## Dịch vụ bên ngoài

| Dịch vụ | Dùng cho | Điểm vào |
| --- | --- | --- |
| SePay | QR chuyển khoản, nhận tiền | Webhook `/api/webhooks/sepay`, `lib/sepay.js` |
| GHN | Tạo vận đơn, theo dõi, danh mục địa chỉ | Webhook `/api/webhooks/ghn` (header `X-Webhook-Token`), `lib/ghn.js` |
| SMTP | Email giao dịch (qua bảng `EmailOutbox`) | `lib/mailer.js` |
| SpeedSMS | OTP khách vãng lai | `lib/sms.js` |
| Cloudflare Turnstile | Chống bot | `lib/turnstile.js` |
| Google Books / Open Library | Tra cứu ISBN | `catalog/isbn.lookup.js` |
| S3 / R2 / MinIO | Lưu file (`STORAGE_DRIVER=s3`) | `lib/storage.js` |

Mọi lần gọi ra ngoài ghi `IntegrationLog`. Khi thiếu cấu hình ở dev, email/SMS in ra console, GHN bị tắt.

## Test

- Dùng `node --test`, chạy nối tiếp (`--test-concurrency=1`) vì dùng chung một DB.
- `test/env.js` ép DB có tên kết thúc bằng `_test`; test sẽ ghi và xóa dữ liệu nên không bao giờ trỏ vào DB thật.
- `test/helpers.js` dựng app, server và giả lập GHN/SePay.
- Cấu trúc: `test/<module>/` khớp `modules/<module>`, `test/core/` xuyên module, `test/unit/` hàm thuần.

```bash
npm run db:test:up
npm test
npm run test:one -- test/inventory/lot.test.js
```

## Quy ước code

- Không viết comment trong code; lý do nghiệp vụ nằm ở `docs/`.
- Dùng hằng số trong `constants.js` thay cho chuỗi literal trong JS.
- Đọc ở `*.query.js`, ghi ở `*.service.js`; module khác chỉ import qua `index.js`.
- Log bằng `logger` (pino), không dùng `console.*` trong `src/`.
- Đổi route hoặc schema thì chạy `npm run openapi:export` và commit `openapi.json`.
- Đổi schema DB chỉ bằng migration mới (xem `../db/README.md`).

## Tài liệu khác

| File | Nội dung |
| --- | --- |
| [`CLAUDE.md`](CLAUDE.md) | Quy ước chi tiết cho người và agent sửa code (thứ tự mount, phân quyền, test) |
| [`docs/features.md`](docs/features.md) | Biến `.env` theo tính năng, luồng chi tiết |
| [`docs/business-decisions.md`](docs/business-decisions.md) | Nghiệp vụ giữ/bỏ, quy ước báo cáo |
| [`docs/deploy.md`](docs/deploy.md) | Triển khai, CD, bảo mật cấu hình |
| [`docs/fe-guide.md`](docs/fe-guide.md) | Hướng dẫn cho FE gọi API |
| [`docs/glossary.md`](docs/glossary.md) | Thuật ngữ |
| [`docs/code-notes.md`](docs/code-notes.md) | Giả định nghiệp vụ theo từng file nguồn |
