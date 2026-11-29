import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { api, token } from '../api';
import { vnd } from '../format';
import { useCart } from '../hooks';
import QtyStepper from '../components/QtyStepper';
import CheckoutSteps from '../components/CheckoutSteps';
import { useToast } from '../components/Toast';

export default function CartPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { data: cart, isLoading } = useCart();
  const change = useMutation({
    mutationFn: ({ editionId, quantity }: { editionId: string; quantity: number }) =>
      quantity > 0
        ? api(`/api/cart/items/${editionId}`, {
            method: 'PATCH',
            body: { quantity },
          })
        : api(`/api/cart/items/${editionId}`, { method: 'DELETE' }),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ['cart'] });
      if (v.quantity === 0) toast('Đã xóa sản phẩm khỏi giỏ hàng');
    },
    onError: (e) => toast(e.message, { tone: 'err' }),
  });

  if (isLoading) return <div className="mx-auto h-64 max-w-3xl animate-pulse rounded-2xl bg-stone-200" />;
  if (!cart?.items.length)
    return (
      <div className="mx-auto max-w-md rounded-2xl border bg-white py-16 text-center shadow-sm">
        <p className="text-6xl">🛒</p>
        <h1 className="mt-3 text-xl font-bold">Giỏ hàng đang trống</h1>
        <p className="mt-1 text-sm text-stone-500">Hãy chọn vài cuốn sách bạn thích nhé.</p>
        <Link to="/books" className="mt-5 inline-block rounded-full bg-amber-600 px-6 py-2.5 font-semibold text-white hover:bg-amber-700">
          Khám phá sách
        </Link>
      </div>
    );

  const g = { title: 'Sách giấy', note: 'Giao tận nơi hoặc nhận tại quầy · mua không cần tài khoản', items: cart.items };

  return (
    <div className="mx-auto max-w-4xl">
      <CheckoutSteps current={0} />
      <div className="mb-4 flex items-end justify-between">
        <h1 className="text-2xl font-extrabold">
          Giỏ hàng <span className="text-base font-normal text-stone-500">({cart.itemCount} sản phẩm)</span>
        </h1>
        <Link to="/books" className="text-sm text-amber-700 hover:underline">
          ← Tiếp tục mua sách
        </Link>
      </div>
      {g.items.length > 0 && (
        <section className="mb-6 overflow-hidden rounded-2xl border bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-1 border-b bg-stone-50 px-4 py-3">
            <h2 className="font-bold">📚 {g.title}</h2>
            <span className="text-xs text-stone-500">{g.note}</span>
          </div>
          <div className="divide-y">
            {g.items.map((i) => (
              <div key={i.editionId} className="flex gap-4 p-4">
                <img src={i.coverImageUrl} alt="" className="h-24 w-16 shrink-0 rounded-lg border object-cover shadow-sm" />
                <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center">
                  <div className="min-w-0 flex-1">
                    <Link to={`/books/${i.workId}`} className="line-clamp-2 font-semibold hover:text-amber-700">
                      {i.title}
                    </Link>
                    <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs text-white bg-stone-600`}>{i.format}</span>
                    <p className="mt-1 text-sm text-stone-500">{vnd(i.unitPrice)}</p>
                    {!i.purchasable && <p className="text-xs text-red-600">{i.issues.find((x) => x.code !== 'PRICE_CHANGED')?.message ?? 'Không thể mua'}</p>}
                    {i.issues.some((x) => x.code === 'PRICE_CHANGED') && <p className="text-xs text-amber-700">Giá đã thay đổi, đang tính theo giá mới.</p>}
                    {i.purchasable && i.quantity >= i.maxQty && <p className="text-xs text-stone-500">Đã đạt số lượng tối đa ({i.maxQty} cuốn).</p>}
                  </div>
                  <div className="flex items-center justify-between gap-2 sm:justify-end sm:gap-4">
                    <span className="shrink-0">
                      <QtyStepper
                        value={i.quantity}
                        max={Math.max(i.maxQty, 1)}
                        disabled={!i.maxQty}
                        onChange={(n) => n !== i.quantity && change.mutate({ editionId: i.editionId, quantity: n })}
                      />
                    </span>
                    <span className="w-24 sm:w-28 text-right font-bold text-amber-700">{vnd(i.lineTotal)}</span>
                    <button
                      onClick={() => change.mutate({ editionId: i.editionId, quantity: 0 })}
                      aria-label="Xóa khỏi giỏ"
                      className="grid h-8 w-8 place-items-center rounded-full text-stone-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      🗑
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-amber-50/50 px-4 py-4">
            <div>
              {!!cart.comboAmount && (
                <p className="mb-1 text-sm font-medium text-emerald-700">
                  🎁 {cart.combos?.map((c) => `${c.name}${c.sets > 1 ? ` ×${c.sets}` : ''}`).join(', ')}: tiết kiệm {vnd(cart.comboAmount)}
                </p>
              )}
              <p>
                Tạm tính:{' '}
                <b className="text-xl text-amber-700">
                  {vnd(g.items.filter((i) => i.purchasable).reduce((s, i) => s + i.lineTotal, 0) - (cart.comboAmount ?? 0))}
                </b>
              </p>
            </div>
            <button
              onClick={() => navigate('/checkout')}
              disabled={!g.items.some((i) => i.purchasable)}
              className="rounded-lg bg-amber-600 px-8 py-3 font-semibold text-white shadow-sm transition hover:bg-amber-700 disabled:opacity-40"
            >
              Tiến hành thanh toán →
            </button>
          </div>
        </section>
      )}
      {!token.get() && (
        <p className="text-sm text-stone-500">
          Bạn có thể mua sách giấy không cần tài khoản (xác nhận số điện thoại bằng mã OTP).{' '}
          <Link to="/login?next=/cart" className="text-amber-700">
            Đăng nhập
          </Link>{' '}
          để theo dõi đơn hàng dễ hơn.
        </p>
      )}
    </div>
  );
}
