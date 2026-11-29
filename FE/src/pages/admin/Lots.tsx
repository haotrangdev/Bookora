import { useState } from 'react';
import { Badge } from '../../components/ui';
import { d, vnd } from '../../format';
import { Head, List, Select, Table, useGet, usePaged } from './kit';

type Lot = {
  lotId: string;
  lotCode: string;
  isbn: string;
  title: string;
  supplierId: string;
  supplierName: string;
  voucherCode: string;
  receivedQty: number;
  qtyRemaining: number;
  unitCost: number;
  expiryDate: string | null;
  receivedAt: string;
  expired: boolean;
};
type Sup = { supplierId: string; name: string };

const STATUS: [string, string][] = [
  ['', 'Mọi trạng thái'],
  ['OPEN', 'Còn hàng'],
  ['DEPLETED', 'Đã hết'],
  ['EXPIRING', 'Sắp hết hạn'],
  ['EXPIRED', 'Quá hạn (còn hàng)'],
];

export default function Lots() {
  const [f, setF] = useState({ q: '', supplierId: '', status: 'OPEN', expiringDays: '30' });
  const set = (k: string) => (v: string) => setF({ ...f, [k]: v });
  const sup = useGet<{ items: Sup[] }>(['sup-select-all'], '/api/suppliers?pageSize=100');
  const list = usePaged<Lot>('lots', '/api/lots', { ...f, expiringDays: f.status === 'EXPIRING' ? f.expiringDays : '' });
  return (
    <>
      <Head title="Lô hàng" />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          value={f.q}
          onChange={(e) => set('q')(e.target.value)}
          placeholder="Mã lô, mã phiếu, ISBN, tên sách…"
          className="rounded border px-2 py-1 text-sm"
        />
        <Select
          value={f.supplierId}
          onChange={set('supplierId')}
          options={[['', 'Mọi nhà cung cấp'], ...(sup.data?.items ?? []).map((s) => [s.supplierId, s.name] as [string, string])]}
        />
        <Select value={f.status} onChange={set('status')} options={STATUS} />
        {f.status === 'EXPIRING' && (
          <input
            type="number"
            min={1}
            value={f.expiringDays}
            onChange={(e) => set('expiringDays')(e.target.value)}
            className="w-20 rounded border px-2 py-1 text-sm"
            title="Số ngày"
          />
        )}
      </div>
      <List r={list}>
        {(items) => (
          <Table head={['Mã lô', 'Sách', 'NCC · Phiếu nhập', 'Nhập', 'Còn', 'Giá vốn', 'Hạn dùng', 'Ngày nhập']}>
            {items.map((l) => (
              <tr key={l.lotId}>
                <td className="font-medium">{l.lotCode}</td>
                <td>
                  {l.title}
                  <br />
                  <span className="text-xs text-stone-500">{l.isbn}</span>
                </td>
                <td>
                  {l.supplierName}
                  <br />
                  <span className="text-xs text-stone-500">{l.voucherCode}</span>
                </td>
                <td>{l.receivedQty}</td>
                <td className="font-medium">{l.qtyRemaining}</td>
                <td>{vnd(l.unitCost)}</td>
                <td>{l.expiryDate ? <Badge tone={l.expired ? 'red' : 'green'}>{l.expiryDate}</Badge> : '—'}</td>
                <td>{d(l.receivedAt)}</td>
              </tr>
            ))}
          </Table>
        )}
      </List>
    </>
  );
}
