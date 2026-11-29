# FE

React 19 + Vite + Tailwind 4 + react-router 6 + TanStack Query/Table. TypeScript. Lệnh trong `FE/`: `npm run dev` (proxy `/api`, `/uploads` sang BE), `npm run build` (tsc + vite), `npm run typegen` (`../BE/openapi.json` → `src/schema.d.ts`).

## `src/`

| Đường dẫn                    | Vai trò                                                                                                                                                                                                                                   |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `main.tsx`, `App.tsx`        | Bootstrap + toàn bộ route (khách, `/account/*`, `/admin/*`, `/read/:editionId`)                                                                                                                                                           |
| `api.ts`                     | `api`/`get`/`upload`/`download`, `qs` (object → query string), `token`, `ApiError` (BE trả `{ error: { code, message, details } }`)                                                                                                       |
| `hooks.ts`                   | Hook react-query dùng chung: `useMe`, `useConfig`, `useCart`, `useBooks`, `useFacets`…                                                                                                                                                    |
| `types.ts`                   | Kiểu dữ liệu viết tay (`Paged`, `Me`, `BookItem`, `Cart`…); `openapi.json` mới có response schema cho 13/374 endpoint nên chưa thay bằng `typegen` được                                                                                   |
| `format.ts`                  | Định dạng dùng chung: `vnd` (tiền), `dt`/`d` (ngày giờ/ngày), `num` (số). Không gọi `toLocaleString('vi-VN')` trực tiếp                                                                                                                   |
| `labels.ts`                  | Nhãn tiếng Việt cho trạng thái BE (khóa lạ thì hiện nguyên mã)                                                                                                                                                                            |
| `components/`                | Component dùng chung và của storefront; `ui.tsx` = class `input`/`btn`, `Err`, `Empty`, `Loading`, `Badge`, `Pager`                                                                                                                       |
| `pages/*.tsx`                | Trang khách; `pages/account/`, `pages/guest/` theo nhóm; `pages/book/` = các khối của `BookDetail` (`Info`, `Compare`, `Description`, `Reviews`, `BuyBox`)                                                                                |
| `pages/admin/`               | Trang quản trị; `AdminLayout` (menu ẩn theo `permissions`), `kit.tsx` (hook + helper admin: `usePaged`, `useGet`, `useAct`, `qs`, `today`), `charts.tsx`                                                                                  |
| `pages/admin/screen/`        | Màn bảng khai báo: `screens.ts` (ghép cấu hình + `actions`), `base.ts` (màn chính), `catalog.ts` (danh mục/nội dung + `crud`), `types.ts`, `ScreenPage`, `DataTable`, `ActionDialog`, `OrderDetail`, `VoucherDetail`, `RefundBatchDialog` |
| `pages/admin/Stocktakes.tsx` | Phiên kiểm kê: danh sách (`/admin/stocktakes`) + chi tiết đếm/đối chiếu/duyệt (`/admin/stocktakes/:id`)                                                                                                                                   |
| `pages/admin/pos/`           | POS bán tại quầy (`Sell`, `Sales`, `Shift`, `Held`, `Customer`, `Receipt`…)                                                                                                                                                               |
| `index.css`                  | Tailwind + style riêng cho `.screen` của màn bảng admin                                                                                                                                                                                   |

## Quy ước

- Gọi API qua `api.ts`; trạng thái server qua react-query (`retry: false`, `refetchOnWindowFocus: false`); không thêm state manager.
- Thêm trang khách: file ở `pages/`, thêm `<Route>` trong `App.tsx`.
- Thêm trang admin: file ở `pages/admin/`, thêm vào object `admin` trong `App.tsx` (key = đường dẫn), thêm mục menu trong `AdminLayout`.
- Thêm màn bảng admin đơn giản: thêm một mục vào `pages/admin/screen/base.ts` hoặc `catalog.ts` (`crud(...)` cho thêm/sửa/xóa); route `/admin/data/:id` tự có. Field `edition`/`datetime` dùng được cho mọi action.
- Class Tailwind dùng lại `input`, `btn`, `btnGhost` từ `components/ui.tsx`.
- Hỏi người dùng/xác nhận: `const { ask, confirm } = useDialogs()` (`components/Dialogs.tsx`, Radix Dialog). `await ask({ title, fields })` trả `Record<string,string> | null`; `await confirm('...', { danger: true })` trả `boolean`. Không dùng `window.prompt/confirm`.
- Không viết comment trong code.
- Hợp đồng API: `../BE/openapi.json`; luồng chính: `../BE/docs/fe-guide.md`.
- Tài khoản demo: `admin@demo.vn`, `kho@demo.vn`, `khach1@demo.vn` / `Demo12345`.
