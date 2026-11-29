import { useEffect, useRef, useState } from 'react';
import { api, type Paged } from '../api';
import { vnd, num } from '../format';
import { input } from './ui';

export type Line = {
  editionId: string;
  sku: string;
  isbn: string;
  title: string;
  available?: number;
  costPrice?: number;
  quantity: number;
  unitCost?: number;
  lotCode?: string;
  expiryDate?: string;
  locationCode?: string;
};
type Hit = { editionId: string; sku: string; isbn: string; title: string; costPrice: number; qtyAvailable: number };
export type Cols = { cost?: boolean; lot?: boolean; expiry?: boolean; location?: boolean; stockLimit?: boolean; noQty?: boolean; qtyLabel?: string };

const toLine = (h: Hit): Line => ({
  editionId: h.editionId,
  sku: h.sku,
  isbn: h.isbn,
  title: h.title,
  available: h.qtyAvailable,
  costPrice: Number(h.costPrice),
  quantity: 1,
});

export const linesBody = (lines: Line[]) =>
  lines.map((l) => ({
    editionId: l.editionId,
    quantity: l.quantity,
    ...(l.unitCost !== undefined && { unitCost: l.unitCost }),
    ...(l.lotCode && { lotCode: l.lotCode }),
    ...(l.expiryDate && { expiryDate: l.expiryDate }),
    ...(l.locationCode && { locationCode: l.locationCode }),
  }));

export const linesValid = (lines: Line[], cols: Cols = {}) =>
  lines.length > 0 &&
  lines.every(
    (l) =>
      (cols.noQty || (Number.isInteger(l.quantity) && l.quantity >= (cols.qtyLabel ? 0 : 1))) &&
      !(cols.stockLimit && l.available !== undefined && l.quantity > l.available),
  );

export function LineEditor({ lines, onChange, cols = {} }: { lines: Line[]; onChange: (l: Line[]) => void; cols?: Cols }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    const t = setTimeout(() => {
      api<Paged<Hit>>('/api/inventory', { params: { q: term, pageSize: 8 } })
        .then((r) => setHits(r.items))
        .catch(() => setHits([]));
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const shown = q.trim().length >= 2 ? hits : [];
  const add = (h: Hit) => {
    const i = lines.findIndex((l) => l.editionId === h.editionId);
    onChange(i >= 0 ? lines.map((l, k) => (k === i ? { ...l, quantity: l.quantity + 1 } : l)) : [...lines, toLine(h)]);
    setQ('');
    setHits([]);
    box.current?.focus();
  };
  const scan = async () => {
    const term = q.trim();
    if (!term) return;
    setBusy(true);
    try {
      const r = await api<Paged<Hit>>('/api/inventory', { params: { q: term, pageSize: 8 } });
      const exact = r.items.find((h) => h.isbn === term || h.sku.toLowerCase() === term.toLowerCase());
      const pick = exact ?? (r.items.length === 1 ? r.items[0] : null);
      if (pick) add(pick);
      else setHits(r.items);
    } finally {
      setBusy(false);
    }
  };
  const set = (i: number, patch: Partial<Line>) => onChange(lines.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  const cell = 'w-full rounded border px-2 py-1 text-sm';
  const totalQty = lines.reduce((s, l) => s + (l.quantity || 0), 0);
  const totalCost = lines.reduce((s, l) => s + (l.quantity || 0) * (l.unitCost ?? 0), 0);

  return (
    <div className="space-y-2">
      <div className="relative">
        <input
          ref={box}
          value={q}
          disabled={busy}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              scan();
            }
          }}
          placeholder="Quét mã ISBN / gõ SKU hoặc tên sách rồi Enter"
          className={input}
          autoComplete="off"
        />
        {shown.length > 0 && (
          <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-lg border bg-white shadow-lg">
            {shown.map((h) => (
              <li key={h.editionId}>
                <button
                  type="button"
                  onClick={() => add(h)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-amber-50"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{h.title}</span>
                    <span className="text-xs text-stone-500">
                      {h.sku} · {h.isbn}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-stone-500">Tồn {num(h.qtyAvailable)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {lines.length === 0 ? (
        <p className="rounded border border-dashed px-3 py-6 text-center text-sm text-stone-500">Chưa có dòng hàng. Quét mã hoặc tìm sách ở ô trên.</p>
      ) : (
        <div className="overflow-x-auto rounded border">
          <table className="w-full text-sm">
            <thead className="bg-stone-50 text-left text-xs text-stone-500">
              <tr>
                <th className="px-2 py-1">Sách</th>
                {!cols.noQty && <th className="w-24 px-2 py-1">{cols.qtyLabel ?? 'SL'}</th>}
                {cols.cost && <th className="w-32 px-2 py-1">Giá nhập</th>}
                {cols.lot && <th className="w-28 px-2 py-1">Mã lô</th>}
                {cols.expiry && <th className="w-36 px-2 py-1">Hạn dùng</th>}
                {cols.location && <th className="w-28 px-2 py-1">Vị trí</th>}
                <th className="w-8" />
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const over = cols.stockLimit && l.available !== undefined && l.quantity > l.available;
                return (
                  <tr key={l.editionId} className="border-t align-top">
                    <td className="px-2 py-1">
                      <p className="font-medium">{l.title}</p>
                      <p className="text-xs text-stone-500">
                        {l.sku} · {l.isbn}
                        {l.available !== undefined && ` · tồn ${num(l.available)}`}
                      </p>
                      {over && <p className="text-xs text-red-600">Vượt tồn khả dụng ({num(l.available!)})</p>}
                    </td>
                    {!cols.noQty && (
                      <td className="px-2 py-1">
                        <input
                          type="number"
                          min={cols.qtyLabel ? 0 : 1}
                          value={l.quantity ?? ''}
                          onChange={(e) => set(i, { quantity: Number(e.target.value) })}
                          className={`${cell} ${over ? 'border-red-500' : ''}`}
                        />
                      </td>
                    )}
                    {cols.cost && (
                      <td className="px-2 py-1">
                        <input
                          type="number"
                          min={0}
                          value={l.unitCost ?? ''}
                          placeholder={l.costPrice ? String(l.costPrice) : 'mặc định NCC'}
                          onChange={(e) => set(i, { unitCost: e.target.value === '' ? undefined : Number(e.target.value) })}
                          className={cell}
                        />
                      </td>
                    )}
                    {cols.lot && (
                      <td className="px-2 py-1">
                        <input value={l.lotCode ?? ''} onChange={(e) => set(i, { lotCode: e.target.value })} className={cell} />
                      </td>
                    )}
                    {cols.expiry && (
                      <td className="px-2 py-1">
                        <input type="date" value={l.expiryDate ?? ''} onChange={(e) => set(i, { expiryDate: e.target.value })} className={cell} />
                      </td>
                    )}
                    {cols.location && (
                      <td className="px-2 py-1">
                        <input
                          value={l.locationCode ?? ''}
                          onChange={(e) => set(i, { locationCode: e.target.value })}
                          className={cell}
                          placeholder="A1-02-03"
                        />
                      </td>
                    )}
                    <td className="px-1 py-1 text-center">
                      <button
                        type="button"
                        aria-label="Bỏ dòng"
                        onClick={() => onChange(lines.filter((_, k) => k !== i))}
                        className="text-stone-400 hover:text-red-600"
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t bg-stone-50 text-sm font-medium">
              <tr>
                <td className="px-2 py-1">
                  {lines.length} dòng{!cols.noQty && ` · ${num(totalQty)} cuốn`}
                </td>
                <td colSpan={9} className="px-2 py-1 text-right">
                  {cols.cost && totalCost > 0 && `Tổng tiền hàng: ${vnd(totalCost)}`}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}
