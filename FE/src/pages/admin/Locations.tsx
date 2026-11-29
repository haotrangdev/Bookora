import { useState } from 'react';
import { vi } from '../../labels';
import { Badge, Card, Err, Field, btn, input } from '../../components/ui';
import { Head, List, Mini, Select, Table, useAct, useGet, usePaged } from './kit';

type Loc = {
  locationId: string;
  code: string;
  zone: string | null;
  shelf: string | null;
  bin: string | null;
  status: string;
  skuCount: number;
  totalQty: number;
};
type Stock = { editionId: string; isbn: string; title: string; qty: number };
type Paged<T> = { items: T[] };

function Form({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ code: '', zone: '', shelf: '', bin: '' });
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const act = useAct(['locations', 'location-zones'], onDone);
  return (
    <Card className="mb-4 space-y-3">
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Mã vị trí (in trên kệ)">
          <input value={f.code} onChange={set('code')} className={input} placeholder="A1-02-03" />
        </Field>
        <Field label="Khu">
          <input value={f.zone} onChange={set('zone')} className={input} />
        </Field>
        <Field label="Kệ">
          <input value={f.shelf} onChange={set('shelf')} className={input} />
        </Field>
        <Field label="Ô">
          <input value={f.bin} onChange={set('bin')} className={input} />
        </Field>
      </div>
      <button
        className={btn}
        disabled={!f.code || act.isPending}
        onClick={() => act.mutate({ path: '/api/locations', body: Object.fromEntries(Object.entries(f).filter(([, v]) => v)) })}
      >
        Tạo vị trí
      </button>
      <Err error={act.error} />
    </Card>
  );
}

function Transfer({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ isbn: '', fromLocationCode: '', toLocationCode: '', quantity: '1', note: '' });
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const act = useAct(['locations', 'location-stock', 'inventory', 'admin-inventory'], onDone);
  const body = {
    isbn: f.isbn,
    quantity: Number(f.quantity),
    ...(f.fromLocationCode && { fromLocationCode: f.fromLocationCode }),
    ...(f.toLocationCode && { toLocationCode: f.toLocationCode }),
    ...(f.note && { note: f.note }),
  };
  return (
    <Card className="mb-4 space-y-3">
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="ISBN / mã sản phẩm">
          <input value={f.isbn} onChange={set('isbn')} className={input} />
        </Field>
        <Field label="Từ vị trí (trống = hàng chưa xếp)">
          <input value={f.fromLocationCode} onChange={set('fromLocationCode')} className={input} />
        </Field>
        <Field label="Đến vị trí (trống = bỏ xếp)">
          <input value={f.toLocationCode} onChange={set('toLocationCode')} className={input} />
        </Field>
        <Field label="Số lượng">
          <input type="number" min={1} value={f.quantity} onChange={set('quantity')} className={input} />
        </Field>
      </div>
      <Field label="Ghi chú">
        <input value={f.note} onChange={set('note')} className={input} />
      </Field>
      <button
        className={btn}
        disabled={!f.isbn || !(f.fromLocationCode || f.toLocationCode) || act.isPending}
        onClick={() => act.mutate({ path: '/api/locations/transfers', body })}
      >
        Xếp / chuyển hàng
      </button>
      <Err error={act.error} />
    </Card>
  );
}

function Row({ l, act }: { l: Loc; act: ReturnType<typeof useAct> }) {
  const [open, setOpen] = useState(false);
  const { data } = useGet<Paged<Stock>>(['location-stock', l.locationId], `/api/locations/stock?locationId=${l.locationId}`, open);
  return (
    <>
      <tr>
        <td className="font-medium">{l.code}</td>
        <td>{[l.zone, l.shelf, l.bin].filter(Boolean).join(' › ')}</td>
        <td>{l.skuCount}</td>
        <td>{l.totalQty}</td>
        <td>
          <Badge tone={l.status === 'ACTIVE' ? 'green' : 'red'}>{vi(l.status)}</Badge>
        </td>
        <td className="space-x-1 whitespace-nowrap">
          <Mini onClick={() => setOpen(!open)}>Hàng</Mini>
          <Mini
            tone={l.status === 'ACTIVE' ? 'text-red-600' : 'text-green-700'}
            onClick={() =>
              act.mutate({ path: `/api/locations/${l.locationId}`, method: 'PATCH', body: { status: l.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' } })
            }
          >
            {l.status === 'ACTIVE' ? 'Ngừng' : 'Dùng lại'}
          </Mini>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={6} className="bg-stone-50 text-xs">
            {data?.items.length
              ? data.items.map((s) => (
                  <p key={s.editionId}>
                    {s.title} · {s.isbn} · {s.qty} cuốn
                  </p>
                ))
              : 'Trống'}
          </td>
        </tr>
      )}
    </>
  );
}

export default function Locations() {
  const [mode, setMode] = useState<'' | 'new' | 'move'>('');
  const [f, setF] = useState({ q: '', zone: '', status: '', hasStock: '' });
  const set = (k: string) => (v: string) => setF({ ...f, [k]: v });
  const zones = useGet<Paged<string>>(['location-zones'], '/api/locations/zones');
  const list = usePaged<Loc>('locations', '/api/locations', f);
  const act = useAct(['locations', 'location-stock']);
  return (
    <>
      <Head title="Vị trí kho">
        <Mini onClick={() => setMode(mode === 'new' ? '' : 'new')}>+ Vị trí</Mini>
        <Mini onClick={() => setMode(mode === 'move' ? '' : 'move')}>Xếp / chuyển hàng</Mini>
      </Head>
      {mode === 'new' && <Form onDone={() => setMode('')} />}
      {mode === 'move' && <Transfer onDone={() => setMode('')} />}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input value={f.q} onChange={(e) => set('q')(e.target.value)} placeholder="Mã vị trí, khu, kệ, ô…" className="rounded border px-2 py-1 text-sm" />
        <Select value={f.zone} onChange={set('zone')} options={[['', 'Mọi khu'], ...(zones.data?.items ?? []).map((z) => [z, z] as [string, string])]} />
        <Select
          value={f.status}
          onChange={set('status')}
          options={[
            ['', 'Mọi trạng thái'],
            ['ACTIVE', 'Đang dùng'],
            ['INACTIVE', 'Ngừng'],
          ]}
        />
        <Select
          value={f.hasStock}
          onChange={set('hasStock')}
          options={[
            ['', 'Có/không hàng'],
            ['true', 'Đang có hàng'],
            ['false', 'Đang trống'],
          ]}
        />
      </div>
      <Err error={act.error} />
      <List r={list}>
        {(items) => (
          <Table head={['Mã', 'Khu › Kệ › Ô', 'Đầu sách', 'SL', 'Trạng thái', '']}>
            {items.map((l) => (
              <Row key={l.locationId} l={l} act={act} />
            ))}
          </Table>
        )}
      </List>
    </>
  );
}
