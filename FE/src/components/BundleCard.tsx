import { Link } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { vnd } from '../format';
import { useToast } from './Toast';
import Countdown from './Countdown';
import type { Bundle } from '../types';

export default function BundleCard({ b }: { b: Bundle }) {
  const qc = useQueryClient();
  const toast = useToast();
  const add = useMutation({
    mutationFn: () => api(`/api/cart/bundles/${b.bundleId}`, { method: 'POST', body: { sets: 1 } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['cart'] });
      toast('Đã thêm combo vào giỏ hàng', { action: { label: 'Xem giỏ', to: '/cart' } });
    },
    onError: (e) => toast(e.message, { tone: 'err' }),
  });
  const off = Math.round((b.saving / b.regularPrice) * 100);
  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border bg-white shadow-sm transition hover:shadow-lg">
      <div className="relative flex h-44 items-center justify-center bg-gradient-to-br from-amber-50 to-orange-100 px-4">
        {b.items.slice(0, 4).map((i, n) => (
          <Link key={i.editionId} to={`/books/${i.workId}`} style={{ transform: `rotate(${(n - 1.5) * 4}deg)`, zIndex: n }} className="-ml-4 first:ml-0">
            <img src={i.coverImageUrl} alt={i.title} loading="lazy" className="h-32 w-[5.5rem] rounded-md border-2 border-white object-cover shadow-md" />
          </Link>
        ))}
        {off > 0 && <span className="absolute right-2 top-2 rounded-full bg-rose-600 px-2.5 py-1 text-xs font-bold text-white shadow">Tiết kiệm {off}%</span>}
      </div>
      <div className="flex flex-1 flex-col p-4">
        <h3 className="font-bold leading-snug">{b.name}</h3>
        {b.description && <p className="mt-1 line-clamp-2 text-xs text-stone-500">{b.description}</p>}
        <ul className="mt-2 space-y-0.5 text-sm text-stone-700">
          {b.items.map((i) => (
            <li key={i.editionId} className="flex justify-between gap-2">
              <Link to={`/books/${i.workId}`} className="line-clamp-1 hover:text-amber-700">
                {i.quantity > 1 && `${i.quantity}× `}
                {i.title}
              </Link>
              <span className="shrink-0 text-xs text-stone-400">{vnd(i.price * i.quantity)}</span>
            </li>
          ))}
        </ul>
        {b.endAt && (
          <p className="mt-2 text-xs text-rose-600">
            Kết thúc sau <Countdown to={b.endAt} />
          </p>
        )}
        <div className="mt-auto pt-3">
          <p className="text-xl font-extrabold text-amber-700">
            {vnd(b.bundlePrice)}
            <span className="ml-2 text-sm font-normal text-stone-400 line-through">{vnd(b.regularPrice)}</span>
          </p>
          <p className="text-xs font-medium text-emerald-700">Tiết kiệm {vnd(b.saving)}</p>
          <button
            disabled={!b.inStock || add.isPending}
            onClick={() => add.mutate()}
            className="mt-3 w-full rounded-lg bg-amber-600 py-2.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-40"
          >
            {b.inStock ? 'Thêm combo vào giỏ' : 'Tạm hết hàng'}
          </button>
        </div>
      </div>
    </div>
  );
}
