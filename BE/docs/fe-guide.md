# Hướng dẫn FE (React) gọi BE Bookora

Nguồn sự thật: `openapi.json` (Swagger UI: `GET /api/docs` khi chạy dev). File này chỉ mô tả quy ước và các luồng chính.

## Thiết lập

- Base URL `http://localhost:3000`; CORS mặc định cho `http://localhost:5173` (đổi bằng `CORS_ORIGIN`).
- Mọi request gửi `credentials: 'include'` (giỏ khách vãng lai dùng cookie `cart_sid`).
- Đăng nhập trả `token` (JWT 31 ngày): gửi `Authorization: Bearer <token>`.
- Gợi ý thư viện:

```bash
npm i @tanstack/react-query openapi-fetch
npm i -D openapi-typescript
npx openapi-typescript ../BE/openapi.json -o src/api/schema.d.ts
```

```ts
import createClient from 'openapi-fetch';
import type { paths } from './schema';

export const api = createClient<paths>({ baseUrl: 'http://localhost:3000', credentials: 'include' });
api.use({
  onRequest: ({ request }) => {
    const t = localStorage.getItem('token');
    if (t) request.headers.set('Authorization', `Bearer ${t}`);
  },
});
```

## Lỗi

Mọi lỗi có dạng `{ error: { code, message, details? } }`. FE hiển thị `message`, rẽ nhánh theo `code`.

| code                         | Xử lý                                        |
| ---------------------------- | -------------------------------------------- |
| `QUOTE_CHANGED`              | Giá/tồn đổi: báo giá lại, cho khách xác nhận |
| `INVALID_ISBN`, `ISBN_TAKEN` | Form thêm sách (admin)                       |
| HTTP 401                     | Xóa token, về trang đăng nhập                |
| HTTP 403                     | Thiếu quyền (nhân viên) hoặc chưa bật 2FA    |
| HTTP 429                     | Quá giới hạn tốc độ, báo khách thử lại sau   |

## Luồng khách hàng

**Đăng ký / đăng nhập**

1. `POST /api/auth/register` `{ email, password(>=8, chữ+số), fullName, phone?, acceptTerms: true }` → email xác thực.
2. `POST /api/auth/verify-email` → `POST /api/auth/login` `{ email, password, otp? }` → `{ token, ... }`.
3. `GET /api/auth/me` lấy hồ sơ và `permissions` (dùng để ẩn/hiện menu admin).
4. Đăng nhập Google/Facebook: `GET /api/auth/config` cho biết client id; gửi token về `POST /api/auth/google|facebook`.
5. Đăng nhập thành công thì giỏ cookie tự gộp vào tài khoản.

**Duyệt sách**

- `GET /api/books?q=&categoryId=&format=&minPrice=&maxPrice=&sort=price_asc|price_desc|newest|bestseller&page=` → `{ items[], ... }`.
- `GET /api/books/{workId}` chi tiết; `/editions` hoặc `/options` các ấn bản (bìa mềm, bìa cứng); `/reviews` đánh giá.
- `GET /api/categories`, `GET /api/books/recommendations`.
- Tác giả / dịch giả: `GET /api/authors?q=&role=author|translator&page=` (tìm không dấu, kèm `authoredCount`, `translatedCount`); `GET /api/authors/{id}` hồ sơ + số đầu sách; `GET /api/authors/{id}/books?as=author|translator&sort=&minPrice=&maxPrice=...` danh sách sách (cùng bộ lọc `/api/books`). `/api/books` và `/books/facets` còn nhận `authorId`, `translatorId`.
- Quản trị: `DELETE /api/admin/editions/{editionId}?reason=` xóa ấn bản chưa phát sinh giao dịch (hết ấn bản thì xóa luôn tác phẩm); `409 EDITION_HAS_STOCK` (còn tồn) hoặc `409 EDITION_IN_USE` (đã có giao dịch → dùng PATCH đổi `businessStatus` sang Ngừng kinh doanh).
- Ảnh bìa: `coverImageUrl` (đường dẫn `/uploads/...` trên BE hoặc URL S3).

**Giỏ hàng** (khách vãng lai và thành viên đều dùng được)

- `GET /api/cart`, `POST /api/cart/items` `{ editionId, quantity }`, `PATCH|DELETE /api/cart/items/{editionId}`.

**Thanh toán (thành viên)**

1. Địa chỉ 3 cấp (cũ): `GET /api/geo/provinces` → `/provinces/{id}/districts` → `/districts/{id}/wards`; lưu bằng `POST /api/addresses`. Địa chỉ 2 cấp (khi `ADDRESS_MODEL_V2` bật): `GET /api/geo/v2/provinces` → `/v2/provinces/{id}/wards` (`wardCode` là chuỗi số), rồi `POST /api/addresses` chỉ gửi `ghnProvinceId` + `ghnWardCode`, **không gửi** `ghnDistrictId`; địa chỉ lưu có `district = null`, `ghnDistrictId = null`. Hai mô hình dùng chung `ghnProvinceId`/`ghnWardCode` nhưng danh mục khác nhau, đừng trộn mã. Khách vãng lai gửi `address` theo cùng quy tắc. Chuyển địa chỉ cũ sang 2 cấp: `GET /api/addresses/{id}/v2-suggestions` trả `{ province, wards[] }` (trùng tên, có thể rỗng) để điền sẵn form, rồi `PATCH /api/addresses/{id}` với `ghnProvinceId` + `ghnWardCode` mới.
2. `POST /api/checkout/quote` `{ addressId, phone?, discountCode?, fulfillment: SHIP|PICKUP }` → items, phí ship, giảm giá, `total`.
3. `POST /api/orders` kèm header **`Idempotency-Key: <uuid mới cho mỗi lần bấm đặt>`**, body `{ paymentMethod: COD|SEPAY, expectedTotal: <total từ bước 2>, addressId, ... }`. Nếu giá đã đổi thì BE trả `QUOTE_CHANGED`.
4. `SEPAY`: `GET /api/orders/{orderId}/payment` → `{ amount, bank, accountNo, accountName, content, qrUrl }`. Hiện `qrUrl` làm ảnh QR, poll `GET /api/orders/{orderId}` mỗi 3–5 giây đến khi `paymentStatus = PAID`. Đơn quá hạn thanh toán sẽ tự hủy (`EXPIRED`).
5. Theo dõi đơn: `GET /api/orders`, `POST /api/orders/{id}/cancel`, `PATCH /api/orders/{id}/address`.

**Khách vãng lai (không đăng nhập)**

- `POST /api/guest/checkout/quote` rồi `POST /api/guest/orders` (có `phone, name, address{ghn ids}`).
- Xác thực SĐT bằng OTP: `/api/guest/phone/otp` → `/api/guest/phone/verify` (cần SMS thật; dev xem console).
- Tra cứu đơn: `/api/guest/orders/lookup/otp` → `/verify`; xem đơn `GET /api/guest/orders/{id}`.
- `turnstileToken` (captcha Cloudflare) là tùy chọn khi dev.

**Khác**

- Đánh giá `/api/reviews`, mã giảm giá `POST /api/discount-codes/validate`.
- Đổi trả `/api/returns`, hoàn tiền `/api/refunds` (khách nhập tài khoản nhận tiền bằng `PUT /api/refunds/{id}/account`), liên hệ `POST /api/support`.

## Nội dung công khai (không cần đăng nhập)

- `GET /api/content/pages?kind=POLICY|FAQ|INFO` danh sách trang đã xuất bản (không có `body`); `GET /api/content/pages/{slug}` trả `body`. `body` là **Markdown thuần**: FE phải render bằng trình Markdown tắt HTML thô (ví dụ `react-markdown`, không bật `rehype-raw`), không gán thẳng vào `innerHTML`.
- `GET /api/content/banners?position=HOME_HERO|HOME_STRIP` banner đang chạy, đã sắp theo `sortOrder`; `GET /api/content/site` tên pháp nhân, MST, địa chỉ, liên hệ, đầu mối khiếu nại, `complaintResponseDays`, `tradeNoticeUrl` (dấu đã thông báo Bộ Công Thương) để hiện ở chân trang.
- Quản trị (quyền `content.manage`): `/api/admin/content/pages|banners` (GET, POST, PATCH `/:id`, DELETE `/:id`), `PUT /api/admin/content/site` (gửi `null` để xóa một trường). Slug trang: chữ thường, số, gạch ngang; trùng slug trả `409 PAGE_SLUG_TAKEN`. Ảnh banner chỉ nhận URL `http(s)` (upload lên CDN/R2 trước).

## Luồng nhân viên / admin

- Cùng `POST /api/auth/login`. Nhân viên bật 2FA thì login cần `otp`. `GET /api/auth/me` trả `permissions`: kiểm tra quyền để hiện menu (`catalog.manage`, ...).
- Nhóm endpoint: `/api/admin/*` (88: sách, danh mục, tài khoản, báo cáo, tham số), `/api/staff/*` (44: đơn, đóng gói, vận đơn, quầy), `/api/suppliers`, `/api/import-vouchers`, `/api/purchase-orders`, `/api/inventory`, ...
- **Thêm sách bằng ISBN:** `GET /api/admin/editions/lookup?isbn=` → điền form (`source`: `INTERNAL` nghĩa là sách đã có; `NONE` thì nhập tay) → nhập giá → `POST /api/admin/editions` (kèm `coverImageUrl` từ lookup; BE tự tải bìa, kết quả có `coverImported`).
- Upload bìa: `POST /api/admin/editions/{id}/cover` (multipart, trường `cover`).
- Phiếu nhập: FE tự đọc Excel rồi gửi JSON lên BE.

## Chạy thử khi chưa có dịch vụ ngoài

- **Webhook thủ công:** vẫn dùng được `curl` tới `/api/webhooks/sepay` với `Authorization: Apikey $SEPAY_API_KEY`, body `{"id": 1001, "transferAmount": 120000, "content": "DHXXXXXXXX"}` (mỗi lần `id` khác).
- **GHN:** cần `GHN_TOKEN` để tính phí và tạo vận đơn; không có thì chọn `fulfillment: PICKUP` hoặc thanh toán sẽ lỗi ở bước tính phí.
- **Email:** không cấu hình SMTP thì mã xác thực chỉ có trong outbox/log; dùng tài khoản mẫu trong `db/demo/R__demo.sql` (`admin@demo.vn`, `kho@demo.vn`, `khach1..3@demo.vn`, mật khẩu `Demo12345`).

## Bảng dữ liệu admin (`FE/`)

- Chạy: `cd FE && npm i && npm run dev` (proxy `/api` sang `localhost:3000`); sinh type: `npm run typegen`.
- `FE/src/pages/admin/screen/DataTable.tsx`: TanStack Table v8 + react-query, chế độ server-side. Trạng thái bảng ánh xạ thẳng vào query: `page`, `pageSize` (1–100), `sort` (`field` hoặc `-field`), `q`, cùng bộ lọc tùy trang (`status`, `from`, `to`...).
- Thêm màn mới: thêm một mục vào `FE/src/pages/admin/screen/screens.ts` (`endpoint`, `columns`, `filters`, `sort`). Thao tác theo dòng khai báo trong `actions` của `screens.ts` (`path` có dạng `/api/.../{id}/verb`, `when` lọc theo trạng thái dòng, `fields` là form, `perm` riêng nếu khác quyền màn): hiện có hoàn tiền (đã chuyển khoản), đổi trả (duyệt/từ chối), hỗ trợ (trả lời), ngoại lệ (giải quyết), phiếu nhập (xác nhận/hủy), báo giá (gửi/hủy). Mỗi màn khai báo `perm` (quyền của route BE); menu tự ẩn màn không đủ quyền theo `permissions` từ `/api/auth/me`, token hết hạn (401) thì về đăng nhập. Cột chỉ đặt `sortable` khi khóa đó có trong whitelist `*_SORT` của BE, nếu không BE trả `400 INVALID_SORT`. 12 màn hiện có: đơn hàng, khách hàng, tồn kho, NCC, phiếu nhập, đặt hàng NCC, trả hàng NCC, hoàn tiền, đổi trả, hỗ trợ, báo giá, ngoại lệ.
- Danh sách dùng keyset (`orders?cursor=`, `audit-logs`, `movements`) không có `total`, không dùng DataTable phân trang số.
