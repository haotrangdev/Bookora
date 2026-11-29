# support

form liên hệ CSKH gắn mã đơn (`POST /api/support`), nhân viên xem/trả lời qua email `/api/staff/support` Mỗi yêu cầu có hạn phản hồi `dueAt` (theo `SiteInfo.complaintResponseDays`); job `ticket-overdue` báo ngoại lệ `TICKET_OVERDUE`

## File chính

`support.service.js`
