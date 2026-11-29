import { Link } from 'react-router-dom';
import { vnd } from '../format';
import type { BookItem } from '../types';

export default function BookCard({ b }: { b: BookItem }) {
  const off = b.salePrice ? Math.round((1 - b.salePrice / b.listPrice) * 100) : 0;
  return (
    <Link to={`/books/${b.workId}`} className="group flex flex-col rounded-xl border bg-white p-3 transition duration-200 hover:-translate-y-1 hover:shadow-lg">
      <div className="relative aspect-[2/3] overflow-hidden rounded-lg bg-stone-100">
        <img src={b.coverImageUrl} alt={b.title} loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
        {off > 0 && <span className="absolute right-1.5 top-1.5 rounded-full bg-rose-600 px-2 py-0.5 text-xs font-semibold text-white shadow">-{off}%</span>}
        {b.title.includes('Ấn bản giới hạn') && (
          <span className="absolute left-1.5 top-8 rounded-full bg-stone-900 px-2 py-0.5 text-xs font-medium text-amber-300 shadow">💎 Giới hạn</span>
        )}
        {!b.inStock && <span className="absolute inset-x-0 bottom-0 bg-black/65 py-1 text-center text-xs font-medium text-white">Hết hàng</span>}
      </div>
      <h3 className="mt-3 line-clamp-2 min-h-[2.5rem] text-sm font-semibold leading-snug group-hover:text-amber-700">{b.title}</h3>
      <p className="mt-0.5 line-clamp-1 text-xs text-stone-500">{b.authors.join(', ')}</p>
      <p className="mt-auto pt-2 text-base font-bold text-amber-700">
        {vnd(b.price)}
        {b.salePrice && <span className="ml-2 text-xs font-normal text-stone-400 line-through">{vnd(b.listPrice)}</span>}
      </p>
    </Link>
  );
}
