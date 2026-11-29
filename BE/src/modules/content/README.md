# content

CMS tối thiểu: trang chính sách/FAQ/giới thiệu (`ContentPage`, nội dung Markdown, chỉ trang `isPublished` hiện công khai), banner trang chủ (`Banner`, lọc đang bật + trong thời gian chạy), thông tin người bán và đầu mối khiếu nại (`SiteInfo`, một dòng). Công khai `GET /api/content/{pages,pages/:slug,banners,site}`; quản trị `/api/admin/content/*` (quyền `content.manage`, ghi `AuditLog` cả nội dung cũ/mới)

## File chính

`content.query.js`, `content.service.js`
