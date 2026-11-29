# BE

Node 20 + Express 5 + MySQL 8 (mysql2, zod, JWT, pino, libphonenumber-js). ESM, không TypeScript. Mọi lệnh chạy trong `BE/`.

Entry: `src/server.js` (listen + `startJobs`) → `src/app.js` → `src/routes/index.js` (`mountRoutes`, mọi `/api/admin/<con>` mount trước `/api/admin`; `test/unit/routes.mount.test.js` canh quy tắc này. `adminCatalogRouter` khai `requirePerm` trên từng route nên không còn chặn đường dẫn khác).

## `src/`

| Đường dẫn         | Vai trò                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `config.js`       | Cấu hình từ env; zod kiểm kiểu khi khởi động, `configWarnings()` cảnh báo thiếu SePay/GHN/SMTP (log lúc boot)                    |
| `constants.js`    | Enum dùng chung (`ROLE`, `*_STATUS`, `BOOK_FORMAT`…); dùng thay chuỗi literal trong JS (SQL giữ chuỗi)                          |
| `db.js`           | Pool MySQL (`DB_POOL`, mặc định 20); `query`, `reportQuery` (SELECT báo cáo, quá `DB_REPORT_TIMEOUT_MS` => 504), `withTx` (retry deadlock 3 lần), `drain` (DELETE/UPDATE theo lô 5000, job dọn dẹp dùng) |
| `middleware/`     | `auth` (JWT + UserSession, `requirePerm`, `requireStaff`, `requireRole`), `validate` (zod), `rateLimit`, `cache` (`cachePublic(giây)` cho GET công khai tĩnh), `error` |
| `utils/`          | `errors`, `http` (`json`; Express 5 tự bắt lỗi async, không cần bọc handler), `schemas` (zod chung), `pagination`, `date`, `format`, `security`, `text`            |
| `lib/`            | Hạ tầng dùng chung: `logger` (pino; `LOG_LEVEL`, request id trong `reqId`, header `x-request-id`), `audit`, `permissions`, `params` (SystemParameter), `memo` (cache LRU trong RAM theo TTL, gộp request đồng thời; bỏ qua khi `NODE_ENV=test`, bật lại bằng `MEMO_FORCE=1`), `exception` (`raiseException`, SLA ngoại lệ), `mailer`, `sms`, `turnstile`, `notify`, `storage`, `ghn`, `sepay`, `integrationLog` |
| `openapi/`        | Sinh OpenAPI từ route + zod; dò route qua `app.router.stack` và `layer.rawPath` của Express 5                                    |
| `jobs/index.js`   | Toàn bộ job nền khai báo một chỗ: `[name, every, run, enabled?]`; `runJob` khóa theo tên (`GET_LOCK`)                            |
| `modules/<tên>/`  | Theo nghiệp vụ; mỗi module có `README.md` (chi tiết nghiệp vụ, endpoint, file chính)                                            |

Chi tiết `utils/pagination`: `PAGE_SIZE`, `limitOffset`, `paged`, `keyset` (`?cursor=`, rỗng = trang đầu, trả `{ items, nextCursor }`, không đếm tổng; dùng ở `GET /api/staff/orders`, `/api/admin/audit-logs`, `/api/inventory/:id/movements`).

## Modules — đọc `modules/<tên>/README.md` trước khi sửa

| Module          | Phạm vi                                                                              |
| --------------- | ------------------------------------------------------------------------------------ |
| `auth`          | đăng ký/đăng nhập, Google/Facebook, 2FA, khách vãng lai (GUEST), đồng ý, xuất/xóa dữ liệu |
| `catalog`       | tìm/lọc/chi tiết sách, gợi ý, quản trị ấn bản, tra ISBN, tác giả/NXB/series/tag      |
| `admin`         | tài khoản, phân quyền nhân viên, báo cáo, kế toán, tham số hệ thống, todo            |
| `cart`          | giỏ khách vãng lai (cookie) + thành viên                                             |
| `address`       | sổ địa chỉ                                                                           |
| `geo`           | tỉnh/quận/phường GHN, mô hình 2 cấp                                                  |
| `order`         | báo giá checkout, tạo/hủy/hết hạn đơn, khách vãng lai `/api/guest/*`                 |
| `payment`       | SePay (QR, webhook, gán giao dịch)                                                   |
| `shipment`      | vận đơn GHN, webhook, đóng gói, thất lạc, nhận tại quầy                              |
| `inventory`     | phiếu nhập, đặt hàng NCC, trả NCC, xuất kho, kho/vị trí, lô, phiên kiểm kê (chốt→đếm→nộp→duyệt), điều chỉnh tồn, giá vốn, dự báo |
| `supplier`      | nhà cung cấp, công nợ                                                                |
| `pos`           | bán tại quầy, ca, chia nhiều phương thức                                             |
| `refund`        | hoàn tiền, tài khoản nhận tiền, lô chuyển khoản                                      |
| `returns`       | đổi trả sau giao                                                                     |
| `exception`     | hàng đợi ngoại lệ                                                                    |
| `reconcile`     | đối soát SePay + COD GHN                                                             |
| `promotion`     | khuyến mãi theo sách                                                                 |
| `discount`      | mã giảm giá                                                                          |
| `bundle`        | combo sách                                                                           |
| `gift`          | quà tặng kèm                                                                         |
| `customergroup` | nhóm khách, giá theo nhóm                                                            |
| `quotation`     | báo giá khách sỉ                                                                     |
| `review`        | đánh giá + lọc nội dung                                                              |
| `preorder`      | đặt trước                                                                            |
| `follow`        | theo dõi tác giả/bộ sách                                                             |
| `notification`  | thông báo trong app                                                                  |
| `support`       | liên hệ CSKH, hạn phản hồi                                                           |
| `content`       | CMS: trang, banner, thông tin người bán                                              |

## Phân quyền (`lib/permissions.js`, `middleware/auth.js`)

- `Account.role`: `CUSTOMER|STAFF|ADMIN`. Nhân viên có `Staff.jobRole` (`GENERAL`, `MANAGER`, `WAREHOUSE`, `CASHIER`, `SUPPORT`, `ACCOUNTANT`) + bảng `StaffPermission` (`GRANT`/`DENY` từng người). ADMIN luôn đủ quyền.
- `PERMS` (cấp được cho nhân viên) và `ADMIN_ONLY` (`staff.manage`, `account.lock`, `system.manage`, `audit.read`, `pos.report`; không cấp được).
- Route: `requirePerm('x.y')`. Router một quyền: `.use(requirePerm(...))`; router lẫn nhiều quyền (`adminRouter`, `supplierRouter`, `staffOrderRouter`, kho): `.use(requireStaff)` rồi **mỗi route tự khai `requirePerm`**. Thiếu quyền => `test/permissions.test.js` fail.
- Quyền đọc từ DB mỗi request, không cache, không nhúng JWT.
- `REQUIRE_STAFF_2FA=1`: nhân viên phải có 2FA mới qua `requirePerm` (`TOTP_SETUP_REQUIRED`). Mất thiết bị: `POST /api/admin/staff/:staffId/reset-2fa`.
- Chống leo thang: chỉ `staff.manage` đổi quyền; không tự đổi quyền mình; không cấp `ADMIN_ONLY`; không chỉnh quyền ADMIN.
- Thêm quyền mới: thêm vào `PERMS`/`ADMIN_ONLY`, đưa vào bộ quyền mẫu, thêm route mẫu vào ma trận `test/permissions.test.js`.

## Quy ước module

- Module khác chỉ import qua `../<module>/index.js`; trong cùng module import trực tiếp file. Cần hàm của module khác => export ở `index.js` của nó.
- Đọc (list/get/search) ở `*.query.js`; ghi/giao dịch ở `*.service.js`. Query không import service (trừ hằng số).
- Thêm job: export hàm ở `index.js` của module, thêm một dòng vào bảng `src/jobs/index.js`. Mọi quy tắc tự động có công tắc trong `SystemParameter`, hành động tự động ghi `AuditLog` qua `auditSystem`.
- Thêm router: export ở `*.routes.js`, re-export ở `index.js`, mount trong `routes/index.js`.
- Đổi route/schema => `npm run openapi:export` và commit `openapi.json`.
- Không viết comment trong code (ghi chú cũ nằm ở `docs/code-notes.md`).
- Log: dùng `logger` từ `lib/logger.js` (`logger.error({ err, scope, orderId }, 'thông điệp')`), không dùng `console.*` trong `src/`. Trong request dùng được `req.log`.
- Route wildcard Express 5 viết `/*name` (giá trị là mảng đoạn đường dẫn), không dùng `*` trần.

## Test (`test/`)

- Thư mục `test/<module>/` khớp `modules/<module>` (`core/` = test xuyên module: api, e2e, jobs, db; `unit/` = hàm thuần). `helpers.js` dựng app + server + mock GHN/SePay; `env.js` đặt `NODE_ENV=test`, DB `bookstore_test` (cổng 3308), chặn SMTP, nạp bằng `--import`.
- Bật DB test: `npm run db:test:up`. Chạy một module: `npm run test:one -- "test/order/*.test.js"`; một file: `npm run test:one -- test/inventory/lot.test.js`. Chạy tất cả: `npm test`.
- `test/order.test.js`, `test/admin.test.js` rất lớn: `grep -n "describe\|test("` để tìm case, đừng đọc hết.
- Test import module qua `index.js` (trừ test hàm thuần như `costing`, `amount`, `ghnStatus`, `review.filter`).

## Khác

- `scripts/`: `create-admin.js`, `export-openapi.js`, `seed-demo.js` (đơn/đánh giá mẫu qua API; khách, khuyến mãi, mã, combo, banner nằm trong `db/demo/*.sql`).
- `docs/code-notes.md` (lý do/giả định nghiệp vụ từ comment cũ, tra theo tên file), `docs/features.md` (biến `.env` theo tính năng, flow chi tiết), `docs/deploy.md`, `docs/fe-guide.md`, `docs/business-decisions.md` (nghiệp vụ nào giữ/bỏ và lý do).
- Lint/format: `npm run check`.
