import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { vnd } from '../../format';
import { Badge, Card, Err, Loading, PayBox, btn, btnGhost, input } from '../../components/ui';
import { ORDER_STATUS, PAYMENT_STATUS, label } from '../../labels';
import type { OrderDetail, Payment } from '../../types';
import { useDialogs } from '../../components/Dialogs';

export default function GuestOrder() {
  const { confirm } = useDialogs();
  const { orderId } = useParams();
  const [sp] = useSearchParams();
  const t = sp.get('token') ?? '';
  const qs = `?token=${encodeURIComponent(t)}`;
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const key = ['guest-order', orderId, t];
  const { data: o, error } = useQuery({
    queryKey: key,
    enabled: !!t,
    queryFn: () => api<OrderDetail & { shippingAddress?: { receiverName?: string; phone?: string; detail?: string } }>(`/api/guest/orders/${orderId}${qs}`),
    refetchInterval: (q) => (q.state.data?.orderStatus === 'PENDING_PAYMENT' ? 4000 : false),
  });
  const waiting = o?.paymentMethod === 'SEPAY' && o.orderStatus === 'PENDING_PAYMENT';
  const { data: pay } = useQuery({
    queryKey: ['guest-pay', orderId],
    enabled: waiting,
    queryFn: () => api<Payment>(`/api/guest/orders/${orderId}/payment${qs}`),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const cancel = useMutation({
    mutationFn: () => api(`/api/guest/orders/${orderId}/cancel${qs}`, { method: 'POST', body: { reason: 'Khách hủy đơn' } }),
    onSuccess: refresh,
  });
  const edit = useMutation({
    mutationFn: (body: Record<string, string>) => api(`/api/guest/orders/${orderId}/address${qs}`, { method: 'PATCH', body }),
    onSuccess: () => (setEditing(false), refresh()),
  });

  const onEdit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    edit.mutate(Object.fromEntries(Object.entries(f).filter(([, v]) => v.trim())));
  };

  if (!t) return <p className="text-sm text-red-600">Liên kết thiếu mã truy cập. Hãy dùng link trong email xác nhận hoặc tra cứu đơn bằng số điện thoại.</p>;
  if (error)
    return (
      <div className="space-y-2">
        <p className="text-sm text-red-600">{error.message}</p>
        <Link to="/guest/lookup" className="text-sm text-amber-700">
          Tra cứu lại đơn bằng OTP
        </Link>
      </div>
    );
  if (!o) return <Loading />;
  const canCancel = o.orderStatus === 'PENDING_PAYMENT' || o.orderStatus === 'CONFIRMED';
  const canEdit = canCancel && o.fulfillment !== 'PICKUP';

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-2xl font-bold">Đơn {o.orderCode}</h1>
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone="blue">{label(ORDER_STATUS, o.orderStatus)}</Badge>
        <Badge>{label(PAYMENT_STATUS, o.paymentStatus)}</Badge>
        <span className="text-stone-500">{o.paymentMethod === 'COD' ? 'Thanh toán khi nhận hàng' : 'Chuyển khoản'}</span>
      </p>
      {o.paymentStatus === 'PAID' && <p className="rounded bg-green-50 p-3 text-sm text-green-800">Đã thanh toán. Cảm ơn bạn!</p>}
      {o.fulfillment === 'PICKUP' && (
        <p className="rounded bg-sky-50 p-3 text-sm text-sky-900">
          Đơn nhận tại quầy: cửa hàng sẽ báo khi sách sẵn sàng, vui lòng mang theo mã đơn và số điện thoại đặt hàng.
        </p>
      )}

      {waiting && pay && (
        <>
          <PayBox pay={pay} />
        </>
      )}

      <Card>
        {o.items.map((i) => (
          <div key={i.editionId} className="flex justify-between py-1">
            <span>
              {i.title} × {i.quantity}
            </span>
            <span>{vnd(i.lineTotal)}</span>
          </div>
        ))}
        <div className="mt-2 flex justify-between border-t pt-2 font-bold">
          <span>Tổng cộng</span>
          <span>{vnd(o.totalAmount)}</span>
        </div>
      </Card>

      {canEdit && (
        <div>
          {editing ? (
            <form onSubmit={onEdit} className="grid gap-2 rounded border bg-white p-3 sm:grid-cols-2">
              <input name="receiverName" placeholder="Tên người nhận mới" className={input} />
              <input name="phone" placeholder="SĐT nhận hàng mới" className={input} />
              <input name="detail" placeholder="Số nhà, tên đường mới" className={`${input} sm:col-span-2`} />
              <p className="text-xs text-stone-500 sm:col-span-2">Chỉ nhập phần cần sửa. Đổi tỉnh/quận/phường: hãy hủy đơn và đặt lại.</p>
              <div className="flex gap-2 sm:col-span-2">
                <button disabled={edit.isPending} className={btn}>
                  Lưu
                </button>
                <button type="button" onClick={() => setEditing(false)} className={btnGhost}>
                  Hủy
                </button>
              </div>
              <Err error={edit.error} />
            </form>
          ) : (
            <button onClick={() => setEditing(true)} className="text-sm text-amber-700">
              Sửa người nhận / địa chỉ chi tiết
            </button>
          )}
        </div>
      )}
      {canCancel && (
        <button onClick={async () => (await confirm('Hủy đơn này?', { danger: true })) && cancel.mutate()} className="block text-sm text-red-600">
          Hủy đơn
        </button>
      )}
      <Err error={cancel.error} />
      <p className="text-xs text-stone-500">
        Cần hỗ trợ?{' '}
        <Link to={`/contact?orderCode=${o.orderCode}`} className="text-amber-700">
          Liên hệ cửa hàng
        </Link>
        . Lưu lại đường link này (hoặc dùng email xác nhận) để xem lại đơn; email xác nhận cũng có link nâng cấp thành tài khoản để giữ lịch sử và điểm.
      </p>
    </div>
  );
}
