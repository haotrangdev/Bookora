import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';

type Site = {
  sellerName?: string;
  taxCode?: string;
  businessAddress?: string;
  phone?: string;
  email?: string;
  complaintEmail?: string;
  complaintPhone?: string;
  complaintResponseDays?: number;
  tradeNoticeUrl?: string;
};
type PageItem = { slug: string; title: string };

export default function Footer({ guest }: { guest: boolean }) {
  const { data: site } = useQuery({ queryKey: ['site'], queryFn: () => api<Site>('/api/content/site'), staleTime: 300_000 });
  const { data: pages } = useQuery({ queryKey: ['pages'], queryFn: () => api<PageItem[]>('/api/content/pages'), staleTime: 300_000 });
  const a = 'block py-0.5 text-stone-400 hover:text-amber-400';
  const h = 'mb-3 text-sm font-semibold text-white';
  return (
    <footer className="mt-10 bg-stone-900 text-sm text-stone-400">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-2">
          <Link to="/" className="flex items-center gap-2 text-lg font-extrabold text-white">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-amber-600">📖</span>Bookora
          </Link>
          <p>Nhà sách trực tuyến: sách giấy, giao nhanh toàn quốc.</p>
          {site?.phone && <p>📞 {site.phone}</p>}
          {site?.email && <p>✉️ {site.email}</p>}
          {site?.businessAddress && <p>📍 {site.businessAddress}</p>}
        </div>
        <div>
          <h4 className={h}>Mua sắm</h4>
          <Link to="/books" className={a}>
            Sách giấy
          </Link>
          <Link to="/books?sort=bestseller" className={a}>
            Sách bán chạy
          </Link>
          <Link to="/books?tag=an-ban-gioi-han" className={a}>
            Ấn bản giới hạn
          </Link>
          <Link to="/sale" className={a}>
            Khuyến mãi
          </Link>
          <Link to="/combos" className={a}>
            Combo
          </Link>
        </div>
        <div>
          <h4 className={h}>Hỗ trợ khách hàng</h4>
          <Link to="/contact" className={a}>
            Liên hệ chăm sóc khách hàng
          </Link>
          {guest && (
            <Link to="/guest/lookup" className={a}>
              Tra cứu đơn không cần tài khoản
            </Link>
          )}
          {pages?.map((p) => (
            <Link key={p.slug} to={`/p/${p.slug}`} className={a}>
              {p.title}
            </Link>
          ))}
        </div>
        <div>
          <h4 className={h}>Tài khoản</h4>
          <Link to="/account" className={a}>
            Tài khoản của tôi
          </Link>
          <Link to="/orders" className={a}>
            Đơn hàng
          </Link>
        </div>
      </div>
      <div className="border-t border-stone-800 py-4 text-center text-xs text-stone-500">
        <div className="mx-auto max-w-6xl space-y-1 px-4">
          {site?.sellerName && (
            <p>
              {site.sellerName}
              {site.taxCode && ` · MST ${site.taxCode}`}
            </p>
          )}
          {site?.complaintEmail && (
            <p>
              Khiếu nại: {site.complaintEmail}
              {site.complaintPhone && ` · ${site.complaintPhone}`}
              {site.complaintResponseDays && ` · phản hồi trong ${site.complaintResponseDays} ngày`}
            </p>
          )}
          {site?.tradeNoticeUrl && (
            <a href={site.tradeNoticeUrl} target="_blank" rel="noreferrer" className="text-amber-500">
              Đã thông báo Bộ Công Thương
            </a>
          )}
          <p>© {new Date().getFullYear()} Bookora. All rights reserved.</p>
        </div>
      </div>
    </footer>
  );
}
