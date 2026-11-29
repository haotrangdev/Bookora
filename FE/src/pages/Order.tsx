import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { vnd } from '../format';
import ReviewForm from '../components/ReviewForm';
import type { OrderDetail, Payment } from '../types';
import { vi } from '../labels';

export default function OrderPage() {
  const { orderId } = useParams();
  const qc = useQueryClient();
  const { data: o } = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => api<OrderDetail>(`/api/orders/${orderId}`),
    refetchInterval: (q) => (['PENDING_PAYMENT', 'CONFIRMED', 'PACKING'].includes(q.state.data?.orderStatus ?? '') ? 4000 : false),
  });
  const awaiting = o?.paymentMethod === 'SEPAY' && o.orderStatus === 'PENDING_PAYMENT';
  const { data: pay } = useQuery({
    queryKey: ['payment', orderId],
    enabled: awaiting,
    queryFn: () => api<Payment>(`/api/orders/${orderId}/payment`),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['order', orderId] });
  const cancel = useMutation({
    mutationFn: () =>
      api(`/api/orders/${orderId}/cancel`, {
        method: 'POST',
        body: { reason: 'Khách hủy đơn' },
      }),
    onSuccess: refresh,
  });

  if (!o) return <p className="text-stone-500">Đang tải...</p>;

  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="text-2xl font-bold">Đơn {o.orderCode}</h1>
      <p className="mt-1 text-sm text-stone-600">
        Trạng thái: <b>{vi(o.orderStatus)}</b> · Thanh toán: <b>{vi(o.paymentStatus)}</b> · {vi(o.paymentMethod)}
      </p>
      {o.paymentStatus === 'PAID' && <p className="mt-3 rounded bg-green-50 p-3 text-green-800">Đã thanh toán. Cảm ơn bạn!</p>}

      {awaiting && pay && (
        <div className="mt-4 grid gap-4 rounded-lg border bg-white p-4 sm:grid-cols-[200px_1fr]">
          <img src={pay.qrUrl} alt="QR thanh toán" className="w-full" />
          <div className="space-y-1 text-sm">
            <p>
              Ngân hàng: <b>{pay.bank}</b>
            </p>
            <p>
              Số tài khoản: <b>{pay.accountNo}</b> ({pay.accountName})
            </p>
            <p>
              Số tiền: <b className="text-amber-700">{vnd(pay.amount)}</b>
            </p>
            <p>
              Nội dung: <b>{pay.content}</b>
            </p>
            <p className="text-xs text-stone-500">Trang tự cập nhật khi nhận được tiền.</p>
          </div>
        </div>
      )}

      <div className="mt-6 rounded-lg border bg-white p-4 text-sm">
        {o.items.map((i) => (
          <div key={i.editionId} className="flex justify-between py-1">
            <Link to={`/books/${i.workId}`}>
              {i.title} × {i.quantity}
            </Link>
            <span>{vnd(i.lineTotal)}</span>
          </div>
        ))}
        {o.orderStatus === 'COMPLETED' && o.items.map((i) => <ReviewForm key={`r${i.editionId}`} editionId={i.editionId} workId={i.workId} />)}
        <div className="mt-2 flex justify-between border-t pt-2 font-bold">
          <span>Tổng cộng</span>
          <span>{vnd(o.totalAmount)}</span>
        </div>
      </div>
      {(o.orderStatus === 'PENDING_PAYMENT' || o.orderStatus === 'CONFIRMED') && (
        <button onClick={() => cancel.mutate()} className="mt-4 text-sm text-red-600">
          Hủy đơn
        </button>
      )}
      {cancel.error && <p className="text-sm text-red-600">{cancel.error.message}</p>}
      <div className="mt-4 flex flex-wrap gap-4 text-sm">
        {o.orderStatus === 'COMPLETED' && (
          <Link to={`/account/returns?orderId=${o.orderId}`} className="text-amber-700">
            Yêu cầu đổi trả sách lỗi / giao sai
          </Link>
        )}
        <Link to={`/account/support?orderCode=${o.orderCode}`} className="text-amber-700">
          Liên hệ hỗ trợ về đơn này
        </Link>
      </div>
    </div>
  );
}
