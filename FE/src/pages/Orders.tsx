import { useQuery } from '@tanstack/react-query';
import { Link, Navigate } from 'react-router-dom';
import { api, token } from '../api';
import { vnd } from '../format';
import type { OrderSummary, Paged } from '../types';
import { vi } from '../labels';

export default function Orders() {
  const { data } = useQuery({
    queryKey: ['orders'],
    queryFn: () => api<Paged<OrderSummary>>('/api/orders'),
    enabled: !!token.get(),
  });
  if (!token.get()) return <Navigate to="/login?next=/orders" />;
  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="mb-4 text-2xl font-bold">Đơn hàng của tôi</h1>
      {data?.items.length === 0 && <p className="text-stone-500">Bạn chưa có đơn hàng nào.</p>}
      {data?.items.map((o) => (
        <Link
          key={o.orderId}
          to={`/orders/${o.orderId}`}
          className="mb-2 flex items-center justify-between rounded-lg border bg-white p-3 text-sm hover:shadow"
        >
          <div>
            <b>{o.orderCode}</b>
            <p className="text-stone-500">
              {o.firstTitle}
              {o.itemCount > 1 ? ` và ${o.itemCount - 1} sản phẩm khác` : ''}
            </p>
          </div>
          <div className="text-right">
            <p className="font-medium">{vnd(o.totalAmount)}</p>
            <p className="text-xs text-stone-500">
              {vi(o.orderStatus)} · {vi(o.paymentStatus)}
            </p>
          </div>
        </Link>
      ))}
    </div>
  );
}
