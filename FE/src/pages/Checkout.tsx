import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate, useNavigate } from 'react-router-dom';
import { ApiError, api, token } from '../api';
import { vnd } from '../format';
import AddressPicker from '../components/AddressPicker';
import CheckoutSteps from '../components/CheckoutSteps';
import { useCart } from '../hooks';
import type { OrderSummary, Quote } from '../types';
import GuestCheckout from './guest/GuestCheckout';

const card = 'rounded-2xl border bg-white p-5 shadow-sm';
export const METHOD_LABEL = { COD: 'Thanh toán khi nhận hàng (COD)', SEPAY: 'Chuyển khoản QR (SePay)' } as const;

export function QuoteSummary({ q }: { q: Quote }) {
  const afterDiscount = q.subtotal - q.discountAmount - (q.comboAmount ?? 0);
  const missing = q.freeShippingThreshold && !q.pickup && !q.freeShipping && (q.ghnFee ?? 0) > 0 ? q.freeShippingThreshold - afterDiscount : 0;
  return (
    <div className="space-y-1 border-t pt-3">
      <Row label="Tạm tính" value={vnd(q.subtotal)} />
      {!!q.comboAmount && <Row label={`Combo: ${q.combos?.map((c) => c.name).join(', ')}`} value={`− ${vnd(q.comboAmount)}`} />}
      {q.discountAmount > 0 && <Row label="Mã giảm giá" value={`− ${vnd(q.discountAmount)}`} />}
      <Row label={q.pickup ? 'Nhận tại quầy' : 'Phí giao hàng'} value={q.freeShipping ? 'Miễn phí' : vnd(q.shippingFee)} />
      {missing > 0 && <p className="rounded bg-amber-50 p-2 text-xs text-amber-800">Mua thêm {vnd(missing)} sách giấy để được miễn phí giao hàng.</p>}
      <div className="flex justify-between pt-2 text-base font-bold">
        <span>Tổng</span>
        <span className="text-amber-700">{vnd(q.total)}</span>
      </div>
    </div>
  );
}

export const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between">
    <span className="text-stone-500">{label}</span>
    <span>{value}</span>
  </div>
);

export default function Checkout() {
  if (!token.get()) return <GuestCheckout />;
  return <MemberCheckout />;
}

function MemberCheckout() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const idempotencyKey = useRef(crypto.randomUUID());
  const { data: cart } = useCart();
  const [fulfillment, setFulfillment] = useState<'SHIP' | 'PICKUP'>('SHIP');
  const [addressId, setAddressId] = useState<string>();
  const [code, setCode] = useState('');
  const [applied, setApplied] = useState('');
  const [method, setMethod] = useState<'COD' | 'SEPAY'>('SEPAY');
  const [note, setNote] = useState('');
  const { data: addresses } = useQuery({ queryKey: ['addresses'], queryFn: () => api<{ items: { addressId: string }[] }>('/api/addresses') });

  const items = cart?.items ?? [];
  const shipping = fulfillment === 'SHIP';
  const chosen = addressId ?? addresses?.items[0]?.addressId;
  const ready = !!items.length && (!shipping || !!chosen);
  const body = {
    fulfillment,
    addressId: shipping ? chosen : undefined,
    discountCode: applied || undefined,
  };

  const quote = useQuery({
    queryKey: ['quote', fulfillment, chosen, applied, cart?.subtotal],
    enabled: ready,
    queryFn: () => api<Quote>('/api/checkout/quote', { method: 'POST', body }),
  });
  const q = quote.data;
  const methodOk = q?.paymentMethods.find((m) => m.method === method)?.available;
  const effective = q && !methodOk ? (q.paymentMethods.find((m) => m.available)?.method ?? method) : method;

  const place = useMutation({
    mutationFn: () =>
      api<OrderSummary>('/api/orders', {
        method: 'POST',
        headers: { 'idempotency-key': idempotencyKey.current },
        body: { ...body, paymentMethod: effective, expectedTotal: q!.total, note: note.trim() || undefined },
      }),
    onSuccess: (o) => {
      qc.invalidateQueries({ queryKey: ['cart'] });
      navigate(`/orders/${o.orderId}`);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'QUOTE_CHANGED') {
        idempotencyKey.current = crypto.randomUUID();
        quote.refetch();
      }
    },
  });

  if (cart && !items.length) return <Navigate to="/cart" />;

  return (
    <div className="mx-auto max-w-4xl">
      <CheckoutSteps current={1} />
      <div className="grid gap-6 md:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          <section className={card}>
            <h2 className="mb-3 font-bold">1. Hình thức nhận hàng</h2>
            <div className="grid gap-2 text-sm sm:grid-cols-2">
              {(['SHIP', 'PICKUP'] as const).map((f) => (
                <label
                  key={f}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border-2 p-3 transition ${fulfillment === f ? 'border-amber-600 bg-amber-50' : 'border-stone-200 hover:border-amber-300'}`}
                >
                  <input type="radio" checked={fulfillment === f} onChange={() => setFulfillment(f)} />
                  <span>
                    {f === 'SHIP' ? '🚚 Giao tận nơi' : '🏪 Nhận tại quầy'}
                    <span className="block text-xs text-stone-500">{f === 'SHIP' ? 'Giao qua GHN toàn quốc' : 'Không mất phí ship'}</span>
                  </span>
                </label>
              ))}
            </div>
          </section>
          {shipping && (
            <section className={card}>
              <h2 className="mb-3 font-bold">2. Địa chỉ giao hàng</h2>
              <AddressPicker value={chosen} onChange={setAddressId} />
            </section>
          )}
          <section className={card}>
            <h2 className="mb-3 font-bold">3. Phương thức thanh toán</h2>
            <div className="space-y-2">
              {q?.paymentMethods.map((m) => (
                <label
                  key={m.method}
                  className={`flex items-center gap-3 rounded-xl border-2 p-3 text-sm transition ${effective === m.method ? 'border-amber-600 bg-amber-50' : 'border-stone-200'} ${m.available ? 'cursor-pointer hover:border-amber-300' : 'cursor-not-allowed text-stone-400'}`}
                >
                  <input type="radio" disabled={!m.available} checked={effective === m.method} onChange={() => setMethod(m.method)} />
                  <span>
                    {m.method === 'COD' ? '💵 ' : '📲 '}
                    {METHOD_LABEL[m.method]}
                    {!m.available && m.reason && <span className="block text-xs">({m.reason})</span>}
                  </span>
                </label>
              ))}
            </div>
          </section>
          <section className={card}>
            <h2 className="mb-3 font-bold">Ghi chú</h2>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
              placeholder="Ghi chú cho cửa hàng (không bắt buộc)"
              className="w-full rounded border px-3 py-2 text-sm"
            />
          </section>
        </div>

        <aside className="h-fit rounded-2xl border bg-white p-5 text-sm shadow-sm md:sticky md:top-20">
          <h2 className="mb-3 font-bold">Đơn sách giấy</h2>
          {q?.items.map((i) => (
            <div key={i.editionId} className="flex justify-between py-1">
              <span className="line-clamp-1 pr-2">
                {i.title} × {i.quantity}
              </span>
              <span>{vnd(i.lineTotal)}</span>
            </div>
          ))}
          <div className="my-3 flex gap-2">
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Mã giảm giá" className="w-full rounded border px-2 py-1" />
            <button onClick={() => setApplied(code.trim())} className="rounded border px-3">
              Áp dụng
            </button>
          </div>
          {q && <QuoteSummary q={q} />}
          <p className="mt-2 text-xs text-stone-400">Mã giảm giá chỉ áp dụng cho đơn này.</p>
          {quote.error && <p className="mt-2 text-red-600">{quote.error.message}</p>}
          {place.error && <p className="mt-2 text-red-600">{place.error.message}</p>}
          <button
            disabled={!q || place.isPending}
            onClick={() => place.mutate()}
            className="mt-4 w-full rounded-lg bg-amber-600 py-3 text-base font-semibold text-white shadow-sm transition hover:bg-amber-700 disabled:opacity-40"
          >
            {place.isPending ? 'Đang đặt hàng...' : 'Đặt hàng'}
          </button>
        </aside>
      </div>
    </div>
  );
}
