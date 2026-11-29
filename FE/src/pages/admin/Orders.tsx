import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api';
import { dt, num, vnd } from '../../format';
import type { Paged } from '../../types';
import { useDialogs } from '../../components/Dialogs';
import { vi } from '../../labels';

const STATUS: Record<string, string> = {
  PENDING_PAYMENT: 'Chờ thanh toán',
  CONFIRMED: 'Đã xác nhận',
  PACKING: 'Đang đóng gói',
  COMPLETED: 'Hoàn tất',
  CANCELLED: 'Đã hủy',
  EXPIRED: 'Hết hạn',
  RETURNED: 'Hoàn trả',
  RETURNED_TO_WAREHOUSE: 'Hoàn về kho',
};
const CANCELLABLE = ['PENDING_PAYMENT', 'CONFIRMED', 'PACKING'];
const PACKABLE = ['CONFIRMED', 'PACKING', 'COMPLETED'];
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

type Slip = {
  orderCode: string;
  createdAt: string;
  note: string | null;
  receiver: { name: string; phone: string; address: string };
  items: { isbn: string; title: string; quantity: number }[];
  codAmount: number;
  ghnOrderCode: string | null;
};

function printSlip(s: Slip) {
  const w = window.open('', '_blank', 'width=720,height=900');
  if (!w) return;
  w.document.write(`<!doctype html><meta charset="utf-8"><title>Phiếu ${esc(s.orderCode)}</title>
<style>body{font:14px sans-serif;padding:24px}table{width:100%;border-collapse:collapse;margin:12px 0}td,th{border:1px solid #999;padding:6px;text-align:left}h1{font-size:20px}</style>
<h1>Phiếu đóng gói ${esc(s.orderCode)}</h1><p>${dt(s.createdAt)}${s.ghnOrderCode ? ` · Vận đơn: <b>${esc(s.ghnOrderCode)}</b>` : ''}</p>
<p><b>${esc(s.receiver.name)}</b> · ${esc(s.receiver.phone)}<br>${esc(s.receiver.address)}</p>
<table><tr><th>ISBN</th><th>Tên sách</th><th>SL</th></tr>${s.items.map((i) => `<tr><td>${esc(i.isbn)}</td><td>${esc(i.title)}</td><td>${i.quantity}</td></tr>`).join('')}</table>
${s.note ? `<p>Ghi chú: ${esc(s.note)}</p>` : ''}<p><b>Thu hộ (COD): ${num(s.codAmount)} ₫</b></p>`);
  w.document.close();
  w.print();
}

type Row = {
  orderId: string;
  orderCode: string;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  fulfillment: string;
  totalAmount: number;
  createdAt: string;
  customerName: string;
  receiverName: string | null;
  receiverPhone: string | null;
  ghnOrderCode: string | null;
};
type Detail = Row & {
  subtotal: number;
  discountAmount: number;
  shippingFee: number;
  note: string | null;
  customerEmail: string;
  shippingAddressSnapshot?: Record<string, string> | null;
  items: { orderItemId: string; title: string; format: string; isbn: string; quantity: number; unitPrice: number; lineTotal: number }[];
  shipments: { direction: string; status: string; ghnOrderCode: string | null }[];
};

function OrderDetail({ orderId, onChanged }: { orderId: string; onChanged: () => void }) {
  const { ask } = useDialogs();
  const qc = useQueryClient();
  const { data: o } = useQuery({ queryKey: ['admin-order', orderId], queryFn: () => api<Detail>(`/api/staff/orders/${orderId}`) });
  const cancel = useMutation({
    mutationFn: (reason: string) => api(`/api/staff/orders/${orderId}/cancel`, { method: 'POST', body: { reason } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-order', orderId] });
      onChanged();
    },
  });
  const [editing, setEditing] = useState(false);
  const slip = useMutation({ mutationFn: () => api<Slip>(`/api/staff/orders/${orderId}/packing-slip`), onSuccess: printSlip });
  const patch = useMutation({
    mutationFn: (body: object) => api(`/api/staff/orders/${orderId}/address`, { method: 'PATCH', body }),
    onSuccess: () => {
      setEditing(false);
      qc.invalidateQueries({ queryKey: ['admin-order', orderId] });
    },
  });
  if (!o) return <p className="text-stone-500">Đang tải...</p>;
  const a = o.shippingAddressSnapshot;
  const shippable = o.fulfillment === 'SHIP' && !!a;
  const saveAddress = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    patch.mutate({ receiverName: f.get('receiverName'), phone: f.get('phone'), detail: f.get('detail'), reason: f.get('reason') });
  };
  const doCancel = async () => {
    const v = await ask({ title: 'Hủy đơn', fields: [{ name: 'reason', label: 'Lý do hủy đơn', required: true, minLength: 3 }], submit: 'Hủy đơn' });
    if (v) cancel.mutate(v.reason);
  };
  return (
    <div className="space-y-3 rounded-lg border bg-white p-4 text-sm">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">Đơn {o.orderCode}</h2>
        {CANCELLABLE.includes(o.orderStatus) && (
          <button onClick={doCancel} disabled={cancel.isPending} className="rounded border px-2 py-1 text-xs text-red-600">
            Hủy đơn
          </button>
        )}
      </div>
      {cancel.error && <p className="text-xs text-red-600">{cancel.error.message}</p>}
      <p>
        {STATUS[o.orderStatus] ?? o.orderStatus} · {vi(o.paymentStatus)} · {vi(o.paymentMethod)} ·{' '}
        {o.fulfillment === 'PICKUP' ? 'Nhận tại quầy' : 'Giao tận nơi'}
      </p>
      <p className="text-stone-500">
        Khách: {o.customerName} ({o.customerEmail}) · {dt(o.createdAt)}
      </p>
      {a && (
        <p>
          <b>{a.receiverName}</b> · {a.phone}
          <br />
          {[a.detail, a.ward, a.district, a.province].filter(Boolean).join(', ')}
        </p>
      )}
      {shippable && (
        <div className="flex gap-2">
          {PACKABLE.includes(o.orderStatus) && (
            <button onClick={() => slip.mutate()} disabled={slip.isPending} className="rounded border px-2 py-1 text-xs">
              In phiếu đóng gói
            </button>
          )}
          {CANCELLABLE.includes(o.orderStatus) && (
            <button onClick={() => setEditing(!editing)} className="rounded border px-2 py-1 text-xs">
              {editing ? 'Đóng' : 'Sửa địa chỉ'}
            </button>
          )}
        </div>
      )}
      {(slip.error ?? patch.error) && <p className="text-xs text-red-600">{(slip.error ?? patch.error)!.message}</p>}
      {editing && a && (
        <form onSubmit={saveAddress} className="grid gap-2 rounded border p-3">
          <input name="receiverName" defaultValue={a.receiverName} required placeholder="Người nhận" className="rounded border px-2 py-1" />
          <input name="phone" defaultValue={a.phone} required placeholder="SĐT" className="rounded border px-2 py-1" />
          <input name="detail" defaultValue={a.detail} required placeholder="Địa chỉ chi tiết" className="rounded border px-2 py-1" />
          <input name="reason" required minLength={3} placeholder="Lý do sửa" className="rounded border px-2 py-1" />
          <p className="text-xs text-stone-500">Không đổi được tỉnh/quận/phường vì phí giao hàng đã tính.</p>
          <button disabled={patch.isPending} className="rounded bg-amber-700 px-2 py-1 text-white">
            Lưu địa chỉ
          </button>
        </form>
      )}
      {o.note && <p className="italic">Ghi chú: {o.note}</p>}
      <div className="border-t pt-2">
        {o.items.map((i) => (
          <div key={i.orderItemId} className="flex justify-between py-0.5">
            <span>
              {i.title} <span className="text-xs text-stone-400">{i.format}</span> × {i.quantity}
            </span>
            <span>{vnd(i.lineTotal)}</span>
          </div>
        ))}
        <div className="mt-2 space-y-0.5 border-t pt-2 text-stone-600">
          <p className="flex justify-between">
            Tạm tính <span>{vnd(o.subtotal)}</span>
          </p>
          {o.discountAmount > 0 && (
            <p className="flex justify-between">
              Giảm giá <span>− {vnd(o.discountAmount)}</span>
            </p>
          )}
          <p className="flex justify-between">
            Phí giao hàng <span>{vnd(o.shippingFee)}</span>
          </p>
          <p className="flex justify-between text-base font-bold text-stone-900">
            Tổng <span>{vnd(o.totalAmount)}</span>
          </p>
        </div>
      </div>
      {o.shipments.length > 0 && (
        <p className="text-xs text-stone-500">Vận đơn: {o.shipments.map((s) => `${s.ghnOrderCode ?? '(chưa có mã)'} – ${s.status}`).join(' · ')}</p>
      )}
    </div>
  );
}

export default function AdminOrders() {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<string>();
  const list = useQuery({
    queryKey: ['admin-orders', q, status, page],
    queryFn: () => api<Paged<Row>>(`/api/staff/orders?page=${page}${q ? `&q=${encodeURIComponent(q)}` : ''}${status ? `&status=${status}` : ''}`),
  });
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_420px]">
      <div>
        <div className="mb-3 flex gap-2">
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="Mã đơn, tên, SĐT, mã vận đơn..."
            className="w-full rounded border px-3 py-2 text-sm"
          />
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="rounded border px-2 text-sm"
          >
            <option value="">Mọi trạng thái</option>
            {Object.entries(STATUS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        {list.error && <p className="text-sm text-red-600">{list.error.message}</p>}
        {list.data?.items.length === 0 && <p className="text-stone-500">Không có đơn hàng.</p>}
        <div className="space-y-1">
          {list.data?.items.map((o) => (
            <button
              key={o.orderId}
              onClick={() => setSel(o.orderId)}
              className={`flex w-full items-center justify-between rounded border bg-white p-3 text-left text-sm hover:bg-amber-50 ${sel === o.orderId ? 'border-amber-600' : ''}`}
            >
              <span>
                <b>{o.orderCode}</b> · {o.receiverName ?? o.customerName}
                <span className="block text-xs text-stone-500">
                  {dt(o.createdAt)} · {vi(o.paymentMethod)} · {vi(o.paymentStatus)}
                </span>
              </span>
              <span className="text-right">
                {vnd(o.totalAmount)}
                <span className="block text-xs text-stone-500">{STATUS[o.orderStatus] ?? o.orderStatus}</span>
              </span>
            </button>
          ))}
        </div>
        {list.data && list.data.totalPages > 1 && (
          <div className="mt-4 flex items-center gap-3 text-sm">
            <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded border px-2 py-1 disabled:opacity-40">
              Trước
            </button>
            {page}/{list.data.totalPages}
            <button disabled={page >= list.data.totalPages} onClick={() => setPage(page + 1)} className="rounded border px-2 py-1 disabled:opacity-40">
              Sau
            </button>
          </div>
        )}
      </div>
      <div>
        {sel ? (
          <OrderDetail key={sel} orderId={sel} onChanged={() => qc.invalidateQueries({ queryKey: ['admin-orders'] })} />
        ) : (
          <p className="text-stone-500">Chọn một đơn để xem chi tiết.</p>
        )}
      </div>
    </div>
  );
}
