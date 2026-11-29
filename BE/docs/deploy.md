# Triển khai (T35)

## Chạy

- `docker build -t bookora-be BE` rồi chạy với biến môi trường theo `BE/.env.example` (bắt buộc ở production: `JWT_SECRET` ≥ 32 ký tự, `DATA_ENC_KEY`, `DB_*`, `TURNSTILE_SECRET`, `SEPAY_*`, `GHN_*`).
- DB: Flyway áp `db/migrations` (tự chạy trong bước deploy, xem mục CD). Không nạp `db/demo`. Tạo admin: `docker run --rm --env-file .env bookora-be node scripts/create-admin.js` (cần `ADMIN_EMAIL`, `ADMIN_PASSWORD`).
- File: đặt `STORAGE_DRIVER=s3` (R2/S3/MinIO); container không giữ dữ liệu. Nhiều instance chạy được: job có khóa `GET_LOCK`, riêng giới hạn đặt đơn vãng lai theo IP đếm trong bộ nhớ từng instance.
- `GET /health` dùng cho health check của nền tảng.

## CD (GitHub Actions)

Luồng: `lint` ‖ `test` ‖ `security` → `docker` (build, chạy thử `/health` + `/api/books` trên DB đã migrate, Trivy, push GHCR tag `sha-<commit>`) → `deploy` (workflow `deploy.yml`, environment `production`).

`deploy.sh` trên server: nhớ tag đang chạy (`.current` → `.previous`), dump DB (giữ 10 bản gần nhất trong `backups/`), `flyway migrate`, `up --wait api` (healthcheck), smoke nội bộ; lỗi thì tự quay về `.previous`. Sau đó runner gọi `$APP_URL/health` qua domain công khai; lỗi thì chạy `deploy.sh rollback`.

Cài một lần:

- Server: Docker + Compose, user deploy thuộc nhóm `docker`, thư mục `$DEPLOY_PATH` có file `.env` (mẫu `deploy/.env.example`, đặt `DB_*` trỏ MySQL managed). Reverse proxy trỏ vào `127.0.0.1:3000`.
- GitHub → Settings → Environments → `production` (bật Required reviewers nếu muốn duyệt tay): secrets `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_PATH`, `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS` (`ssh-keyscan -t ed25519 host`); variable `APP_URL`; tùy chọn secret `NOTIFY_WEBHOOK_URL` (webhook Slack hoặc Discord) để nhận báo khi deploy lỗi.
- Rollback tay: Actions → Deploy → Run workflow, nhập tag cũ, để `migrate` tắt.
- Migration chỉ tiến, không tự lùi: viết tương thích bản app trước (thêm cột nullable/mặc định trước, xóa sau một đợt). Hỏng nặng thì khôi phục từ `backups/` hoặc snapshot của nhà cung cấp.

## Bảo mật cấu hình (production, app từ chối khởi động nếu thiếu)

- `JWT_SECRET` và `DATA_ENC_KEY`: mỗi biến ≥ 32 ký tự, **khác nhau**. `DATA_ENC_KEY` mã hóa số tài khoản hoàn tiền và khóa TOTP của admin: mất khóa là không giải mã được (không có cách khôi phục), nên lưu bản sao ở nơi tách khỏi DB. Đổi `JWT_SECRET` chỉ đăng xuất mọi người, không ảnh hưởng dữ liệu mã hóa.
- Xoay `DATA_ENC_KEY`: đặt khóa mới vào `DATA_ENC_KEY`, khóa cũ vào `DATA_ENC_KEY_PREV` (nhiều khóa cách nhau dấu phẩy). Dữ liệu mới mã hóa bằng khóa mới, dữ liệu cũ vẫn đọc được; chỉ bỏ `DATA_ENC_KEY_PREV` sau khi mọi khoản hoàn tiền cũ đã `REFUNDED`.
- `TRUST_PROXY` phải đặt rõ: `0` chạy thẳng ra Internet; `1` sau một reverse proxy hoặc chỉ Cloudflare; `2` Cloudflare rồi nginx. Đặt thấp hơn số tầng proxy thật thì mọi khách bị tính chung một IP (giới hạn tốc độ chặn nhầm); đặt cao hơn thì khách giả được IP qua `X-Forwarded-For`. Kiểm tra sau khi triển khai: gọi `/api/auth/login` từ hai máy khác nhau, header `RateLimit` phải đếm riêng.
- Giới hạn tốc độ đếm trong bộ nhớ từng instance: chạy N instance thì hạn mức thực tế gấp N lần. Chấp nhận được ở quy mô nhỏ; cần giới hạn chính xác thì chuyển sang store dùng chung (Redis) hoặc đặt ở Cloudflare/nginx.
- Webhook GHN: gửi token trong header `X-Webhook-Token`. Production mặc định **không** nhận `?token=` (token lọt vào access log proxy). Nếu GHN không cấu hình được header, để nginx chuyển token thành header và không ghi query vào log:
  `location /api/webhooks/ghn { proxy_set_header X-Webhook-Token $arg_token; proxy_pass http://app; access_log off; }`
  rồi cấu hình GHN gọi `https://<domain>/api/webhooks/ghn?token=...`. Chỉ bật `GHN_WEBHOOK_ALLOW_QUERY_TOKEN=1` khi không có proxy nào đứng trước, và phải xoay token nếu từng lộ.

## Cơ sở dữ liệu

- Dùng MySQL 8 managed, tách khỏi máy chạy app; mật khẩu root khác `root`; `character-set-server=utf8mb4`, `collation-server=utf8mb4_0900_ai_ci`, `time_zone='+00:00'`.
- Sao lưu tự động hằng ngày + binlog; thử khôi phục ít nhất một lần trước khi mở bán.
- Bật slow query log (`long_query_time=1`), xem hằng tuần. `EXPLAIN` khoảng 10 truy vấn nóng: tìm sách, danh sách đơn, tồn kho, doanh thu.
- Cảnh báo hạ tầng: đĩa > 70%, kết nối > 80% `max_connections`, truy vấn > 5 giây.

## Trước khi mở bán

- SMS OTP: đặt `SMS_DRIVER=speedsms`, `SPEEDSMS_ACCESS_TOKEN`, `SPEEDSMS_SENDER`; chạy thử với tài khoản thật trước khi mở bán (chưa kiểm chứng).
- Cache 30–60 giây cho trang công khai (danh sách, chi tiết, sitemap) ở CDN/reverse proxy.
- Test tải nhỏ (k6 hoặc autocannon): đặt đồng thời cuốn cuối cùng, cả online lẫn POS.
