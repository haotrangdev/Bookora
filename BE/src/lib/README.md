# lib

Hạ tầng dùng chung nhiều module.

- `audit`: ghi `AuditLog` (`auditSystem` cho hành động tự động)
- `permissions`: danh sách quyền + bộ quyền mẫu theo vai trò nhân viên
- `params`: đọc `SystemParameter`
- `memo`: cache LRU theo TTL (danh sách xếp hạng, facets, phí GHN); không dùng cho dữ liệu phải đúng tức thì
- `mailer`: ghi `EmailOutbox`; bỏ qua địa chỉ `.invalid` của GUEST
- `sms`: driver console; test ghi vào `testSms`
- `turnstile`: Cloudflare Turnstile (`TURNSTILE_SECRET`)
- `notify`, `notification`: thông báo
- `storage`: put/remove/signedUrl/publicUrl; `STORAGE_DRIVER=local|s3`; link tải ký hết hạn `STORAGE_URL_TTL`
- `ghn`: client GHN; `sepay`: client SePay
- `integrationLog`: log gọi dịch vụ ngoài
