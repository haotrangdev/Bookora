# catalog

- tìm kiếm/lọc/chi tiết sách, gợi ý sách (`recommend.query.js`), quản trị ấn bản (giá, trạng thái), tạo sách không bắt buộc ISBN (bỏ trống => mã nội bộ `29…`, `internalIsbn` ở `utils/text.js`) và không bắt buộc tác giả
- công khai thêm `/api/publishers`, `/api/series`, `/api/tags` (+ `/:id/books`, `taxonomy.query.js`)
- tra ISBN để tự điền form thêm sách (`isbn.lookup.js`, `GET /api/admin/editions/lookup?isbn=`: DB nội bộ → Google Books → Open Library → `NONE`; không lấy giá bìa; chỉ trả dữ liệu, nhân viên xem lại rồi mới `POST /api/admin/editions`)
- vị trí kệ (sách giấy): `Shelf` (`code`, `zone`, `tiers` = số tầng, `slots` = số ô mỗi tầng) + `Edition.shelfId/shelfTier/shelfSlot`. Một ô chứa một ấn bản (khóa duy nhất `uq_edition_shelf_pos`), số cuốn trưng bày là tồn kho. Tầng và ô phải đi cùng nhau, không vượt `tiers`/`slots`, ebook không có kệ; đổi/bỏ kệ thì tầng/ô bị xóa. Cột `Shelf.floor` cũ luôn là 1 và không dùng (cửa hàng một tầng). Sửa qua `PATCH /api/admin/editions/:id/details` (`shelfId`, `shelfTier`, `shelfSlot`)

## File chính

`catalog.service.js`

## Hiệu năng tìm kiếm và danh sách

- Từ khóa (từ 3 ký tự) là một `JOIN` tập `editionId` khớp tiêu đề/tác giả/NXB/ISBN kèm hint `JOIN_ORDER(h, e)`; dưới 3 ký tự dùng `WHERE` khử tương quan (`textSearchWhere`). Hai nhánh phải giữ cùng ngữ nghĩa, test ở `test/catalog/search.test.js`.
- `findListRows` chạy hai bước: chọn `editionId` đã sắp xếp trên hàng hẹp (`SORTS` khai báo cột/join phụ cho từng kiểu sort), rồi nạp chi tiết cho các hàng của trang.
- `sales.sql.js`: `soldByEdition(90|365)` đọc `EditionSold` (làm mới bởi `refreshEditionSold`, job `edition-sold`, trễ tối đa 5 phút); cửa sổ khác tính trực tiếp từ đơn.

