import { useRef, useState, type KeyboardEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { vnd } from '../format';
import { useCart } from '../hooks';
import BundleStrip from '../components/BundleStrip';
import FollowButton from '../components/FollowButton';
import type { BookDetail, ReviewPage } from '../types';
import { Info } from './book/Info';
import { Compare } from './book/Compare';
import { Description } from './book/Description';
import { Reviews } from './book/Reviews';
import { BuyBox } from './book/BuyBox';
import { AuthorLinks, Stars } from './book/shared';

type Tab = 'desc' | 'reviews';

export default function BookDetailPage() {
  const { workId } = useParams();
  const { data: book, isLoading } = useQuery({ queryKey: ['book', workId], queryFn: () => api<BookDetail>(`/api/books/${workId}`) });
  const { data: reviews } = useQuery({ queryKey: ['reviews', workId], queryFn: () => api<ReviewPage>(`/api/books/${workId}/reviews`) });
  const { data: cart } = useCart();
  const [picked, setPicked] = useState<string>();
  const [tab, setTab] = useState<Tab>('desc');
  const tabsRef = useRef<HTMLDivElement>(null);

  if (isLoading || !book)
    return (
      <div className="grid animate-pulse gap-8 md:grid-cols-[280px_1fr]">
        <div className="aspect-[2/3] rounded-xl bg-stone-200" />
        <div className="space-y-3">
          <div className="h-8 w-2/3 rounded bg-stone-200" />
          <div className="h-4 w-1/3 rounded bg-stone-200" />
          <div className="h-24 rounded bg-stone-100" />
        </div>
      </div>
    );
  const ed = book.editions.find((e) => e.editionId === picked) ?? book.editions[0];
  const inCart = cart?.items.find((i) => i.editionId === ed.editionId)?.quantity ?? 0;

  const tabs: [Tab, string][] = [
    ['desc', 'Thông tin sản phẩm'],
    ['reviews', `Đánh giá${book.rating.count ? ` (${book.rating.count})` : ''}`],
  ];
  const goReviews = () => {
    setTab('reviews');
    tabsRef.current?.scrollIntoView({ behavior: 'smooth' });
  };
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = tabs.findIndex(([id]) => id === tab);
    const next = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setTab(tabs[next][0]);
    document.getElementById(`tab-${tabs[next][0]}`)?.focus();
  };

  return (
    <div className="max-md:pb-24">
      <nav className="mb-4 text-xs text-stone-500">
        <Link to="/" className="hover:text-amber-700">
          Trang chủ
        </Link>{' '}
        ›{' '}
        <Link to="/books" className="hover:text-amber-700">
          Sách
        </Link>
        {book.categories[0] && (
          <>
            {' '}
            ›{' '}
            <Link to={`/books?categoryId=${book.categories[0].categoryId}`} className="hover:text-amber-700">
              {book.categories[0].name}
            </Link>
          </>
        )}
      </nav>
      <div className="grid gap-8 rounded-2xl border bg-white p-5 shadow-sm md:grid-cols-[280px_1fr] md:p-8">
        <div className="relative md:sticky md:top-20 md:self-start">
          <img src={ed.coverImageUrl} alt={book.title} className="mx-auto w-full max-w-[280px] rounded-xl border bg-stone-100 shadow-lg" />
          {ed.salePrice && (
            <span className="absolute right-2 top-2 rounded-full bg-rose-600 px-3 py-1 text-sm font-bold text-white shadow">
              -{Math.round((1 - ed.salePrice / ed.listPrice) * 100)}%
            </span>
          )}
        </div>
        <div>
          <h1 className="text-2xl font-extrabold leading-tight md:text-3xl">{book.title}</h1>
          <p className="mt-1 text-stone-600">
            <AuthorLinks authors={book.authors} />
          </p>
          {book.rating.count > 0 && (
            <button type="button" onClick={goReviews} className="mt-2 flex items-center gap-2 text-sm hover:underline">
              <Stars value={book.rating.average ?? 0} /> <b>{book.rating.average}</b> <span className="text-stone-500">({book.rating.count} đánh giá)</span>
            </button>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            {book.categories.map((c) => (
              <Link
                key={c.categoryId}
                to={`/books?categoryId=${c.categoryId}`}
                className="rounded-full bg-stone-100 px-3 py-0.5 text-xs text-stone-600 hover:bg-amber-100"
              >
                {c.name}
              </Link>
            ))}
          </div>
          <div className="mt-5 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {book.editions.map((e) => {
              const on = e.editionId === ed.editionId;
              return (
                <button
                  key={e.editionId}
                  onClick={() => setPicked(e.editionId)}
                  aria-pressed={on}
                  className={`rounded-xl border-2 p-3 text-left transition ${on ? 'border-amber-600 bg-amber-50 shadow-sm' : 'border-stone-200 hover:border-amber-300'}`}
                >
                  <span className="flex items-center justify-between text-sm font-semibold">
                    {e.format}
                    <span className={`text-xs font-normal ${e.canBuy ? 'text-green-600' : 'text-rose-500'}`}>{e.canBuy ? 'Còn hàng' : 'Hết hàng'}</span>
                  </span>
                  <span className="mt-1 block font-bold text-amber-700">{vnd(e.price)}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-5 rounded-xl bg-amber-50 px-4 py-3 text-3xl font-extrabold text-amber-700">
            {vnd(ed.price)}
            {ed.salePrice && <span className="ml-3 text-base font-normal text-stone-400 line-through">{vnd(ed.listPrice)}</span>}
          </p>

          <BuyBox key={`buy-${ed.editionId}`} ed={ed} inCart={inCart} />
        </div>
      </div>

      <section ref={tabsRef} className="mt-6 scroll-mt-20 rounded-2xl border bg-white p-5 shadow-sm md:p-8">
        <div role="tablist" aria-label="Thông tin sách" className="flex gap-6 border-b">
          {tabs.map(([id, label]) => (
            <button
              key={id}
              role="tab"
              id={`tab-${id}`}
              aria-selected={tab === id}
              aria-controls={`panel-${id}`}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)}
              onKeyDown={onTabKey}
              className={`-mb-px border-b-2 py-2 text-sm font-medium ${tab === id ? 'border-amber-700 text-amber-700' : 'border-transparent text-stone-500 hover:text-stone-800'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="py-6">
          {tab === 'desc' && (
            <div className="max-w-3xl">
              <h2 className="mb-3 text-lg font-bold">Thông tin chi tiết</h2>
              <Info book={book} ed={ed} />
              <Compare
                editions={book.editions}
                current={ed.editionId}
                onPick={(id) => {
                  setPicked(id);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              />
              <h2 className="mb-3 mt-8 text-lg font-bold">Mô tả sản phẩm</h2>
              <Description book={book} />
            </div>
          )}
          {tab === 'reviews' && <Reviews reviews={reviews} />}
        </div>
      </section>

      {!!book.seriesVolumes?.length && (
        <>
          <div className="mb-2 mt-6 flex flex-wrap items-center gap-3">
            <h2 className="text-lg font-bold">Cùng bộ sách</h2>
            {book.seriesId && <FollowButton type="SERIES" targetId={book.seriesId} />}
          </div>
          <ul className="list-disc pl-5 text-sm">
            {book.seriesVolumes.map((v) => (
              <li key={v.workId}>
                <Link to={`/books/${v.workId}`} className="text-amber-700">
                  {v.volumeNo ? `Tập ${v.volumeNo}: ` : ''}
                  {v.title}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}

      <BundleStrip workId={book.workId} />

      {book.related.length > 0 && (
        <>
          <h2 className="mb-3 mt-10 text-xl font-bold">Sách liên quan</h2>
          <div className="flex gap-4 overflow-x-auto pb-2">
            {book.related.map((r) => (
              <Link
                key={r.workId}
                to={`/books/${r.workId}`}
                className="group w-36 shrink-0 rounded-xl border bg-white p-2 text-xs transition hover:-translate-y-1 hover:shadow-lg"
              >
                <img src={r.coverImageUrl} alt="" className="aspect-[2/3] w-full rounded-lg object-cover" />
                <p className="mt-2 line-clamp-2 font-medium group-hover:text-amber-700">{r.title}</p>
                <p className="mt-1 font-bold text-amber-700">{vnd(r.price)}</p>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
