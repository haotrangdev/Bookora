import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useBooks, useRunningPromotions } from '../hooks';
import BookCard from './BookCard';

const pad = (n: number) => String(n).padStart(2, '0');

function Timer({ to }: { to: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((new Date(to).getTime() - now) / 1000));
  const parts = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  return (
    <span className="flex items-center gap-1 font-mono text-lg font-bold">
      {parts.map((n, i) => (
        <span key={i} className="flex items-center gap-1">
          {i > 0 && <span>:</span>}
          <span className="rounded bg-stone-900 px-2 py-0.5 text-white tabular-nums">{pad(n)}</span>
        </span>
      ))}
    </span>
  );
}

export default function FlashSale() {
  const { data: promos } = useRunningPromotions();
  const p = promos?.find((x) => x.editionCount > 0);
  const { data } = useBooks({ promotionId: p?.promotionId, sort: 'discount' });
  if (!p || !data?.items.length) return null;
  const pct = p.maxQty ? Math.min(100, Math.round(((p.soldQty ?? 0) / p.maxQty) * 100)) : null;
  return (
    <section className="mb-10 overflow-hidden rounded-2xl bg-gradient-to-r from-rose-600 to-orange-500 p-4 text-white shadow-lg md:p-5">
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="text-2xl font-extrabold italic tracking-tight">⚡ FLASH SALE</h2>
        <span className="flex items-center gap-2 text-sm">
          Kết thúc trong <Timer to={p.endAt} />
        </span>
        <span className="hidden text-sm text-rose-50 md:inline">{p.name}</span>
        <Link to="/sale" className="ml-auto text-sm font-semibold underline">
          Xem tất cả
        </Link>
      </div>
      {pct != null && (
        <div className="mb-4 max-w-md">
          <div className="h-4 overflow-hidden rounded-full bg-white/30">
            <div
              className="grid h-full place-items-center rounded-full bg-amber-300 text-[10px] font-bold text-rose-800"
              style={{ width: `${Math.max(pct, 12)}%` }}
            >
              Đã bán {p.soldQty}/{p.maxQty}
            </div>
          </div>
        </div>
      )}
      <div className="flex gap-4 overflow-x-auto pb-2 text-stone-900">
        {data.items.slice(0, 10).map((b) => (
          <div key={b.editionId} className="w-40 shrink-0">
            <BookCard b={b} />
          </div>
        ))}
      </div>
    </section>
  );
}
