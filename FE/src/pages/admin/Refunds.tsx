import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { dt, vnd } from '../../format';
import type { Paged } from '../../types';
import { useDialogs } from '../../components/Dialogs';
import { vi } from '../../labels';

type Refund = {
  refundId: string;
  refundCode: string;
  orderCode: string | null;
  source: string;
  amount: number;
  status: string;
  hasAccount: boolean;
  createdAt: string;
};
type Payout = {
  bankName: string | null;
  accountHolderName: string | null;
  accountNumber: string | null;
};

export default function AdminRefunds() {
  const { ask } = useDialogs();
  const qc = useQueryClient();
  const [status, setStatus] = useState('AWAITING_APPROVAL');
  const [page, setPage] = useState(1);
  const [payout, setPayout] = useState<Record<string, Payout>>({});
  const { data, error } = useQuery({
    queryKey: ['admin-refunds', status, page],
    queryFn: () => api<Paged<Refund>>(`/api/admin/refunds?page=${page}${status ? `&status=${status}` : ''}`),
  });
  const view = useMutation({
    mutationFn: (id: string) => api<Payout>(`/api/admin/refunds/${id}`),
    onSuccess: (r, id) => setPayout((p) => ({ ...p, [id]: r })),
  });
  const complete = useMutation({
    mutationFn: (v: { id: string; bankTxnRef: string }) =>
      api(`/api/admin/refunds/${v.id}/complete`, {
        method: 'POST',
        body: { bankTxnRef: v.bankTxnRef },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-refunds'] }),
  });
  const pay = async (id: string) => {
    const v = await ask({ title: 'Xác nhận đã chuyển khoản', fields: [{ name: 'ref', label: 'Mã giao dịch ngân hàng', required: true }] });
    if (v) complete.mutate({ id, bankTxnRef: v.ref });
  };
  return (
    <>
      <div className="mb-4 flex items-center gap-3">
        <h1 className="text-xl font-bold">Hoàn tiền</h1>
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          className="rounded border px-2 py-1 text-sm"
        >
          <option value="AWAITING_APPROVAL">Chờ chuyển khoản</option>
          <option value="REFUNDED">Đã hoàn</option>
          <option value="">Tất cả</option>
        </select>
      </div>
      {(error ?? view.error ?? complete.error) && <p className="mb-2 text-sm text-red-600">{(error ?? view.error ?? complete.error)!.message}</p>}
      {data?.items.length === 0 && <p className="text-stone-500">Không có khoản hoàn tiền.</p>}
      <div className="space-y-2">
        {data?.items.map((r) => (
          <div key={r.refundId} className="rounded-lg border bg-white p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <b>{r.refundCode}</b> · {r.orderCode} · {vi(r.source)}
                <p className="text-xs text-stone-500">
                  {dt(r.createdAt)} · {r.hasAccount ? 'đã có tài khoản nhận' : 'chưa có tài khoản nhận'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <b className="text-amber-700">{vnd(r.amount)}</b>
                <span className="rounded bg-stone-100 px-2 py-0.5 text-xs">{vi(r.status)}</span>
                {r.hasAccount && (
                  <button onClick={() => view.mutate(r.refundId)} className="rounded border px-2 py-1 text-xs">
                    Xem TK nhận
                  </button>
                )}
                {r.status === 'AWAITING_APPROVAL' && (
                  <button onClick={() => pay(r.refundId)} className="rounded bg-green-600 px-2 py-1 text-xs text-white">
                    Đã chuyển khoản
                  </button>
                )}
              </div>
            </div>
            {payout[r.refundId] && (
              <p className="mt-2 rounded bg-amber-50 p-2 text-xs">
                {payout[r.refundId].bankName} · {payout[r.refundId].accountNumber} · {payout[r.refundId].accountHolderName}
              </p>
            )}
          </div>
        ))}
      </div>
      {data && data.totalPages > 1 && (
        <div className="mt-4 flex items-center gap-3 text-sm">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded border px-2 py-1 disabled:opacity-40">
            ←
          </button>
          {page}/{data.totalPages}
          <button disabled={page >= data.totalPages} onClick={() => setPage(page + 1)} className="rounded border px-2 py-1 disabled:opacity-40">
            →
          </button>
        </div>
      )}
    </>
  );
}
