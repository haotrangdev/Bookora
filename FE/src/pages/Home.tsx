import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import BookGrid from '../components/BookGrid';
import BundleCard from '../components/BundleCard';
import HomeHero from '../components/Banners';
import BookCard from '../components/BookCard';
import FlashSale from '../components/FlashSale';
import { useBooks, useBundles } from '../hooks';
import type { Paged } from '../api';

const LIMITED_TAG = 'an-ban-gioi-han';

function Section({ title, params, to }: { title: string; params: Record<string, string>; to?: string }) {
  const { data, isLoading } = useBooks(params);
  const qs = new URLSearchParams(params).toString();
  return (
    <section className="mb-10">
      <div className="mb-4 flex items-end justify-between">
        <h2 className="text-xl font-bold">{title}</h2>
        <Link to={to ?? `/books?${qs}`} className="text-sm text-amber-700">
          Xem tất cả
        </Link>
      </div>
      <BookGrid items={data?.items.slice(0, 5)} loading={isLoading} />
    </section>
  );
}

function Head({ title, to, sub }: { title: string; to: string; sub?: string }) {
  return (
    <div className="mb-4 flex items-end justify-between">
      <div>
        <h2 className="text-xl font-bold">{title}</h2>
        {sub && <p className="text-sm text-stone-500">{sub}</p>}
      </div>
      <Link to={to} className="text-sm text-amber-700">
        Xem tất cả
      </Link>
    </div>
  );
}

function BestSellers() {
  const { data } = useBooks({ sort: 'bestseller', trending: '1' });
  if (!data?.items.length) return null;
  return (
    <section className="mb-10 rounded-2xl bg-gradient-to-b from-rose-50 to-white p-5">
      <Head title="🏆 Best Sellers" sub="Top sách bán chạy nhất 30 ngày qua" to="/books?sort=bestseller" />
      <div className="flex gap-4 overflow-x-auto pb-2">
        {data.items.slice(0, 10).map((b, i) => (
          <div key={b.editionId} className="relative w-40 shrink-0">
            <span className="absolute -left-1 -top-2 z-10 grid h-8 w-8 place-items-center rounded-full bg-rose-600 text-sm font-extrabold text-white shadow">
              {i + 1}
            </span>
            <BookCard b={b} />
          </div>
        ))}
      </div>
    </section>
  );
}

function LimitedEditions() {
  const { data } = useBooks({ tag: LIMITED_TAG, sort: 'newest' });
  if (!data?.items.length) return null;
  return (
    <section className="mb-10 rounded-2xl bg-gradient-to-br from-stone-900 to-stone-700 p-5 text-white">
      <div className="mb-4 flex items-end justify-between">
        <div>
          <h2 className="text-xl font-bold text-amber-300">💎 Ấn bản giới hạn</h2>
          <p className="text-sm text-stone-300">Bìa cứng đóng hộp, đánh số thứ tự, số lượng có hạn</p>
        </div>
        <Link to={`/books?tag=${LIMITED_TAG}`} className="text-sm text-amber-300">
          Xem tất cả
        </Link>
      </div>
      <div className="flex gap-4 overflow-x-auto pb-2 text-stone-900">
        {data.items.slice(0, 8).map((b) => (
          <div key={b.editionId} className="w-40 shrink-0">
            <BookCard b={b} />
          </div>
        ))}
      </div>
    </section>
  );
}

function Shelf({ s }: { s: { seriesId: string; name: string; bookCount: number } }) {
  const { data } = useBooks({ seriesId: s.seriesId, sort: 'bestseller' });
  const covers = data?.items.slice(0, 4) ?? [];
  return (
    <Link to={`/books?seriesId=${s.seriesId}`} className="group rounded-2xl border bg-white p-4 shadow-sm transition hover:-translate-y-1 hover:shadow-lg">
      <div className="flex h-36 items-end justify-center gap-[-0.5rem] -space-x-6">
        {covers.map((b, i) => (
          <img
            key={b.editionId}
            src={b.coverImageUrl}
            alt=""
            loading="lazy"
            style={{ zIndex: covers.length - i }}
            className="h-32 w-24 rounded-md object-cover shadow-lg ring-2 ring-white transition group-hover:-translate-y-1"
          />
        ))}
      </div>
      <div className="mt-2 h-2 rounded bg-amber-800/80" />
      <h3 className="mt-3 font-bold group-hover:text-amber-700">{s.name}</h3>
      <p className="text-xs text-stone-500">{s.bookCount} đầu sách</p>
    </Link>
  );
}

function FeaturedShelves() {
  const { data } = useQuery({ queryKey: ['series'], queryFn: () => api<Paged<{ seriesId: string; name: string; bookCount: number }>>('/api/series') });
  const list = [...(data?.items ?? [])].sort((a, b) => b.bookCount - a.bookCount).slice(0, 6);
  if (!list.length) return null;
  return (
    <section className="mb-10">
      <h2 className="mb-4 text-xl font-bold">📚 TỦ SÁCH NỔI BẬT</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((s) => (
          <Shelf key={s.seriesId} s={s} />
        ))}
      </div>
    </section>
  );
}

function Bundles() {
  const { data } = useBundles();
  if (!data?.length) return null;
  return (
    <section className="mb-10">
      <div className="mb-4 flex items-end justify-between">
        <h2 className="text-xl font-bold">🎁 Combo tiết kiệm</h2>
        <Link to="/combos" className="text-sm text-amber-700">
          Xem tất cả
        </Link>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {data.slice(0, 3).map((b) => (
          <BundleCard key={b.bundleId} b={b} />
        ))}
      </div>
    </section>
  );
}

export default function Home() {
  const navigate = useNavigate();
  const search = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    navigate(`/books?q=${encodeURIComponent(String(new FormData(e.currentTarget).get('q') ?? ''))}`);
  };
  return (
    <>
      <HomeHero
        fallback={
          <div className="relative mb-6 overflow-hidden rounded-2xl bg-gradient-to-br from-amber-500 via-amber-600 to-orange-700 p-8 text-white shadow-lg md:p-12">
            <span className="pointer-events-none absolute -right-6 -top-10 text-[10rem] opacity-10">📚</span>
            <h1 className="text-3xl font-extrabold tracking-tight md:text-4xl">Nhà sách Bookora</h1>
            <p className="mt-2 max-w-xl text-amber-50">Sách giấy, giao nhanh toàn quốc.</p>
            <form onSubmit={search} className="mt-5 flex max-w-xl overflow-hidden rounded-full bg-white p-1 shadow-lg">
              <input
                name="q"
                placeholder="Bạn muốn đọc gì hôm nay?"
                className="min-w-0 flex-1 rounded-full border-0 px-4 py-2 text-sm text-stone-800 focus:ring-0"
              />
              <button className="rounded-full bg-amber-700 px-5 py-2 text-sm font-semibold text-white hover:bg-amber-800">Tìm sách</button>
            </form>
          </div>
        }
      />
      <FlashSale />
      <BestSellers />
      <LimitedEditions />
      <FeaturedShelves />
      <Section title="🔥 Đang giảm giá" params={{ onSale: '1', sort: 'discount' }} />
      <Bundles />
      <Section title="Bán chạy" params={{ sort: 'bestseller' }} />
      <Section title="✨ Mới về" params={{ sort: 'newest' }} />
    </>
  );
}
