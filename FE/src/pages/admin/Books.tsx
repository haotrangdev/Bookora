import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, upload } from '../../api';
import { vnd } from '../../format';
import { useDialogs } from '../../components/Dialogs';
import type { BookDetail, BookItem, Edition, Paged, Shelf } from '../../types';

const STATUS = ['ON_SALE', 'HIDDEN', 'DISCONTINUED'];
const STATUS_LABEL: Record<string, string> = {
  ON_SALE: 'Đang bán',
  HIDDEN: 'Đã ẩn',
  DISCONTINUED: 'Ngừng kinh doanh',
};
const btn = 'rounded border px-2 py-1 text-xs';

function FileButton({ label, accept, onFile, busy }: { label: string; accept: string; onFile: (f: File) => void; busy: boolean }) {
  return (
    <label className={`${btn} cursor-pointer ${busy ? 'opacity-50' : ''}`}>
      {label}
      <input type="file" accept={accept} hidden disabled={busy} onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
    </label>
  );
}

function ShelfPicker({ ed, onSave, busy }: { ed: Edition; onSave: (body: object) => void; busy: boolean }) {
  const qc = useQueryClient();
  const { data: shelves } = useQuery({ queryKey: ['shelves'], queryFn: () => api<Shelf[]>('/api/shelves') });
  const create = useMutation({
    mutationFn: (body: object) => api<Shelf>('/api/admin/shelves', { method: 'POST', body }),
    onSuccess: (s) => {
      qc.invalidateQueries({ queryKey: ['shelves'] });
      onSave({ shelfId: s.shelfId });
    },
  });
  const add = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    create.mutate({ code: f.get('code'), zone: f.get('zone'), tiers: Number(f.get('tiers')), slots: Number(f.get('slots')) });
    e.currentTarget.reset();
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-stone-500">📍 Vị trí kệ:</span>
      <select
        disabled={busy}
        value={ed.shelf?.shelfId ?? ''}
        onChange={(e) => onSave({ shelfId: e.target.value || null })}
        className="rounded border px-2 py-1"
      >
        <option value="">Chưa xếp kệ</option>
        {shelves?.map((s) => (
          <option key={s.shelfId} value={s.shelfId}>
            {s.code} · {s.zone} ({s.tiers} tầng × {s.slots} ô)
          </option>
        ))}
      </select>
      <form onSubmit={add} className="flex items-center gap-1">
        <input name="code" required placeholder="Mã kệ mới" className="w-24 rounded border px-2 py-1" />
        <input name="zone" required placeholder="Khu" className="w-28 rounded border px-2 py-1" />
        <input name="tiers" type="number" min={1} defaultValue={4} className="w-14 rounded border px-2 py-1" title="Số tầng của kệ" />
        <input name="slots" type="number" min={1} defaultValue={8} className="w-14 rounded border px-2 py-1" title="Số ô mỗi tầng" />
        <button className={btn} disabled={create.isPending}>
          + Kệ
        </button>
      </form>
      {ed.shelf && (
        <form
          key={`${ed.shelf.shelfId}-${ed.shelf.tier}-${ed.shelf.slot}`}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            onSave({ shelfId: ed.shelf!.shelfId, shelfTier: Number(f.get('tier')), shelfSlot: Number(f.get('slot')) });
          }}
          className="flex items-center gap-1"
        >
          <input name="tier" type="number" min={1} required defaultValue={ed.shelf.tier ?? ''} placeholder="Tầng" className="w-16 rounded border px-2 py-1" />
          <input name="slot" type="number" min={1} required defaultValue={ed.shelf.slot ?? ''} placeholder="Ô" className="w-16 rounded border px-2 py-1" />
          <button className={btn} disabled={busy}>
            Lưu tầng/ô
          </button>
        </form>
      )}
      {create.error && <span className="text-xs text-red-600">{create.error.message}</span>}
    </div>
  );
}

function EditionRow({ ed, workId }: { ed: Edition; workId: string }) {
  const qc = useQueryClient();
  const done = () => {
    qc.invalidateQueries({ queryKey: ['admin-book', workId] });
    qc.invalidateQueries({ queryKey: ['admin-books'] });
  };
  const base = `/api/admin/editions/${ed.editionId}`;
  const cover = useMutation({
    mutationFn: (f: File) => upload(`${base}/cover`, 'cover', f),
    onSuccess: done,
  });
  const patch = useMutation({
    mutationFn: (body: object) => api(base, { method: 'PATCH', body }),
    onSuccess: done,
  });
  const saveShelf = useMutation({
    mutationFn: (body: object) => api(`${base}/details`, { method: 'PATCH', body }),
    onSuccess: done,
  });
  const saveSku = useMutation({
    mutationFn: (sku: string) => api(`${base}/details`, { method: 'PATCH', body: { sku } }),
    onSuccess: done,
  });
  const { ask } = useDialogs();
  const editSku = async () => {
    const v = await ask({
      title: 'Sửa SKU',
      fields: [{ name: 'sku', label: 'SKU (chữ, số, . _ -, tối đa 20 ký tự)', required: true, defaultValue: ed.sku ?? '' }],
      submit: 'Lưu',
    });
    if (v) saveSku.mutate(v.sku);
  };
  const error = [saveShelf, saveSku, cover, patch].find((m) => m.error)?.error;

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const sale = String(f.get('salePrice'));
    patch.mutate({
      listPrice: Number(f.get('listPrice')),
      salePrice: sale ? Number(sale) : null,
      businessStatus: f.get('status'),
      reason: f.get('reason'),
    });
  };

  return (
    <div className="flex gap-4 rounded-lg border bg-white p-3 text-sm">
      <img src={ed.coverImageUrl} alt="" className="h-28 w-20 rounded object-cover" />
      <div className="flex-1 space-y-2">
        <p>
          <b>{ed.format}</b> · SKU <span className="font-mono">{ed.sku ?? '—'}</span>{' '}
          <button type="button" className="text-xs text-amber-700 underline" onClick={editSku}>
            sửa
          </button>{' '}
          · ISBN {ed.isbn} · {vnd(ed.price)}
        </p>
        <div className="flex flex-wrap gap-2">
          <FileButton label="Đổi bìa" accept="image/*" onFile={(f) => cover.mutate(f)} busy={cover.isPending} />
        </div>
        <ShelfPicker ed={ed} onSave={(b) => saveShelf.mutate(b)} busy={saveShelf.isPending} />
        <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
          <input name="listPrice" type="number" defaultValue={ed.listPrice} min={1} required className="w-28 rounded border px-2 py-1" title="Giá niêm yết" />
          <input name="salePrice" type="number" defaultValue={ed.salePrice ?? ''} min={1} placeholder="Giá KM" className="w-28 rounded border px-2 py-1" />
          <select name="status" defaultValue={ed.businessStatus ?? 'ON_SALE'} className="rounded border px-2 py-1">
            {STATUS.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
          <input name="reason" required minLength={3} placeholder="Lý do" className="w-40 rounded border px-2 py-1" />
          <button className={btn} disabled={patch.isPending}>
            Lưu giá/trạng thái
          </button>
        </form>
        {error && <p className="text-xs text-red-600">{error.message}</p>}
      </div>
    </div>
  );
}

export default function AdminBooks() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('ALL');
  const [workId, setWorkId] = useState<string>();
  const list = useQuery({
    queryKey: ['admin-books', q, status],
    queryFn: () => api<Paged<BookItem>>(`/api/admin/books?status=${status}&q=${encodeURIComponent(q)}`),
  });
  const book = useQuery({
    queryKey: ['admin-book', workId],
    queryFn: () => api<BookDetail>(`/api/admin/books/${workId}`),
    enabled: !!workId,
  });
  return (
    <div className="grid gap-6 md:grid-cols-[320px_1fr]">
      <div>
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Tìm tên sách, tác giả, ISBN..."
          className="mb-2 w-full rounded border px-3 py-2 text-sm"
        />
        <select value={status} onChange={(e) => setStatus(e.target.value)} className="mb-2 w-full rounded border px-2 py-2 text-sm">
          <option value="ALL">Mọi trạng thái</option>
          {STATUS.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <ul className="max-h-[70vh] space-y-1 overflow-y-auto text-sm">
          {list.data?.items.map((b) => (
            <li key={b.workId}>
              <button
                onClick={() => setWorkId(b.workId)}
                className={`w-full rounded px-2 py-1 text-left hover:bg-amber-50 ${b.workId === workId ? 'bg-amber-100' : ''}`}
              >
                {b.title}
                {b.businessStatus && b.businessStatus !== 'ON_SALE' && (
                  <span className="ml-1 rounded bg-red-100 px-1 text-xs text-red-700">{STATUS_LABEL[b.businessStatus]}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-3">
        {!workId && <p className="text-stone-500">Chọn một cuốn sách để quản lý bìa, kệ và giá.</p>}
        {book.data && <h2 className="text-xl font-bold">{book.data.title}</h2>}
        {book.data?.editions.map((e) => (
          <EditionRow key={e.editionId} ed={e} workId={book.data.workId} />
        ))}
      </div>
    </div>
  );
}
