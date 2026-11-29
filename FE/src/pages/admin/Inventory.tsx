import { Fragment, useState } from 'react';
import { Badge, Err, Pager, input } from '../../components/ui';
import { Head, Select, Table, useGet, usePaged } from './kit';

type Row = {
  editionId: string;
  sku: string | null;
  isbn: string;
  title: string;
  publisher: string;
  businessStatus: string;
  qtyOnHand: number;
  qtyReserved: number;
  qtyAvailable: number;
  qtyPlaced: number;
  minStockLevel: number;
  belowMin: boolean;
};
type Detail = {
  locations: { locationId: string; code: string; zone: string | null; qty: number; qtyReserved: number; qtyAvailable: number }[];
  unassigned: number;
  unassignedReserved: number;
  unassignedAvailable: number;
};
type Supplier = { supplierId: string; name: string };
type Publisher = { publisherId: string; name: string };

const FILTERS: [string, string][] = [
  ['', 'Tất cả'],
  ['in_stock', 'Còn khả dụng'],
  ['below_min', 'Dưới mức tối thiểu'],
  ['out_of_stock', 'Hết hàng'],
  ['reserved', 'Đang giữ hàng'],
  ['unassigned', 'Chưa xếp vị trí'],
  ['pending_inspection', 'Chờ kiểm hàng'],
];
const STATUS: [string, string][] = [
  ['', 'Mọi trạng thái'],
  ['ON_SALE', 'Đang bán'],
  ['HIDDEN', 'Ẩn'],
  ['DISCONTINUED', 'Ngừng kinh doanh'],
];

function Locations({ id }: { id: string }) {
  const { data, error } = useGet<Detail>(['inventory', id], `/api/inventory/${id}`);
  if (error) return <Err error={error} />;
  if (!data) return <p className="text-xs text-stone-500">Đang tải...</p>;
  const rows = [
    ...data.locations.map((l) => ({
      key: l.locationId,
      code: l.code,
      zone: l.zone,
      qty: l.qty,
      held: l.qtyReserved,
      avail: l.qtyAvailable,
    })),
    ...(data.unassigned > 0
      ? [{ key: 'none', code: 'Chưa xếp vị trí', zone: null, qty: data.unassigned, held: data.unassignedReserved, avail: data.unassignedAvailable }]
      : []),
  ];
  if (!rows.length) return <p className="text-xs text-stone-500">Chưa có tồn.</p>;
  return (
    <table className="w-full max-w-xl text-xs">
      <thead className="text-stone-500">
        <tr>
          {['Vị trí', 'Khu', 'Tồn', 'Giữ', 'Khả dụng'].map((h) => (
            <th key={h} className="py-1 text-left font-normal">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-t">
            <td className="py-1">{r.code}</td>
            <td>{r.zone ?? '—'}</td>
            <td>{r.qty}</td>
            <td>{r.held}</td>
            <td className="font-medium">{r.avail}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function AdminInventory() {
  const [f, setF] = useState({ q: '', filter: '', businessStatus: '', zone: '', supplierId: '', publisherId: '' });
  const [pq, setPq] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const { data, error, page, setPage } = usePaged<Row>('admin-inventory', '/api/inventory', f);
  const sup = useGet<{ items: Supplier[] }>(['sup-select-all'], '/api/suppliers?pageSize=100');
  const pubs = useGet<{ items: Publisher[] }>(['publishers-search', pq], `/api/publishers?q=${encodeURIComponent(pq)}`);
  const zones = useGet<{ items: string[] }>(['location-zones'], '/api/locations/zones');
  const set = (patch: Partial<typeof f>) => {
    setF({ ...f, ...patch });
    setPage(1);
  };
  return (
    <>
      <Head title="Tồn kho">
        <input value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="Tên sách, SKU, ISBN hoặc mã vị trí" className={`${input} !w-64`} />
        <Select value={f.filter} onChange={(v) => set({ filter: v })} options={FILTERS} />
        <Select value={f.businessStatus} onChange={(v) => set({ businessStatus: v })} options={STATUS} />
        <Select
          value={f.supplierId}
          onChange={(v) => set({ supplierId: v })}
          options={[['', 'Mọi nhà cung cấp'], ...(sup.data?.items ?? []).map((s) => [s.supplierId, s.name] as [string, string])]}
        />
        <input value={pq} onChange={(e) => setPq(e.target.value)} placeholder="Tìm NXB…" className={`${input} !w-32`} />
        <Select
          value={f.publisherId}
          onChange={(v) => set({ publisherId: v })}
          options={[['', 'Mọi NXB'], ...(pubs.data?.items ?? []).map((x) => [x.publisherId, x.name] as [string, string])]}
        />
        <Select
          value={f.zone}
          onChange={(v) => set({ zone: v })}
          options={[['', 'Mọi khu'], ...(zones.data?.items ?? []).map((z) => [z, z] as [string, string])]}
        />
      </Head>
      <Err error={error} />
      <Table head={['SKU', 'Sách', 'ISBN', 'Tồn', 'Giữ', 'Khả dụng', 'Đã xếp', 'Tối thiểu']}>
        {data?.items.map((r) => (
          <Fragment key={r.editionId}>
            <tr className={`cursor-pointer ${r.belowMin ? 'bg-red-50' : ''}`} onClick={() => setOpen(open === r.editionId ? null : r.editionId)}>
              <td className="font-mono text-xs">{r.sku ?? '—'}</td>
              <td>
                {r.title}
                {r.businessStatus !== 'ON_SALE' && <Badge tone="gray">{STATUS.find(([v]) => v === r.businessStatus)?.[1] ?? r.businessStatus}</Badge>}
              </td>
              <td>{r.isbn}</td>
              <td>{r.qtyOnHand}</td>
              <td>{r.qtyReserved}</td>
              <td className="font-medium">{r.qtyAvailable}</td>
              <td>
                {r.qtyPlaced}/{r.qtyOnHand}
              </td>
              <td>{r.minStockLevel}</td>
            </tr>
            {open === r.editionId && (
              <tr className="bg-stone-50">
                <td colSpan={8}>
                  <Locations id={r.editionId} />
                </td>
              </tr>
            )}
          </Fragment>
        ))}
      </Table>
      {data && data.totalPages > 1 && <Pager page={page} totalPages={data.totalPages} onChange={setPage} />}
    </>
  );
}
