import { NavLink, Navigate, Outlet } from 'react-router-dom';
import { token } from '../../api';
import { useMe } from '../../hooks';

const LINKS = [
  ['/account', 'Hồ sơ', true],
  ['/account/addresses', 'Sổ địa chỉ', false],
  ['/account/follows', 'Đang theo dõi', false],
  ['/account/preorders', 'Báo có hàng', false],
  ['/orders', 'Đơn hàng', false],
  ['/account/returns', 'Đổi trả', false],
  ['/account/support', 'Hỗ trợ', false],
  ['/account/security', 'Bảo mật', false],
] as const;
const CUSTOMER_ONLY = new Set(['/account/follows', '/account/preorders']);

export default function AccountLayout() {
  const { data: me, isLoading } = useMe();
  if (!token.get()) return <Navigate to="/login?next=/account" />;
  if (isLoading || !me) return <p className="text-sm text-stone-500">Đang tải...</p>;
  return (
    <div className="grid gap-6 md:grid-cols-[200px_1fr]">
      <nav className="flex gap-2 overflow-x-auto md:flex-col md:gap-1">
        {LINKS.filter(([to]) => me.role === 'CUSTOMER' || !CUSTOMER_ONLY.has(to)).map(([to, text, end]) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              `whitespace-nowrap rounded px-3 py-2 text-sm ${isActive ? 'bg-amber-100 font-semibold text-amber-800' : 'text-stone-600 hover:bg-stone-100'}`
            }
          >
            {text}
          </NavLink>
        ))}
      </nav>
      <div className="min-w-0">
        <Outlet />
      </div>
    </div>
  );
}
