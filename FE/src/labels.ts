export const ORDER_STATUS: Record<string, string> = {
  PENDING_PAYMENT: 'Chờ thanh toán',
  CONFIRMED: 'Đã xác nhận',
  PACKING: 'Đang đóng gói',
  COMPLETED: 'Hoàn tất',
  CANCELLED: 'Đã hủy',
  EXPIRED: 'Hết hạn thanh toán',
  RETURNED: 'Hoàn hàng',
  RETURNED_TO_WAREHOUSE: 'Hàng hoàn về kho',
};
export const PAYMENT_STATUS: Record<string, string> = {
  UNPAID: 'Chưa thanh toán',
  PAID: 'Đã thanh toán',
  COD_COLLECTED: 'Đã thu COD',
  FAILED: 'Thanh toán lỗi',
  EXPIRED: 'Hết hạn',
  REFUND_PENDING: 'Chờ hoàn tiền',
  REFUNDED: 'Đã hoàn tiền',
};
export const RETURN_STATUS: Record<string, string> = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt, chờ gửi hàng về',
  REJECTED: 'Bị từ chối',
  COMPLETED: 'Hoàn tất',
  EXPIRED: 'Quá hạn gửi hàng',
};
export const RETURN_REASON: Record<string, string> = {
  DEFECT: 'Sách bị lỗi in',
  WRONG_ITEM: 'Giao sai sách',
  DAMAGED_IN_TRANSIT: 'Hư hỏng khi vận chuyển',
  MISSING_ITEM: 'Thiếu hàng trong đơn',
  CHANGED_MIND: 'Đổi ý (khách chịu phí ship)',
};
export const SUPPORT_CATEGORY: Record<string, string> = { ORDER: 'Đơn hàng', RETURN: 'Đổi trả', PAYMENT: 'Thanh toán', OTHER: 'Khác' };

export const label = (map: Record<string, string>, key?: string | null) => (key ? (map[key] ?? key) : '—');
export const DOC_STATUS: Record<string, string> = {
  DRAFT: 'Nháp',
  CONFIRMED: 'Đã nhập kho',
  CANCELLED: 'Đã hủy',
  OPEN: 'Đang mở',
  PARTIALLY_RECEIVED: 'Nhận một phần',
  RECEIVED: 'Đã nhận đủ',
  AUTO_CLOSED: 'Tự đóng',
  SHORT_CLOSED: 'Đóng thiếu',
};

const ENUM_VI: Record<string, string> = {
  ...ORDER_STATUS,
  ...PAYMENT_STATUS,
  ...RETURN_STATUS,
  ...DOC_STATUS,
  CONFIRMED: 'Đã xác nhận',
  ACTIVE: 'Hoạt động',
  INACTIVE: 'Tạm ngưng',
  UNVERIFIED: 'Chưa xác thực',
  LOCKED: 'Đã khóa',
  AWAITING_TRANSFER: 'Chờ chuyển khoản',
  SENT: 'Đã gửi',
  ACCEPTED: 'Đã chấp nhận',
  IN_PROGRESS: 'Đang xử lý',
  CLOSED: 'Đã đóng',
  RESOLVED: 'Đã giải quyết',
  AUTO_RESOLVED: 'Tự giải quyết',
  below_min: 'Dưới mức tồn tối thiểu',
  out_of_stock: 'Hết hàng',
  POLICY: 'Chính sách',
  FAQ: 'Câu hỏi thường gặp',
  INFO: 'Thông tin',
  HOME_HERO: 'Trang chủ: banner lớn',
  HOME_STRIP: 'Trang chủ: dải banner',
  '1': 'Có',
  COD: 'Thanh toán khi nhận hàng',
  SEPAY: 'Chuyển khoản ngân hàng',
  REFUND: 'Hoàn tiền',
  EXCHANGE: 'Đổi hàng',
  FORWARD: 'Giao hàng',
  RETURN_PICKUP: 'Thu hồi hàng trả',
  WAITING_PICKUP: 'Chờ lấy hàng',
  DELIVERING: 'Đang giao',
  DELIVERED: 'Đã giao',
  RETURNING: 'Đang hoàn về',
  DAMAGED: 'Hư hỏng',
  LOST: 'Thất lạc',
  OVERPAID: 'Khách chuyển dư',
  RETURN_SHIPBACK: 'Hoàn phí gửi hàng trả',
  GHN_CANCELLED: 'GHN hủy vận đơn',
  GHN_CLAIM_FAILED: 'Khiếu nại GHN thất bại',
  GHN_LOST: 'GHN làm thất lạc hàng',
  GHN_RECONCILE_COD: 'Đối soát COD với GHN',
  GUEST_PHONE_CONFLICT: 'Trùng SĐT khách vãng lai',
  RECONCILE_MISMATCH: 'Lệch đối soát',
  RETURN_AWAITING_RECEIPT: 'Chờ nhận hàng đổi trả',
  RETURN_PICKUP_FAILED: 'Thu hồi hàng đổi trả thất bại',
  UNKNOWN_SEPAY_TXN: 'Giao dịch SePay chưa khớp đơn',
  EDITION_RECALLED: 'Thu hồi ấn bản',
};
export const vi = (v: unknown) => {
  const k = String(v ?? '');
  return ENUM_VI[k] ?? k;
};
