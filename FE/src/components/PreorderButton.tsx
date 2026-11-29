import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, token } from '../api';
import { Err, btn } from './ui';
import { useToast } from './Toast';

type Preorder = {
  preorderId: string;
  editionId: string;
  title: string;
  quantity: number;
  status: string;
  position: number | null;
  expectedAt: string | null;
  notifiedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
};

export const usePreorders = () =>
  useQuery({ queryKey: ['preorders'], queryFn: () => api<{ items: Preorder[]; total: number }>('/api/preorders'), enabled: !!token.get() });

export default function PreorderButton({ editionId }: { editionId: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [qty, setQty] = useState(1);
  const { data } = usePreorders();
  const mine = data?.items.find((p) => p.editionId === editionId && (p.status === 'WAITING' || p.status === 'NOTIFIED'));
  const create = useMutation({
    mutationFn: () => api('/api/preorders', { method: 'POST', body: { editionId, quantity: qty } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['preorders'] });
      toast('Đã đăng ký. Chúng tôi sẽ báo khi sách có hàng.', { action: { label: 'Xem', to: '/account/preorders' } });
    },
  });
  const cancel = useMutation({
    mutationFn: () => api(`/api/preorders/${mine!.preorderId}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['preorders'] }),
  });
  if (!token.get())
    return (
      <Link to={`/login?next=${encodeURIComponent(location.pathname)}`} className="mt-3 inline-block rounded-lg border px-4 py-2 text-sm hover:bg-stone-50">
        Đăng nhập để đăng ký nhận tin khi có hàng
      </Link>
    );
  return (
    <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
      {mine ? (
        <div className="flex flex-wrap items-center gap-3">
          <span>
            {mine.status === 'NOTIFIED'
              ? '🔔 Sách đã có hàng, hãy đặt mua sớm.'
              : `⏳ Bạn đã đăng ký (${mine.quantity} cuốn${mine.position ? `, thứ tự #${mine.position}` : ''}).`}
          </span>
          <button disabled={cancel.isPending} onClick={() => cancel.mutate()} className="text-stone-500 underline">
            Hủy đăng ký
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <span>Hết hàng? Đăng ký để được báo khi có lại.</span>
          <input
            type="number"
            min={1}
            max={100}
            value={qty}
            onChange={(e) => setQty(Math.max(1, Number(e.target.value) || 1))}
            className="w-16 rounded border px-2 py-1"
            aria-label="Số lượng"
          />
          <button disabled={create.isPending} onClick={() => create.mutate()} className={btn}>
            Báo tôi khi có hàng
          </button>
        </div>
      )}
      <Err error={create.error ?? cancel.error} />
    </div>
  );
}
