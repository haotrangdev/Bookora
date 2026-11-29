import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useDebounce } from 'use-debounce';
import { api } from '../../../api';
import type { Cust } from './lib';

type Props = { value: Cust | null; onChange: (c: Cust | null) => void };

export default function Customer({ value, onChange }: Props) {
  const [q, setQ] = useState('');
  const [dq] = useDebounce(q.trim(), 300);
  const list = useQuery({
    queryKey: ['pos-cust', dq],
    enabled: dq.length >= 2,
    queryFn: () => api<Cust[]>(`/api/staff/pos/customers?q=${encodeURIComponent(dq)}`),
  });
  if (value)
    return (
      <div className="flex items-center gap-2 border-b bg-amber-50 px-4 py-2 text-sm">
        <span>👤</span>
        <span className="min-w-0 flex-1 truncate">
          <b>{value.fullName}</b> <span className="text-stone-500">{value.phone}</span>
        </span>
        <button onClick={() => onChange(null)} aria-label="Bỏ khách" className="text-stone-400 hover:text-rose-600">
          ✕
        </button>
      </div>
    );
  return (
    <div className="relative border-b px-4 py-2">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="👤 Gắn khách thành viên (SĐT / tên) để tích điểm"
        className="w-full rounded-lg border px-3 py-1.5 text-sm"
      />
      {dq.length >= 2 && list.data && (
        <ul className="absolute inset-x-4 top-full z-10 mt-1 overflow-hidden rounded-lg border bg-white text-sm shadow-lg">
          {list.data.length === 0 && <li className="px-3 py-2 text-stone-400">Không tìm thấy khách.</li>}
          {list.data.map((c) => (
            <li key={c.customerId}>
              <button
                onClick={() => {
                  onChange(c);
                  setQ('');
                }}
                className="flex w-full justify-between px-3 py-2 text-left hover:bg-amber-50"
              >
                <span>{c.fullName}</span>
                <span className="text-stone-400">{c.phone}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
