import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { dt, vnd } from '../../format';
import { Badge, Err, btn } from '../../components/ui';
import { useBooks } from '../../hooks';
import type { Bundle, BookItem } from '../../types';
import { Head, Mini, Table, useAct } from './kit';
import { useDialogs } from '../../components/Dialogs';

type Pick = { editionId: string; title: string; price: number; quantity: number };
const inp = 'rounded border px-2 py-1 text-sm';
const iso = (v: FormDataEntryValue | null) => (v ? new Date(String(v)).toISOString() : null);

function Form({ onDone }: { onDone: () => void }) {
  const [q, setQ] = useState('');
  const [picks, setPicks] = useState<Pick[]>([]);
  const found = useBooks({ q });
  const act = useAct('admin-bundles', onDone);
  const regular = picks.reduce((s, p) => s + p.price * p.quantity, 0);
  const add = (b: BookItem) =>
    !picks.some((p) => p.editionId === b.editionId) && setPicks([...picks, { editionId: b.editionId, title: b.title, price: b.price, quantity: 1 }]);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    act.mutate({
      path: '/api/admin/bundles',
      body: {
        name: f.get('name'),
        description: f.get('description') || null,
        bundlePrice: Number(f.get('bundlePrice')),
        startAt: iso(f.get('startAt')),
        endAt: iso(f.get('endAt')),
        items: picks.map(({ editionId, quantity }) => ({ editionId, quantity })),
      },
    });
  };
  return (
    <form onSubmit={submit} className="mb-6 grid gap-3 rounded-xl border bg-white p-4 md:grid-cols-2">
      <div className="space-y-2">
        <input name="name" required placeholder="Tên combo" className={`${inp} w-full`} />
        <input name="description" placeholder="Mô tả ngắn" className={`${inp} w-full`} />
        <div className="grid grid-cols-2 gap-2 text-xs text-stone-500">
          <label>
            Bắt đầu
            <input name="startAt" type="datetime-local" className={`${inp} w-full`} />
          </label>
          <label>
            Kết thúc
            <input name="endAt" type="datetime-local" className={`${inp} w-full`} />
          </label>
        </div>
        <label className="block text-xs text-stone-500">
          Giá combo (₫){regular > 0 && <span> · tổng giá lẻ {vnd(regular)}</span>}
          <input name="bundlePrice" type="number" min={1} max={Math.max(regular - 1, 1)} required className={`${inp} w-full`} />
        </label>
        <button disabled={picks.length < 2 || act.isPending} className={btn}>
          Tạo combo
        </button>
        <Err error={act.error} />
      </div>
      <div className="space-y-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm sách giấy để thêm…" className={`${inp} w-full`} />
        {q && (
          <ul className="max-h-40 overflow-auto rounded border text-sm">
            {found.data?.items.slice(0, 8).map((b) => (
              <li key={b.editionId}>
                <button type="button" onClick={() => add(b)} className="flex w-full justify-between px-2 py-1 text-left hover:bg-amber-50">
                  <span className="truncate">{b.title}</span>
                  <span className="text-xs text-stone-400">{vnd(b.price)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <ul className="space-y-1 text-sm">
          {picks.map((p) => (
            <li key={p.editionId} className="flex items-center gap-2">
              <span className="flex-1 truncate">{p.title}</span>
              <input
                type="number"
                min={1}
                max={10}
                value={p.quantity}
                onChange={(e) => setPicks(picks.map((x) => (x === p ? { ...x, quantity: Number(e.target.value) } : x)))}
                className={`${inp} w-14`}
              />
              <Mini tone="text-red-600" onClick={() => setPicks(picks.filter((x) => x !== p))}>
                Bỏ
              </Mini>
            </li>
          ))}
        </ul>
      </div>
    </form>
  );
}

export default function AdminBundles() {
  const { confirm } = useDialogs();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ['admin-bundles'], queryFn: () => api<Bundle[]>('/api/admin/bundles') });
  const act = useAct('admin-bundles');
  return (
    <>
      <Head title="Combo sách">
        <button onClick={() => setOpen(!open)} className={btn}>
          {open ? 'Đóng' : '+ Tạo combo'}
        </button>
      </Head>
      {open && <Form onDone={() => setOpen(false)} />}
      <Err error={act.error} />
      <Table head={['Combo', 'Sách', 'Giá combo', 'Tiết kiệm', 'Thời gian', 'Trạng thái', '']}>
        {data?.map((b) => (
          <tr key={b.bundleId} className="align-top">
            <td>{b.name}</td>
            <td className="text-xs">{b.items.map((i) => `${i.quantity}× ${i.title}`).join(', ')}</td>
            <td>
              {vnd(b.bundlePrice)}
              <p className="text-xs text-stone-400 line-through">{vnd(b.regularPrice)}</p>
            </td>
            <td>{vnd(b.saving)}</td>
            <td className="text-xs">
              {b.startAt ? dt(b.startAt) : 'Ngay'} → {b.endAt ? dt(b.endAt) : 'Không hạn'}
            </td>
            <td>
              <Badge tone={b.status === 'ACTIVE' ? 'green' : 'gray'}>{b.status === 'ACTIVE' ? 'Đang bật' : 'Tạm tắt'}</Badge>
            </td>
            <td className="space-x-1 whitespace-nowrap">
              <Mini
                onClick={() =>
                  act.mutate({ path: `/api/admin/bundles/${b.bundleId}`, method: 'PATCH', body: { status: b.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' } })
                }
              >
                {b.status === 'ACTIVE' ? 'Tắt' : 'Bật'}
              </Mini>
              <Mini
                tone="text-red-600"
                onClick={async () =>
                  (await confirm('Xóa combo này?', { danger: true })) && act.mutate({ path: `/api/admin/bundles/${b.bundleId}`, method: 'DELETE' })
                }
              >
                Xóa
              </Mini>
            </td>
          </tr>
        ))}
      </Table>
    </>
  );
}
