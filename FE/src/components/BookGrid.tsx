import type { BookItem } from '../types';
import BookCard from './BookCard';

const grid = 'grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5';

export default function BookGrid({ items, loading }: { items?: BookItem[]; loading?: boolean }) {
  if (loading)
    return (
      <div className={grid}>
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="animate-pulse rounded-xl border bg-white p-3">
            <div className="aspect-[2/3] rounded-lg bg-stone-200" />
            <div className="mt-3 h-3 w-4/5 rounded bg-stone-200" />
            <div className="mt-2 h-3 w-1/2 rounded bg-stone-100" />
          </div>
        ))}
      </div>
    );
  if (!items?.length)
    return (
      <div className="rounded-xl border border-dashed bg-white py-16 text-center text-stone-500">
        <p className="text-4xl">📚</p>
        <p className="mt-2">Không tìm thấy sách phù hợp</p>
      </div>
    );
  return (
    <div className={grid}>
      {items.map((b) => (
        <BookCard key={b.editionId} b={b} />
      ))}
    </div>
  );
}
