import { Link, NavLink, Navigate, Outlet, useLocation } from 'react-router-dom';
import { token } from '../../api';
import { useMe } from '../../hooks';

const GROUPS: { title: string; tabs: [string, string, string, string][] }[] = [
  { title: 'Tổng quan', tabs: [['dashboard', '🏠', 'Tổng quan', 'todo.view']] },
  {
    title: 'Bán hàng',
    tabs: [
      ['books', '📚', 'Sách', 'catalog.manage'],
      ['orders', '🧾', 'Đơn hàng', 'order.read'],
      ['pos', '🏪', 'POS', 'pos.sell'],
      ['returns', '↩️', 'Đổi trả', 'return.manage'],
      ['refunds', '💸', 'Hoàn tiền', 'finance.refund'],
      ['data/customers', '👤', 'Khách hàng', 'customer.read'],
      ['data/quotations', '📝', 'Báo giá sỉ', 'quote.manage'],
    ],
  },
  {
    title: 'Kho',
    tabs: [
      ['inventory', '📦', 'Tồn kho', 'inventory.read'],
      ['purchasing', '🚚', 'Nhập hàng', 'inventory.write'],
      ['stock-issues', '📤', 'Xuất kho', 'inventory.read'],
      ['stocktakes', '📋', 'Kiểm kê', 'inventory.read'],
      ['locations', '🗄️', 'Vị trí kho', 'inventory.read'],
      ['lots', '🏷️', 'Lô hàng', 'inventory.read'],
      ['suppliers', '🏭', 'Nhà cung cấp', 'supplier.read'],
      ['data/supplier-returns', '↪️', 'Trả hàng NCC', 'inventory.read'],
    ],
  },
  {
    title: 'Marketing & CSKH',
    tabs: [
      ['promotions', '🏷️', 'Khuyến mãi', 'marketing.manage'],
      ['discount-codes', '🎟️', 'Mã giảm giá', 'marketing.manage'],
      ['bundles', '🎁', 'Combo sách', 'marketing.manage'],
      ['data/gifts', '🎀', 'Quà tặng kèm', 'marketing.manage'],
      ['data/customer-groups', '👥', 'Nhóm khách hàng', 'marketing.manage'],
      ['reviews', '⭐', 'Đánh giá', 'review.moderate'],
      ['support', '💬', 'CSKH', 'support.manage'],
    ],
  },
  {
    title: 'Danh mục & nội dung',
    tabs: [
      ['data/authors', '✍️', 'Tác giả', 'catalog.manage'],
      ['data/publishers', '🏢', 'Nhà xuất bản', 'catalog.manage'],
      ['data/categories', '🗂️', 'Danh mục sách', 'catalog.manage'],
      ['data/series', '📑', 'Bộ sách', 'catalog.manage'],
      ['data/content-pages', '📄', 'Trang chính sách / FAQ', 'content.manage'],
      ['data/content-banners', '🖼️', 'Banner', 'content.manage'],
      ['site', '🏪', 'Thông tin người bán', 'content.manage'],
    ],
  },
  {
    title: 'Tài chính',
    tabs: [
      ['revenue', '📈', 'Doanh thu', 'finance.report'],
      ['reconcile', '🧮', 'Đối soát', 'finance.reconcile'],
    ],
  },
  {
    title: 'Hệ thống',
    tabs: [
      ['exceptions', '⚠️', 'Ngoại lệ', 'exception.manage'],
      ['staff', '👥', 'Nhân viên', 'staff.manage'],
      ['params', '⚙️', 'Tham số', 'system.manage'],
      ['data/audit-logs', '🕵️', 'Nhật ký thao tác', 'audit.read'],
    ],
  },
];

export default function AdminLayout() {
  const { data: me, isLoading } = useMe();
  const { pathname } = useLocation();
  if (!token.get()) return <Navigate to="/login?next=/admin" />;
  if (isLoading || !me) return <p className="p-6 text-stone-500">Đang tải...</p>;
  if (me.role === 'CUSTOMER') return <Navigate to="/" />;
  if (pathname.replace(/\/$/, '') === '/admin/pos') return <Outlet />;
  const groups = GROUPS.map((g) => ({ ...g, tabs: g.tabs.filter(([, , , p]) => me.permissions?.includes(p)) })).filter((g) => g.tabs.length);
  const tabs = groups.flatMap((g) => g.tabs);
  if (pathname.replace(/\/$/, '') === '/admin' && tabs.length) return <Navigate to={tabs[0][0]} replace />;
  const link = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm transition ${isActive ? 'bg-amber-100 font-semibold text-amber-800' : 'text-stone-600 hover:bg-stone-100'}`;
  return (
    <div className="min-h-screen bg-stone-50 md:flex">
      <aside className="border-b bg-white md:sticky md:top-0 md:h-screen md:w-60 md:shrink-0 md:overflow-y-auto md:border-b-0 md:border-r">
        <Link to="/" className="flex items-center gap-2 px-4 py-4 text-lg font-extrabold text-amber-700">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-amber-600 text-white">📖</span>
          Bookora
          <span className="rounded bg-stone-100 px-1.5 py-0.5 text-xs font-medium text-stone-500">Admin</span>
        </Link>
        <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:block md:space-y-4 md:overflow-visible md:pb-6">
          {groups.map((g) => (
            <div key={g.title} className="flex gap-1 md:block md:space-y-0.5">
              <p className="hidden px-3 pb-1 text-xs font-semibold uppercase tracking-wider text-stone-400 md:block">{g.title}</p>
              {g.tabs.map(([to, icon, label]) => (
                <NavLink key={to} to={to} className={link}>
                  <span>{icon}</span>
                  {label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <main className="min-w-0 flex-1 px-4 py-6 md:px-8">{tabs.length ? <Outlet /> : <p className="text-stone-500">Tài khoản chưa có quyền nào.</p>}</main>
    </div>
  );
}
