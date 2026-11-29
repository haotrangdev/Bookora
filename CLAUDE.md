# Bookora — web bán sách (monorepo)

| Thư mục | Nội dung                                                                    | Đọc                    |
| ------- | --------------------------------------------------------------------------- | ---------------------- |
| `BE/`   | Node 20 + Express 5 + MySQL 8, theo module nghiệp vụ                          | `BE/CLAUDE.md`         |
| `FE/`   | React 19 + Vite + Tailwind 4 (khách, tài khoản, admin, POS)                 | `FE/CLAUDE.md`         |
| `db/`   | Flyway migrations (`V<n>__*.sql`) và dữ liệu demo (compose ở thư mục gốc) | `db/CLAUDE.md`         |

## Chạy nhanh

```bash
cd BE && npm i && cp .env.example .env
npm run db:up        # MySQL :3307 + migrate + demo
npm run dev          # API :3000 (/api/docs)
cd ../FE && npm i && npm run dev   # :5173
```

Test BE: `npm run db:test:up` rồi `npm test` (hoặc `npm run test:one -- "test/<module>/*.test.js"`). Lint/format: `npm run check`.

## Cách làm việc với repo

- Việc ở BE: mở `BE/src/modules/<tên>/README.md` trước, rồi `index.js` và file `*.service.js`/`*.query.js` của module. Không đọc cả `docs/features.md`, chỉ mở mục liên quan.
- Việc ở FE: tìm trang trong `FE/src/pages/`, route ở `FE/src/App.tsx`.
- Đổi schema DB: thêm `db/migrations/V<n+1>__*.sql`, không sửa migration đã áp.
- Đổi route/zod schema BE: chạy `npm run openapi:export` và commit `BE/openapi.json`; FE `npm run typegen`.
- File SQL/test lớn: dùng `grep -n` để tìm đoạn cần, đừng đọc cả file.
- Không viết comment trong code, code ngắn gọn, ưu tiên thư viện có sẵn.
