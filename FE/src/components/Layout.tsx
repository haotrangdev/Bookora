import { FormEvent, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { ErrorBoundary } from 'react-error-boundary';
import { token } from '../api';
import { useCart, useLogout, useMe } from '../hooks';
import Bell from './Bell';
import Footer from './Footer';
import MenuDrawer from './MenuDrawer';

export default function Layout() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { data: me } = useMe();
  const { data: cart } = useCart();
  const logout = useLogout();
  const [menuOpen, setMenuOpen] = useState(false);

  const search = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const q = new FormData(e.currentTarget).get('q');
    navigate(`/books?q=${encodeURIComponent(String(q ?? ''))}`);
  };

  const initial = (me?.profile?.fullName ?? me?.email ?? '?').trim().charAt(0).toUpperCase();
  const menu = 'block rounded px-3 py-2 hover:bg-amber-50 hover:text-amber-700';
  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 border-b bg-white/90 shadow-sm backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-3">
          <Link to="/" className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-amber-700">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-amber-600 text-lg text-white">📖</span>
            <span className="hidden sm:inline">Bookora</span>
          </Link>
          <button
            onClick={() => setMenuOpen(true)}
            aria-label="Danh mục"
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-xl hover:bg-amber-50"
          >
            ☰<span className="hidden text-sm font-medium md:inline">Danh mục</span>
          </button>
          <form onSubmit={search} className="relative flex-1">
            <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-stone-400">🔍</span>
            <input name="q" placeholder="Tìm sách, tác giả, ISBN..." className="w-full rounded-full border bg-stone-50 py-2 pl-10 pr-4 text-sm" />
          </form>
          <nav className="flex items-center gap-1 text-sm font-medium text-stone-700">
            <Link to="/books" className="hidden rounded-full px-3 py-1.5 hover:bg-amber-50 hover:text-amber-700 md:block">
              Sách giấy
            </Link>
            <Link to="/cart" className="relative rounded-full px-3 py-1.5 hover:bg-amber-50 hover:text-amber-700">
              🛒
              {!!cart?.itemCount && (
                <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-rose-600 px-1 text-xs font-semibold text-white">
                  {cart.itemCount}
                </span>
              )}
            </Link>
            {token.get() && me && <Bell />}
            {token.get() && me ? (
              <details className="relative">
                <summary className="grid h-9 w-9 cursor-pointer list-none place-items-center rounded-full bg-amber-100 font-semibold text-amber-800">
                  {initial}
                </summary>
                <div
                  className="absolute right-0 mt-2 w-56 rounded-xl border bg-white p-1 text-sm font-normal shadow-xl"
                  onClick={(e) => e.currentTarget.parentElement?.removeAttribute('open')}
                >
                  <p className="truncate px-3 py-2 text-xs text-stone-400">{me.profile?.fullName ?? me.email}</p>
                  <Link to="/account" className={menu}>
                    Tài khoản
                  </Link>
                  <Link to="/orders" className={menu}>
                    Đơn hàng
                  </Link>
                  <Link to="/books" className={`${menu} md:hidden`}>
                    Sách giấy
                  </Link>
                  {me.role !== 'CUSTOMER' && (
                    <Link to="/admin/books" className={menu}>
                      Quản trị
                    </Link>
                  )}
                  <button
                    onClick={() => {
                      logout();
                      navigate('/');
                    }}
                    className={`${menu} w-full text-left text-stone-500`}
                  >
                    Đăng xuất
                  </button>
                </div>
              </details>
            ) : (
              <>
                <Link to="/guest/lookup" className="hidden rounded-full px-3 py-1.5 hover:bg-amber-50 hover:text-amber-700 lg:block">
                  Tra cứu đơn
                </Link>
                <Link to="/login" className="rounded-full bg-amber-600 px-4 py-1.5 text-white hover:bg-amber-700">
                  Đăng nhập
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <ErrorBoundary
          resetKeys={[pathname]}
          fallbackRender={({ error }) => <p className="rounded bg-red-50 p-4 text-sm text-red-700">Có lỗi hiển thị trang: {(error as Error).message}</p>}
        >
          <Outlet />
        </ErrorBoundary>
      </main>
      {menuOpen && <MenuDrawer onClose={() => setMenuOpen(false)} />}
      <Footer guest={!me} />
    </div>
  );
}
