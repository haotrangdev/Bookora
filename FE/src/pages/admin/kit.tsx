import { useState, type ReactNode } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, download, qs } from '../../api';

export { download, qs };
import { Err, Pager } from '../../components/ui';
import type { Paged } from '../../types';

export const today = (offset = 0) => new Date(Date.now() + 7 * 3600_000 - offset * 86400_000).toISOString().slice(0, 10);

export function usePaged<T>(key: string, path: string, params: Record<string, unknown> = {}) {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: [key, params, page], queryFn: () => api<Paged<T>>(`${path}?${qs({ ...params, page })}`), placeholderData: keepPreviousData });
  return { ...q, page, setPage };
}

export function useGet<T>(key: unknown[], path: string, enabled = true, refetchInterval?: number) {
  return useQuery({ queryKey: key, queryFn: () => api<T>(path), enabled, refetchInterval });
}

export function useAct(keys: string | string[], onDone?: (r: unknown) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, method = 'POST', body }: { path: string; method?: string; body?: unknown }) =>
      api<unknown>(path, { method, body: body ?? (method === 'GET' ? undefined : {}) }),
    onSuccess: (r) => {
      [keys].flat().forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      onDone?.(r);
    },
  });
}

export const Head = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="mb-4 flex flex-wrap items-center gap-3">
    <h1 className="text-xl font-bold">{title}</h1>
    {children}
  </div>
);

export const Select = ({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: [string, string][] }) => (
  <select value={value} onChange={(e) => onChange(e.target.value)} className="rounded border px-2 py-1 text-sm">
    {options.map(([v, t]) => (
      <option key={v} value={v}>
        {t}
      </option>
    ))}
  </select>
);

export const Range = ({ from, to, set }: { from: string; to: string; set: (f: string, t: string) => void }) => (
  <div className="flex items-center gap-2 text-sm">
    <input type="date" value={from} onChange={(e) => set(e.target.value, to)} className="rounded border px-2 py-1" />→
    <input type="date" value={to} onChange={(e) => set(from, e.target.value)} className="rounded border px-2 py-1" />
  </div>
);

export const Table = ({ head, children }: { head: string[]; children: ReactNode }) => (
  <div className="overflow-x-auto rounded-xl border bg-white shadow-sm">
    <table className="w-full min-w-[640px] text-left text-sm">
      <thead className="bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
        <tr>
          {head.map((h) => (
            <th key={h} className="px-3 py-2.5 font-medium">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="[&_td]:px-3 [&_td]:py-2.5 [&_tr]:border-t [&_tr:hover]:bg-amber-50/40">{children}</tbody>
    </table>
  </div>
);

export const Stat = ({ label, value, tone = '', sub, accent }: { label: string; value: ReactNode; tone?: string; sub?: ReactNode; accent?: string }) => (
  <div className="relative overflow-hidden rounded-xl border bg-white p-4 shadow-sm">
    {accent && <span className="absolute inset-y-0 left-0 w-1" style={{ background: accent }} />}
    <p className="text-xs font-medium uppercase tracking-wide text-stone-500">{label}</p>
    <p className={`mt-1 text-xl font-bold ${tone}`}>{value}</p>
    {sub && <p className="mt-0.5 text-xs">{sub}</p>}
  </div>
);

export const Mini = ({ onClick, children, tone = '', disabled }: { onClick: () => void; children: ReactNode; tone?: string; disabled?: boolean }) => (
  <button onClick={onClick} disabled={disabled} className={`rounded border px-2 py-1 text-xs hover:bg-stone-50 disabled:opacity-40 ${tone}`}>
    {children}
  </button>
);

export function List<T>({ r, children }: { r: ReturnType<typeof usePaged<T>>; children: (items: T[]) => ReactNode }) {
  return (
    <>
      <Err error={r.error as Error | null} />
      {r.data?.items.length === 0 && <p className="py-6 text-center text-sm text-stone-500">Không có dữ liệu.</p>}
      {r.data && r.data.items.length > 0 && children(r.data.items)}
      {r.data && <Pager page={r.page} totalPages={r.data.totalPages} onChange={r.setPage} />}
    </>
  );
}

export function Delta({ cur, prev, label = 'so với kỳ trước' }: { cur: number; prev?: number; label?: string }) {
  if (prev === undefined) return null;
  if (!prev) return <span className="text-stone-400">{label}: 0</span>;
  const pct = ((cur - prev) / prev) * 100;
  return (
    <span className={pct >= 0 ? 'text-emerald-600' : 'text-rose-600'}>
      {pct >= 0 ? '▲' : '▼'} {Math.abs(pct).toFixed(1)}% <span className="text-stone-400">{label}</span>
    </span>
  );
}
