import { useState } from 'react';
import BookGrid from '../components/BookGrid';
import Countdown from '../components/Countdown';
import GiftStrip from '../components/GiftStrip';
import { Pager } from '../components/ui';
import { vnd } from '../format';
import { useBooks, useRunningPromotions } from '../hooks';

const SORTS: [string, string][] = [
  ['discount', 'Giảm sâu nhất'],
  ['bestseller', 'Bán chạy'],
  ['price_asc', 'Giá thấp'],
  ['newest', 'Mới nhất'],
];

export default function Sale() {
  const [sort, setSort] = useState('discount');
  const [page, setPage] = useState(1);
  const { data, isLoading } = useBooks({ onSale: '1', sort, page: String(page) });
  const { data: promos } = useRunningPromotions();
  return (
    <>
      <div className="mb-6 rounded-2xl bg-gradient-to-br from-rose-500 to-red-700 p-8 text-white shadow-lg">
        <h1 className="text-3xl font-extrabold">🔥 Đang giảm giá</h1>
        <p className="mt-2 text-rose-50">{data ? `${data.total} đầu sách đang có giá ưu đãi` : 'Săn sách giá tốt, số lượng có hạn.'}</p>
      </div>
      {!!promos?.length && (
        <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {promos.map((p) => (
            <div key={p.promotionId} className="rounded-xl border border-rose-200 bg-rose-50 p-4">
              <p className="font-bold text-rose-800">{p.name}</p>
              <p className="text-sm text-rose-700">Giảm {p.discountType === 'PERCENT' ? `${p.discountValue}%` : vnd(p.discountValue)}</p>
              <p className="mt-1 text-xs text-stone-600">
                Kết thúc sau <Countdown to={p.endAt} className="font-semibold text-rose-700" />
              </p>
            </div>
          ))}
        </div>
      )}
      <GiftStrip />
      <div className="mb-4 flex flex-wrap gap-2">
        {SORTS.map(([k, l]) => (
          <button
            key={k}
            onClick={() => {
              setSort(k);
              setPage(1);
            }}
            className={`rounded-full border px-4 py-1.5 text-sm ${sort === k ? 'border-rose-600 bg-rose-600 text-white' : 'bg-white hover:border-rose-400'}`}
          >
            {l}
          </button>
        ))}
      </div>
      <BookGrid items={data?.items} loading={isLoading} />
      <Pager page={page} totalPages={data?.totalPages ?? 1} onChange={setPage} />
    </>
  );
}
