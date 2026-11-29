import { useState } from 'react';
import { Badge, Err, input } from '../../../components/ui';
import { api } from '../../../api';
import { dt, vnd } from '../../../format';
import { List, Mini, Table, useAct, usePaged } from '../kit';
import Receipt from './Receipt';
import { methodName, type Sale } from './lib';
import { useDialogs } from '../../../components/Dialogs';

export default function Sales() {
  const { ask } = useDialogs();
  const [q, setQ] = useState('');
  const [view, setView] = useState<Sale | null>(null);
  const r = usePaged<Sale>('pos-sales', '/api/staff/pos/sales', { q });
  const act = useAct(['pos-sales', 'pos-shift', 'pos-search']);
  const voidSale = async (id: string) => {
    const v = await ask({ title: 'Hủy hóa đơn', fields: [{ name: 'reason', label: 'Lý do hủy hóa đơn', required: true }] });
    if (v) act.mutate({ path: `/api/staff/pos/sales/${id}/void`, body: { reason: v.reason } });
  };
  const open = (id: string) => api<Sale>(`/api/staff/pos/sales/${id}`).then(setView);
  return (
    <div className="flex-1 space-y-3 overflow-y-auto p-4">
      <input
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          r.setPage(1);
        }}
        placeholder="Tìm theo mã hóa đơn"
        className={`${input} max-w-xs`}
      />
      <Err error={act.error} />
      <List r={r}>
        {(items) => (
          <Table head={['Mã', 'Thanh toán', 'Tổng', 'Thu ngân', 'Lúc', 'Trạng thái', '']}>
            {items.map((s) => (
              <tr key={s.saleId}>
                <td className="font-medium">{s.saleCode}</td>
                <td>{methodName(s.paymentMethod)}</td>
                <td className="tabular-nums">{vnd(s.totalAmount)}</td>
                <td>{s.staffName}</td>
                <td className="text-xs">{dt(s.createdAt)}</td>
                <td>
                  <Badge tone={s.status === 'COMPLETED' ? 'green' : 'red'}>{s.status === 'COMPLETED' ? 'Hoàn tất' : 'Đã hủy'}</Badge>
                </td>
                <td className="space-x-1 whitespace-nowrap">
                  <Mini onClick={() => open(s.saleId)}>Xem</Mini>
                  {s.status === 'COMPLETED' && (
                    <Mini tone="text-red-600" onClick={() => voidSale(s.saleId)}>
                      Hủy
                    </Mini>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </List>
      {view && <Receipt sale={view} onClose={() => setView(null)} />}
    </div>
  );
}
