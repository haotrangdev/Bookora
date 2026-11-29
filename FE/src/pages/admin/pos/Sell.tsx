import { useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useHotkeys } from 'react-hotkeys-hook';
import { useDebounce } from 'use-debounce';
import { useLocalStorage } from 'usehooks-ts';
import { api } from '../../../api';
import { vnd } from '../../../format';
import { Err } from '../../../components/ui';
import { useToast } from '../../../components/Toast';
import { qs, useAct } from '../kit';
import Receipt from './Receipt';
import Customer from './Customer';
import HeldList from './Held';
import MoneyInput from './MoneyInput';
import { useBundles } from '../../../hooks';
import { METHODS, digits, off, quickCash, usePosCart, type Cust, type Held, type Item, type Sale } from './lib';

const ISBN = /^[\d-]{10,17}$/;
const keys = { enableOnFormTags: true, preventDefault: true };

export default function Sell() {
  const { data: bundles } = useBundles();
  const cart = usePosCart(bundles);
  const toast = useToast();
  const searchRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [dq] = useDebounce(q.trim(), 250);
  const [method, setMethod] = useState('CASH');
  const [paid, setPaid] = useState('');
  const [cust, setCust] = useState<Cust | null>(null);
  const [held, setHeld] = useLocalStorage<Held[]>('pos-held', []);
  const [showHeld, setShowHeld] = useState(false);
  const [done, setDone] = useState<{ sale: Sale; paid: number } | null>(null);

  const found = useQuery({
    queryKey: ['pos-search', dq],
    queryFn: () => api<Item[]>(`/api/staff/pos/search?${qs({ q: ISBN.test(dq) ? '' : dq })}`),
    placeholderData: keepPreviousData,
  });
  const sale = useAct(['pos-sales', 'pos-shift', 'pos-search'], (r) => {
    setDone({ sale: r as Sale, paid: digits(paid) });
    cart.clear();
    setCust(null);
    setPaid('');
    setMethod('CASH');
  });

  const tendered = digits(paid);
  const short = method === 'CASH' && paid !== '' && tendered < cart.total;
  const canPay = cart.lines.length > 0 && !cart.over && !short && !sale.isPending;
  const pay = () =>
    canPay &&
    sale.mutate({
      path: '/api/staff/pos/sales',
      body: { paymentMethod: method, customerId: cust?.customerId, lines: cart.lines.map((l) => ({ editionId: l.editionId, quantity: l.quantity })) },
    });

  useHotkeys('f2', () => searchRef.current?.select(), keys);
  useHotkeys('f9', pay, keys, [canPay, method, cart.lines]);
  const hold = () => {
    if (!cart.lines.length) return;
    setHeld((h) => [...h, { id: Date.now(), lines: cart.lines, cust, at: Date.now() }]);
    cart.clear();
    setCust(null);
    setPaid('');
  };
  const resume = (h: Held) => {
    hold();
    setHeld((l) => l.filter((x) => x.id !== h.id));
    cart.load(h.lines);
    setCust(h.cust);
    setShowHeld(false);
  };
  useHotkeys('f4', cart.clear, keys);
  useHotkeys('f6', hold, keys, [cart.lines, cust]);

  const submit = async () => {
    const v = q.trim();
    if (!v) return;
    try {
      if (ISBN.test(v)) {
        const b = await api<Item>(`/api/staff/pos/lookup?isbn=${encodeURIComponent(v)}`);
        if (b.businessStatus !== 'ON_SALE') throw new Error('Sách này không bán tại quầy');
        cart.add(b);
      } else if (found.data?.length === 1) cart.add(found.data[0]);
      else return;
      setQ('');
    } catch (e) {
      toast((e as Error).message, { tone: 'err' });
    }
  };

  return (
    <div className="flex min-h-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col p-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <input
            ref={searchRef}
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Quét mã vạch hoặc gõ tên sách / ISBN   (F2)"
            className="w-full rounded-xl border bg-white px-4 py-3 text-base shadow-sm"
          />
        </form>
        {!!bundles?.length && (
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
            {bundles.map((b) => (
              <button
                key={b.bundleId}
                disabled={!b.inStock}
                onClick={() => {
                  cart.addMany(
                    b.items.map((i) => ({
                      editionId: i.editionId,
                      isbn: '',
                      title: i.title,
                      price: i.price,
                      listPrice: i.listPrice,
                      qtyAvailable: i.qtyAvailable,
                      coverImageUrl: i.coverImageUrl,
                      quantity: i.quantity,
                    })),
                  );
                  searchRef.current?.focus();
                }}
                className="shrink-0 rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-40"
              >
                🎁 {b.name} · {vnd(b.bundlePrice)}
              </button>
            ))}
          </div>
        )}
        <Err error={found.error} />
        <div className="mt-4 grid flex-1 grid-cols-2 content-start gap-3 overflow-y-auto pb-2 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {found.data?.map((b) => {
            const out = !b.qtyAvailable;
            return (
              <button
                key={b.editionId}
                disabled={out}
                onClick={() => {
                  cart.add(b);
                  searchRef.current?.focus();
                }}
                className="flex gap-3 rounded-xl border bg-white p-2 text-left shadow-sm transition hover:border-amber-400 active:scale-[0.98] disabled:opacity-50"
              >
                <div className="relative h-24 w-16 shrink-0 overflow-hidden rounded-lg bg-stone-100">
                  {b.coverImageUrl && <img src={b.coverImageUrl} alt="" loading="lazy" className="h-full w-full object-cover" />}
                  {off(b) > 0 && (
                    <span className="absolute left-0 top-0 rounded-br-lg bg-rose-600 px-1.5 py-0.5 text-[11px] font-bold text-white">-{off(b)}%</span>
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-col">
                  <p className="line-clamp-2 text-sm font-medium leading-snug">{b.title}</p>
                  <p className="mt-auto font-bold text-amber-700">
                    {vnd(b.price)}
                    {off(b) > 0 && <span className="ml-1.5 text-xs font-normal text-stone-400 line-through">{vnd(b.listPrice!)}</span>}
                  </p>
                  <p className={`text-xs ${out ? 'text-rose-600' : b.qtyAvailable! <= 3 ? 'text-amber-600' : 'text-stone-400'}`}>
                    {out ? 'Hết hàng' : `Còn ${b.qtyAvailable}`}
                  </p>
                </div>
              </button>
            );
          })}
          {found.data?.length === 0 && <p className="col-span-full py-10 text-center text-sm text-stone-500">Không tìm thấy sách phù hợp.</p>}
        </div>
      </section>

      <aside className="flex w-[400px] shrink-0 flex-col border-l bg-white">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h2 className="font-semibold">Giỏ hàng {cart.count > 0 && <span className="text-stone-400">({cart.count})</span>}</h2>
          <div className="flex gap-3 text-xs text-stone-500">
            <button onClick={() => setShowHeld(true)} className="hover:text-amber-700">
              Đơn giữ{held.length > 0 && ` (${held.length})`}
            </button>
            <button onClick={hold} disabled={!cart.lines.length} className="hover:text-amber-700 disabled:opacity-30">
              Tạm giữ (F6)
            </button>
            <button onClick={cart.clear} disabled={!cart.lines.length} className="hover:text-rose-600 disabled:opacity-30">
              Xóa (F4)
            </button>
          </div>
        </div>
        <Customer value={cust} onChange={setCust} />
        <ul className="flex-1 divide-y overflow-y-auto">
          {cart.lines.length === 0 && <li className="px-4 py-12 text-center text-sm text-stone-400">Quét mã vạch hoặc chọn sách để bắt đầu.</li>}
          {cart.lines.map((l) => {
            const bad = l.quantity > (l.qtyAvailable ?? 0);
            return (
              <li key={l.editionId} className="px-4 py-3 text-sm">
                <div className="flex gap-2">
                  <p className="line-clamp-2 flex-1 font-medium">{l.title}</p>
                  <button onClick={() => cart.setQty(l.editionId, 0)} aria-label="Xóa dòng" className="text-stone-300 hover:text-rose-600">
                    ✕
                  </button>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <div className="flex items-center rounded-lg border">
                    <button onClick={() => cart.setQty(l.editionId, l.quantity - 1)} className="h-8 w-8 hover:bg-stone-50">
                      −
                    </button>
                    <input
                      value={l.quantity}
                      onChange={(e) => cart.setQty(l.editionId, digits(e.target.value))}
                      inputMode="numeric"
                      className="h-8 w-10 border-x text-center tabular-nums"
                    />
                    <button onClick={() => cart.setQty(l.editionId, l.quantity + 1)} className="h-8 w-8 hover:bg-stone-50">
                      +
                    </button>
                  </div>
                  <span className="text-xs text-stone-400">
                    × {vnd(l.price)}
                    {off(l) > 0 && <span className="ml-1 text-rose-600">(-{off(l)}%)</span>}
                  </span>
                  <b className="ml-auto tabular-nums">{vnd(l.price * l.quantity)}</b>
                </div>
                {bad && (
                  <p className="mt-1 text-xs text-rose-600">
                    Chỉ còn {l.qtyAvailable ?? 0} cuốn khả dụng{l.incoming?.onOrder ? ` · đang về ${l.incoming.onOrder}` : ''}
                  </p>
                )}
              </li>
            );
          })}
        </ul>

        <div className="space-y-3 border-t bg-stone-50 p-4">
          <div className="grid grid-cols-3 gap-2">
            {METHODS.map(([v, t, icon]) => (
              <button
                key={v}
                onClick={() => setMethod(v)}
                className={`rounded-lg border py-2 text-xs ${method === v ? 'border-amber-600 bg-amber-50 font-semibold text-amber-800' : 'bg-white hover:bg-stone-50'}`}
              >
                <span className="block text-lg">{icon}</span>
                {t}
              </button>
            ))}
          </div>
          {method === 'CASH' && cart.total > 0 && (
            <div className="space-y-2">
              <MoneyInput value={paid} onChange={setPaid} placeholder="Khách đưa" />
              <div className="flex gap-1.5">
                {quickCash(cart.total).map((v) => (
                  <button key={v} onClick={() => setPaid(String(v))} className="flex-1 rounded-lg border bg-white py-1 text-xs tabular-nums hover:bg-stone-50">
                    {v === cart.total ? 'Đủ' : `${v / 1000}k`}
                  </button>
                ))}
              </div>
              {paid !== '' && (
                <p className={`text-right text-sm font-medium ${short ? 'text-rose-600' : 'text-emerald-600'}`}>
                  {short ? `Còn thiếu ${vnd(cart.total - tendered)}` : `Tiền thừa ${vnd(tendered - cart.total)}`}
                </p>
              )}
            </div>
          )}
          {cart.combo.amount > 0 && (
            <p className="flex justify-between text-sm text-emerald-700">
              <span>🎁 {cart.combo.applied.map((c) => `${c.name}${c.sets > 1 ? ` ×${c.sets}` : ''}`).join(', ')}</span>
              <span className="tabular-nums">-{vnd(cart.combo.amount)}</span>
            </p>
          )}
          {cart.saved > 0 && (
            <p className="flex justify-between text-sm text-rose-600">
              <span>Đã giảm nhờ khuyến mãi</span>
              <span className="tabular-nums">-{vnd(cart.saved)}</span>
            </p>
          )}
          <div className="flex items-baseline justify-between">
            <span className="text-stone-500">Tổng cộng</span>
            <b className="text-2xl tabular-nums text-amber-700">{vnd(cart.total)}</b>
          </div>
          <Err error={sale.error} />
          <button onClick={pay} disabled={!canPay} className="w-full rounded-xl bg-amber-700 py-3 text-base font-bold text-white shadow disabled:opacity-40">
            {sale.isPending ? 'Đang xử lý...' : 'Thanh toán (F9)'}
          </button>
        </div>
      </aside>
      {showHeld && <HeldList items={held} onResume={resume} onDrop={(id) => setHeld((l) => l.filter((x) => x.id !== id))} onClose={() => setShowHeld(false)} />}
      {done && (
        <Receipt
          sale={done.sale}
          paid={done.paid}
          onClose={() => {
            setDone(null);
            searchRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}
