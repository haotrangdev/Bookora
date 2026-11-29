# Bookora

Web bán sách: `BE/` (Node 20 + Express 5 + MySQL 8), `FE/` (React 19 + Vite + Tailwind 4), `db/` (Flyway + dữ liệu demo). Quy ước từng phần: `CLAUDE.md` trong thư mục đó.

```bash
cd BE && cp .env.example .env && npm i
npm run db:up                    # MySQL :3307 + migrate + demo (docker-compose.yml gốc)
npm run dev                      # API :3000, tài liệu /api/docs
npm run seed:demo                # tùy chọn: ~60 đơn + đánh giá qua API (--orders N, --force)
cd ../FE && npm i && npm run dev # :5173
```

Tài khoản demo (mật khẩu `Demo12345`): `admin@demo.vn`, `kho@demo.vn`, `khach1..8@demo.vn`, `thungan1@demo.vn`, `quanly@demo.vn`.
Admin đầu tiên cho môi trường thật: đặt `ADMIN_EMAIL`, `ADMIN_PASSWORD` rồi `npm run create-admin`.

Test: `npm run db:test:up` rồi `npm test`. Lint/format: `npm run check`.
Chạy cả stack trong Docker: `docker compose up`.
