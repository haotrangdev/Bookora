import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { Badge, Card, Empty, Err, Field, Loading, btn, input } from '../../components/ui';
import { RETURN_REASON, RETURN_STATUS, label } from '../../labels';
import { dt } from '../../format';
import type { OrderDetail, OrderSummary, Paged, ReturnRequest } from '../../types';

const images = (v: ReturnRequest['imageUrls']): string[] => {
  if (!v) return [];
  if (Array.isArray(v)) return v;
  try {
    return JSON.parse(v);
  } catch {
    return [];
  }
};
const tone = (s: string) => (s === 'COMPLETED' ? 'green' : s === 'REJECTED' || s === 'EXPIRED' ? 'red' : s === 'APPROVED' ? 'blue' : 'amber');

function NewReturn({ presetOrderId, onDone }: { presetOrderId?: string; onDone: () => void }) {
  const [orderId, setOrderId] = useState(presetOrderId ?? '');
  const [qty, setQty] = useState<Record<string, number>>({});
  const { data: orders } = useQuery({ queryKey: ['orders-completed'], queryFn: () => api<Paged<OrderSummary>>('/api/orders?status=COMPLETED') });
  const { data: order } = useQuery({ queryKey: ['order', orderId], enabled: !!orderId, queryFn: () => api<OrderDetail>(`/api/orders/${orderId}`) });
  const create = useMutation({
    mutationFn: (body: unknown) => api<{ status: string; autoApproved?: boolean }>('/api/returns', { method: 'POST', body }),
    onSuccess: onDone,
  });

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const urls = String(f.get('images') ?? '')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const items = order?.items.filter((i) => qty[i.orderItemId!] > 0).map((i) => ({ orderItemId: i.orderItemId!, quantity: qty[i.orderItemId!] }));
    create.mutate({
      orderId,
      reason: f.get('reason'),
      resolution: f.get('resolution'),
      ...(urls.length ? { imageUrls: urls } : {}),
      ...(items?.length ? { items } : {}),
    });
  };

  return (
    <form onSubmit={submit}>
      <Card className="space-y-3">
        <h2 className="font-bold">Yêu cầu đổi trả sách lỗi / giao sai</h2>
        <p className="text-xs text-stone-500">Chỉ áp dụng cho đơn sách giấy đã giao, trong thời hạn đổi trả; mỗi đơn gửi một yêu cầu.</p>
        <Field label="Đơn hàng">
          <select required value={orderId} onChange={(e) => (setOrderId(e.target.value), setQty({}))} className={input}>
            <option value="">Chọn đơn đã hoàn tất</option>
            {orders?.items.map((o) => (
              <option key={o.orderId} value={o.orderId}>
                {o.orderCode} · {o.firstTitle}
              </option>
            ))}
          </select>
        </Field>
        {order && (
          <div className="space-y-1">
            <p className="text-sm text-stone-600">Số lượng cuốn cần trả (để trống = trả cả đơn):</p>
            {order.items.map((i) => (
              <div key={i.orderItemId} className="flex items-center justify-between gap-3">
                <span className="line-clamp-1">
                  {i.title} (đã mua {i.quantity})
                </span>
                <input
                  type="number"
                  min={0}
                  max={i.quantity}
                  value={qty[i.orderItemId!] ?? ''}
                  onChange={(e) => setQty({ ...qty, [i.orderItemId!]: Number(e.target.value) })}
                  className="w-20 rounded border px-2 py-1"
                />
              </div>
            ))}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Lý do">
            <select name="reason" className={input} defaultValue="DEFECT">
              {Object.entries(RETURN_REASON).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Bạn muốn">
            <select name="resolution" className={input} defaultValue="REFUND">
              <option value="REFUND">Hoàn tiền</option>
              <option value="EXCHANGE">Đổi cuốn khác đúng/không lỗi</option>
            </select>
          </Field>
        </div>
        <Field label="Link ảnh minh chứng (mỗi dòng một link, tối đa 5)" hint="Có ảnh thì yêu cầu hợp lệ có thể được duyệt tự động.">
          <textarea name="images" rows={3} placeholder="https://..." className={input} />
        </Field>
        <button disabled={create.isPending || !orderId} className={btn}>
          Gửi yêu cầu
        </button>
        <Err error={create.error} />
      </Card>
    </form>
  );
}

export default function Returns() {
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();
  const preset = sp.get('orderId') ?? undefined;
  const [creating, setCreating] = useState(!!preset);
  const { data, isLoading } = useQuery({ queryKey: ['returns'], queryFn: () => api<ReturnRequest[]>('/api/returns') });

  return (
    <div className="max-w-2xl space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Đổi trả</h1>
        {!creating && (
          <button onClick={() => setCreating(true)} className={btn}>
            + Tạo yêu cầu
          </button>
        )}
      </div>
      {creating && (
        <NewReturn
          presetOrderId={preset}
          onDone={() => {
            setCreating(false);
            setSp({});
            qc.invalidateQueries({ queryKey: ['returns'] });
          }}
        />
      )}
      {isLoading && <Loading />}
      {data?.length === 0 && !creating && <Empty>Bạn chưa có yêu cầu đổi trả nào.</Empty>}
      {data?.map((r) => (
        <Card key={r.returnId} className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p>
              <Link to={`/orders/${r.orderId}`} className="font-bold text-amber-700">
                {r.orderCode}
              </Link>{' '}
              · {label(RETURN_REASON, r.reason)} · {r.resolution === 'EXCHANGE' ? 'Đổi sách' : 'Hoàn tiền'}
            </p>
            <Badge tone={tone(r.status)}>{label(RETURN_STATUS, r.status)}</Badge>
          </div>
          <p className="text-xs text-stone-500">Gửi lúc {dt(r.createdAt)}</p>
          {r.status === 'APPROVED' && r.shipBackDueAt && (
            <p className="rounded bg-sky-50 p-2 text-xs text-sky-800">Vui lòng gửi hàng về trước {dt(r.shipBackDueAt)}.</p>
          )}
          {r.inspectionNote && <p className="text-xs">Ghi chú của cửa hàng: {r.inspectionNote}</p>}
          {r.exchangeOrderId && (
            <p className="text-xs">
              Đơn thay thế:{' '}
              <Link to={`/orders/${r.exchangeOrderId}`} className="text-amber-700 underline">
                xem đơn
              </Link>
            </p>
          )}
          {images(r.imageUrls).length > 0 && (
            <div className="flex gap-2 pt-1">
              {images(r.imageUrls).map((u) => (
                <a key={u} href={u} target="_blank" rel="noreferrer" className="text-xs text-amber-700 underline">
                  Ảnh
                </a>
              ))}
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}
