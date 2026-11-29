import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { vnd } from '../format';
import BookGrid from '../components/BookGrid';
import { useBooks, useFacets } from '../hooks';
import type { FacetValue } from '../types';

const SORTS: [string, string][] = [
  ['newest', 'Mới nhất'],
  ['bestseller', 'Bán chạy'],
  ['price_asc', 'Giá tăng dần'],
  ['price_desc', 'Giá giảm dần'],
  ['discount', 'Giảm giá nhiều'],
  ['shelf', 'Theo vị trí kệ'],
];
const PRICE_PRESETS: [string, string, string][] = [
  ['0 - 100.000đ', '', '100000'],
  ['100.000đ - 200.000đ', '100000', '200000'],
  ['200.000đ - 300.000đ', '200000', '300000'],
  ['Trên 300.000đ', '300000', ''],
];

function Group({
  title,
  hint,
  items,
  selected,
  onPick,
  search,
}: {
  title: string;
  hint?: string;
  items: FacetValue[];
  selected?: string;
  onPick: (v: string) => void;
  search?: boolean;
}) {
  const [kw, setKw] = useState('');
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  const shown = items.filter((i) => i.label.toLowerCase().includes(kw.toLowerCase()));
  const list = all || kw ? shown : shown.slice(0, 8);
  return (
    <section className="border-b py-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {hint && <p className="mb-1 text-xs text-amber-700">{hint}</p>}
      {search && items.length > 8 && (
        <input value={kw} onChange={(e) => setKw(e.target.value)} placeholder="Tìm trong danh sách…" className="my-1 w-full rounded border px-2 py-1 text-xs" />
      )}
      <ul className="mt-1 space-y-0.5 text-sm">
        {list.map((i) => (
          <li key={i.value}>
            <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 hover:bg-stone-100">
              <input type="radio" name={title} checked={selected === i.value} onChange={() => {}} onClick={() => onPick(selected === i.value ? '' : i.value)} />
              <span className="flex-1 truncate">{i.label}</span>
              <span className="text-xs text-stone-400">{i.count}</span>
            </label>
          </li>
        ))}
      </ul>
      {!kw && shown.length > 8 && (
        <button onClick={() => setAll(!all)} className="mt-1 text-xs text-amber-700">
          {all ? 'Thu gọn' : `Xem thêm ${shown.length - 8}`}
        </button>
      )}
    </section>
  );
}

export default function Books() {
  const [sp, setSp] = useSearchParams();
  const params = Object.fromEntries(sp);
  const { data, isLoading } = useBooks(params);
  const { data: facets } = useFacets(params);
  const page = Number(params.page ?? 1);
  const { data: series } = useQuery({
    queryKey: ['series', params.seriesId],
    enabled: !!params.seriesId,
    queryFn: () => api<{ name: string }>(`/api/series/${params.seriesId}`),
  });

  const setMany = (kv: Record<string, string>) => {
    const next = new URLSearchParams(sp);
    for (const [k, v] of Object.entries(kv)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (!('page' in kv)) next.delete('page');
    setSp(next);
  };
  const set = (k: string, v: string) => setMany({ [k]: v });

  const label = (list: FacetValue[] | undefined, v?: string) => list?.find((i) => i.value === v)?.label ?? v;
  const chips = [
    params.title && ['title', `Sách: ${params.title}`],
    params.authorId && ['authorId', `Tác giả: ${label(facets?.authors, params.authorId)}`],
    params.translator && ['translator', `Dịch giả: ${params.translator}`],
    params.publisherId && ['publisherId', `NXB: ${label(facets?.publishers, params.publisherId)}`],
    params.categoryId && ['categoryId', `Thể loại: ${label(facets?.categories, params.categoryId)}`],
    params.seriesId && ['seriesId', `Tủ sách: ${series?.name ?? '…'}`],
    params.tag && ['tag', params.tag === 'an-ban-gioi-han' ? 'Ấn bản giới hạn' : `Tag: ${params.tag}`],
    params.format && ['format', params.format],
    params.shelfId && ['shelfId', `Kệ ${label(facets?.shelves, params.shelfId)}`],
    params.inStock && ['inStock', 'Còn hàng'],
    params.onSale && ['onSale', 'Đang giảm giá'],
    (params.minPrice || params.maxPrice) && [
      'price',
      `${params.minPrice ? vnd(Number(params.minPrice)) : '0'} – ${params.maxPrice ? vnd(Number(params.maxPrice)) : '∞'}`,
    ],
  ].filter(Boolean) as [string, string][];
  const clear = (k: string) =>
    k === 'price' ? setMany({ minPrice: '', maxPrice: '' }) : k === 'title' ? setMany({ title: '', authorId: '', translator: '' }) : set(k, '');

  const shelves: FacetValue[] = (facets?.shelves ?? []).map((s) => ({ ...s, label: `${s.label} · ${s.zone}` }));
  const needAuthor = !!params.title && !params.authorId && (facets?.authors.length ?? 0) > 1;

  const sidebar = (
    <div>
      <Group
        title="Bước 1 · Tên sách"
        items={facets?.titles ?? []}
        selected={params.title}
        onPick={(v) => setMany({ title: v, authorId: '', translator: '' })}
        search
      />
      <Group
        title="Bước 2 · Tác giả"
        hint={needAuthor ? `“${params.title}” có ${facets?.authors.length} tác giả – chọn bản bạn cần` : undefined}
        items={facets?.authors ?? []}
        selected={params.authorId}
        onPick={(v) => set('authorId', v)}
        search
      />
      <Group title="Dịch giả" items={facets?.translators ?? []} selected={params.translator} onPick={(v) => set('translator', v)} search />
      <Group title="Thể loại" items={facets?.categories ?? []} selected={params.categoryId} onPick={(v) => set('categoryId', v)} search />
      <Group title="Nhà xuất bản" items={facets?.publishers ?? []} selected={params.publisherId} onPick={(v) => set('publisherId', v)} search />
      <Group title="Định dạng" items={facets?.formats ?? []} selected={params.format} onPick={(v) => set('format', v)} />
      <Group title="Vị trí kệ" items={shelves} selected={params.shelfId} onPick={(v) => set('shelfId', v)} />
      <section className="border-b py-3 text-sm">
        <h3 className="font-semibold">Giá</h3>
        <ul className="mt-1 space-y-0.5">
          {PRICE_PRESETS.map(([l, min, max]) => (
            <li key={l}>
              <label className="flex cursor-pointer items-center gap-2 px-1 py-0.5 hover:bg-stone-100">
                <input
                  type="radio"
                  name="price"
                  checked={(params.minPrice ?? '') === min && (params.maxPrice ?? '') === max}
                  onChange={() => setMany({ minPrice: min, maxPrice: max })}
                />
                {l}
              </label>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex items-center gap-1" key={`${params.minPrice}-${params.maxPrice}`}>
          <input
            type="number"
            min={0}
            placeholder={facets?.price.min != null ? String(facets.price.min) : 'Từ'}
            defaultValue={params.minPrice}
            onBlur={(e) => e.target.value !== (params.minPrice ?? '') && set('minPrice', e.target.value)}
            className="w-full rounded border px-2 py-1 text-xs"
          />
          <span>–</span>
          <input
            type="number"
            min={0}
            placeholder={facets?.price.max != null ? String(facets.price.max) : 'Đến'}
            defaultValue={params.maxPrice}
            onBlur={(e) => e.target.value !== (params.maxPrice ?? '') && set('maxPrice', e.target.value)}
            className="w-full rounded border px-2 py-1 text-xs"
          />
        </div>
      </section>
      <label className="flex cursor-pointer items-center gap-2 py-3 text-sm">
        <input type="checkbox" checked={!!params.inStock} onChange={(e) => set('inStock', e.target.checked ? '1' : '')} />
        Chỉ hiện sách còn hàng
      </label>
      <label className="flex cursor-pointer items-center gap-2 pb-3 text-sm">
        <input type="checkbox" checked={!!params.onSale} onChange={(e) => set('onSale', e.target.checked ? '1' : '')} />
        Đang giảm giá
      </label>
    </div>
  );

  return (
    <div className="grid gap-6 md:grid-cols-[260px_1fr]">
      <aside>
        <details className="md:hidden" open={false}>
          <summary className="cursor-pointer rounded border px-3 py-2 text-sm font-medium">Bộ lọc {chips.length > 0 && `(${chips.length})`}</summary>
          {sidebar}
        </details>
        <div className="hidden md:block">{sidebar}</div>
      </aside>

      <div>
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          {params.q && <span className="text-stone-500">Kết quả cho “{params.q}”</span>}
          {chips.map(([k, l]) => (
            <button key={k} onClick={() => clear(k)} className="rounded-full border bg-amber-50 px-3 py-1 text-xs text-amber-800 hover:bg-amber-100">
              {l} ✕
            </button>
          ))}
          {chips.length > 1 && (
            <button onClick={() => setSp(params.q ? new URLSearchParams({ q: params.q }) : new URLSearchParams())} className="text-xs text-stone-500 underline">
              Xóa tất cả
            </button>
          )}
          <select value={params.sort ?? 'newest'} onChange={(e) => set('sort', e.target.value)} className="ml-auto rounded border px-2 py-1">
            {SORTS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          {data && <span className="text-stone-500">{data.total} sách</span>}
        </div>
        <BookGrid items={data?.items} loading={isLoading} />
        {data && data.totalPages > 1 && (
          <div className="mt-6 flex items-center justify-center gap-3 text-sm">
            <button disabled={page <= 1} onClick={() => set('page', String(page - 1))} className="rounded border px-3 py-1 disabled:opacity-40">
              Trước
            </button>
            <span>
              {page} / {data.totalPages}
            </span>
            <button disabled={page >= data.totalPages} onClick={() => set('page', String(page + 1))} className="rounded border px-3 py-1 disabled:opacity-40">
              Sau
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
