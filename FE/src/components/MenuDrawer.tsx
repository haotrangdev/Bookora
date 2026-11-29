import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useDebounce } from 'use-debounce';
import { api, type Paged } from '../api';
import { vnd } from '../format';
import { useBooks } from '../hooks';
import type { BookItem } from '../types';
import { shelfText } from '../shelf';

type AuthorRow = { authorId: string; name: string; authoredCount: number; translatedCount: number };

function Where({ b }: { b: BookItem }) {
  if (!b.shelf) return <span className="text-stone-400">Chưa xếp kệ</span>;
  return <span className="font-medium text-emerald-700">📍 {shelfText(b.shelf)}</span>;
}

function Works({ title, items, onNavigate }: { title: string; items?: BookItem[]; onNavigate: () => void }) {
  if (!items?.length) return null;
  return (
    <section className="mb-4">
      <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-stone-500">
        {title} ({items.length})
      </h4>
      <ul className="space-y-2">
        {items.map((b) => (
          <li key={b.editionId}>
            <Link to={`/books/${b.workId}`} onClick={onNavigate} className="flex gap-3 rounded-lg border p-2 text-sm hover:border-amber-500">
              <img src={b.coverImageUrl} alt="" className="h-20 w-14 shrink-0 rounded object-cover" />
              <div className="min-w-0">
                <p className="line-clamp-2 font-semibold">{b.title}</p>
                <p className="text-xs text-stone-500">
                  {b.format} · {vnd(b.price)}
                  {!b.inStock && ' · Hết hàng'}
                </p>
                <p className="mt-1 text-xs">
                  <Where b={b} />
                </p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AuthorWorks({ a, onBack, onNavigate }: { a: AuthorRow; onBack: () => void; onNavigate: () => void }) {
  const own = useBooks({ authorId: a.authorId, sort: 'shelf' });
  const tr = useQuery({
    queryKey: ['author-translated', a.authorId],
    enabled: a.translatedCount > 0,
    queryFn: () => api<Paged<BookItem>>(`/api/authors/${a.authorId}/books`, { params: { as: 'translator', sort: 'shelf' } }),
  });
  return (
    <>
      <button onClick={onBack} className="mb-3 text-sm text-amber-700">
        ← Danh sách tác giả
      </button>
      <h3 className="mb-3 text-lg font-bold">{a.name}</h3>
      {own.isLoading && <p className="text-sm text-stone-500">Đang tải...</p>}
      <Works title="Tác phẩm" items={own.data?.items} onNavigate={onNavigate} />
      <Works title="Bản dịch" items={tr.data?.items} onNavigate={onNavigate} />
      <Link to={`/authors/${a.authorId}`} onClick={onNavigate} className="text-sm text-amber-700">
        Trang tác giả →
      </Link>
    </>
  );
}

function AuthorList({ onPick }: { onPick: (a: AuthorRow) => void }) {
  const [q, setQ] = useState('');
  const [dq] = useDebounce(q, 300);
  const { data, fetchNextPage, hasNextPage, isFetching } = useInfiniteQuery({
    queryKey: ['menu-authors', dq],
    initialPageParam: 1,
    getNextPageParam: (l: Paged<AuthorRow>) => (l.page < l.totalPages ? l.page + 1 : undefined),
    queryFn: ({ pageParam }) => api<Paged<AuthorRow>>('/api/authors', { params: { q: dq, page: pageParam } }),
  });
  const rows = data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Tìm tác giả / dịch giả…"
        className="mb-3 w-full rounded-full border bg-stone-50 px-4 py-2 text-sm"
      />
      <ul className="divide-y text-sm">
        {rows.map((a) => (
          <li key={a.authorId}>
            <button onClick={() => onPick(a)} className="flex w-full items-center justify-between px-2 py-2.5 text-left hover:bg-amber-50">
              <span className="font-medium">{a.name}</span>
              <span className="text-xs text-stone-400">
                {a.authoredCount > 0 && `${a.authoredCount} tác phẩm`}
                {a.translatedCount > 0 && ` · ${a.translatedCount} bản dịch`} ›
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!rows.length && !isFetching && <p className="py-6 text-center text-sm text-stone-500">Không có tác giả phù hợp</p>}
      {hasNextPage && (
        <button onClick={() => fetchNextPage()} disabled={isFetching} className="mt-3 w-full rounded border py-2 text-sm">
          Xem thêm
        </button>
      )}
    </>
  );
}

export default function MenuDrawer({ onClose }: { onClose: () => void }) {
  const [author, setAuthor] = useState<AuthorRow | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-30 bg-black/40" onClick={onClose}>
      <aside className="h-full w-full max-w-md overflow-y-auto bg-white p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold">Danh mục · Tác giả</h2>
          <button onClick={onClose} className="rounded-full px-3 py-1 text-stone-500 hover:bg-stone-100">
            ✕
          </button>
        </div>
        {author ? <AuthorWorks a={author} onBack={() => setAuthor(null)} onNavigate={onClose} /> : <AuthorList onPick={setAuthor} />}
      </aside>
    </div>
  );
}
