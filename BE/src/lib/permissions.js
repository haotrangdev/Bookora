import { ROLE } from '../constants.js';
export const PERMS = Object.freeze({
  'todo.view': 'Xem việc cần làm hôm nay',
  'order.read': 'Xem đơn hàng',
  'order.manage': 'Xử lý đơn: đóng gói, giao, hủy, sửa địa chỉ',
  'return.manage': 'Duyệt và nhận hàng đổi trả',
  'support.manage': 'Trả lời CSKH',
  'customer.read': 'Xem hồ sơ khách hàng',
  'review.moderate': 'Ẩn/hiện đánh giá',
  'pos.sell': 'Bán tại quầy, mở/chốt ca',
  'pos.discount': 'Giảm giá tay tại quầy',
  'inventory.read': 'Xem tồn kho',
  'inventory.write': 'Nhập kho, đặt NCC, kiểm kê, điều chỉnh tồn',
  'inventory.approve': 'Duyệt kết quả kiểm kê (chênh lệch tồn kho)',
  'inventory.cost': 'Điều chỉnh giá nhập (giá vốn)',
  'supplier.read': 'Xem nhà cung cấp và công nợ',
  'supplier.write': 'Thêm/sửa/xóa nhà cung cấp',
  'supplier.pay': 'Ghi nhận thanh toán công nợ NCC',
  'catalog.manage': 'Sách, ấn bản, giá bán, danh mục, tác giả, NXB',
  'quote.manage': 'Báo giá khách sỉ/tổ chức',
  'marketing.manage': 'Khuyến mãi và mã giảm giá',
  'content.manage': 'Trang chính sách, FAQ, banner, thông tin người bán',
  'finance.report': 'Báo cáo doanh thu',
  'finance.refund': 'Hoàn tiền khách',
  'finance.reconcile': 'Đối soát SePay, COD',
  'exception.manage': 'Xử lý hàng đợi ngoại lệ',
});

export const ADMIN_ONLY = Object.freeze({
  'staff.manage': 'Tạo/sửa nhân viên, phân quyền',
  'account.lock': 'Khóa/mở khóa tài khoản',
  'system.manage': 'Tham số hệ thống, đồng bộ địa lý',
  'audit.read': 'Xem nhật ký thao tác',
  'pos.report': 'Báo cáo ca thu ngân',
  'finance.replay': 'Phát lại giao dịch SePay thiếu (đánh dấu đơn đã thanh toán)',
});

export const ALL_PERMS = Object.freeze([...Object.keys(PERMS), ...Object.keys(ADMIN_ONLY)]);
export const GRANTABLE = new Set(Object.keys(PERMS));

const GENERAL = [
  'todo.view',
  'order.read',
  'order.manage',
  'return.manage',
  'support.manage',
  'pos.sell',
  'inventory.read',
  'inventory.write',
  'supplier.read',
  'supplier.write',
  'supplier.pay',
];

export const JOB_ROLES = Object.freeze({
  GENERAL: { name: 'Nhân viên (mặc định)', perms: GENERAL },
  MANAGER: { name: 'Quản lý cửa hàng', perms: Object.keys(PERMS) },
  WAREHOUSE: {
    name: 'Thủ kho',
    perms: ['todo.view', 'order.read', 'order.manage', 'return.manage', 'inventory.read', 'inventory.write', 'supplier.read'],
  },
  CASHIER: { name: 'Thu ngân', perms: ['todo.view', 'pos.sell', 'inventory.read'] },
  SUPPORT: { name: 'CSKH', perms: ['todo.view', 'order.read', 'return.manage', 'support.manage', 'customer.read', 'review.moderate'] },
  ACCOUNTANT: {
    name: 'Kế toán',
    perms: [
      'todo.view',
      'order.read',
      'inventory.read',
      'inventory.cost',
      'supplier.read',
      'supplier.pay',
      'finance.report',
      'finance.refund',
      'finance.reconcile',
      'exception.manage',
    ],
  },
});

export const isJobRole = (v) => Object.hasOwn(JOB_ROLES, v);

export function effectivePerms(role, jobRole, overrides = []) {
  if (role === ROLE.ADMIN) return new Set(ALL_PERMS);
  if (role !== ROLE.STAFF) return new Set();
  const set = new Set(JOB_ROLES[jobRole]?.perms ?? GENERAL);
  for (const { permission, effect } of overrides) {
    if (!GRANTABLE.has(permission)) continue;
    if (effect === 'GRANT') set.add(permission);
    else set.delete(permission);
  }
  return set;
}
