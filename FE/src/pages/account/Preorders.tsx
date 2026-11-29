import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { usePreorders } from '../../components/PreorderButton';
import { Badge, Card, Empty, Err, Loading, btnGhost } from '../../components/ui';
import { d } from '../../format';

const STATUS: Record<string, [string, 'gray' | 'green' | 'amber' | 'red' | 'blue']> = {
  WAITING: ['Đang chờ hàng', 'amber'],
  NOTIFIED: ['Đã có hàng', 'green'],
  FULFILLED: ['Đã mua', 'blue'],
  CANCELLED: ['Đã hủy', 'gray'],
  EXPIRED: ['Hết hạn', 'red'],
};

export default function Preorders() {
  const qc = useQueryClient();
  const { data, error } = usePreorders();
  const cancel = useMutation({
    mutationFn: (id: string) => api(`/api/preorders/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['preorders'] }),
  });
  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="text-2xl font-bold">Đặt trước / báo có hàng</h1>
      <p className="text-sm text-stone-500">Khi sách hết hàng có lại, chúng tôi gửi thông báo theo thứ tự đăng ký. Đăng ký này không giữ hàng hay thu tiền.</p>
      <Err error={error ?? cancel.error} />
      {!data && !error && <Loading />}
      {data?.items.length === 0 && <Empty>Bạn chưa đăng ký sách nào.</Empty>}
      <div className="space-y-2">
        {data?.items.map((p) => {
          const [label, tone] = STATUS[p.status] ?? [p.status, 'gray' as const];
          const active = p.status === 'WAITING' || p.status === 'NOTIFIED';
          return (
            <Card key={p.preorderId} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <Link to={`/books?q=${encodeURIComponent(p.title)}`} className="font-medium hover:text-amber-700">
                  {p.title}
                </Link>
                <p className="text-xs text-stone-500">
                  {p.quantity} cuốn
                  {p.position ? ` · thứ tự #${p.position}` : ''}
                  {p.expectedAt ? ` · dự kiến ${p.expectedAt.split('-').reverse().join('/')}` : ''}
                  {p.status === 'NOTIFIED' && p.expiresAt ? ` · giữ thông báo đến ${d(p.expiresAt)}` : ''}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Badge tone={tone}>{label}</Badge>
                {active && (
                  <button disabled={cancel.isPending} onClick={() => cancel.mutate(p.preorderId)} className={btnGhost}>
                    Hủy
                  </button>
                )}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
