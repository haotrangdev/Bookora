import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { vnd } from '../../format';
import { useAddToCart } from '../../hooks';
import QtyStepper from '../../components/QtyStepper';
import PreorderButton from '../../components/PreorderButton';
import { Badge, Err } from '../../components/ui';
import { useToast } from '../../components/Toast';
import type { Edition } from '../../types';
import { shelfText } from '../../shelf';

const fmtDate = (iso: string) => iso.split('-').reverse().join('/');

export function BuyBox({ ed, inCart }: { ed: Edition; inCart: number }) {
  const navigate = useNavigate();
  const add = useAddToCart();
  const toast = useToast();
  const [qty, setQty] = useState(1);

  const limit = ed.maxQty ?? 10;
  const room = Math.max(0, limit - inCart);
  const q = Math.min(qty, Math.max(room, 1));
  const full = ed.canBuy && room === 0;
  const discontinued = ed.businessStatus === 'DISCONTINUED';
  const today = new Date().toLocaleDateString('en-CA');

  const submit = (then?: () => void) =>
    add.mutate(
      { editionId: ed.editionId, quantity: q },
      {
        onSuccess: () => {
          toast(`Đã thêm ${q} cuốn vào giỏ hàng`, { action: { label: 'Xem giỏ', to: '/cart' } });
          setQty(1);
          then?.();
        },
      },
    );

  return (
    <>
      <p className="mt-2 text-sm">
        {discontinued ? (
          <Badge>Ngừng kinh doanh</Badge>
        ) : ed.canBuy ? (
          <Badge tone="green">Còn hàng</Badge>
        ) : (
          <>
            <Badge tone="red">Hết hàng</Badge>
            {ed.expectedAt && ed.expectedAt >= today && <span className="ml-2 text-stone-600">Dự kiến có hàng ngày {fmtDate(ed.expectedAt)}</span>}
          </>
        )}
      </p>
      {ed.shelf && (
        <p className="mt-1 text-sm text-emerald-700">
          📍 Tại cửa hàng: <b>{shelfText(ed.shelf)}</b>
        </p>
      )}

      {ed.canBuy && !full && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {room > 1 && (
            <QtyStepper
              value={q}
              max={room}
              onChange={(n) => {
                setQty(n);
                add.reset();
              }}
            />
          )}
          <span className="text-xs text-stone-500">{inCart ? `Trong giỏ đã có ${inCart} cuốn. Thêm được tối đa ${room}.` : `Tối đa ${limit} cuốn.`}</span>
        </div>
      )}

      <div className="mt-4 flex gap-3 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-30 max-md:border-t max-md:bg-white/95 max-md:p-3 max-md:shadow-[0_-4px_16px_rgba(0,0,0,0.08)] max-md:backdrop-blur">
        <span className="shrink-0 self-center text-lg font-bold text-amber-700 md:hidden">{vnd(ed.price)}</span>
        {full ? (
          <>
            <button disabled className="flex-1 rounded-lg bg-amber-600 px-5 py-3 font-semibold text-white disabled:opacity-40 md:flex-none">
              Đã đủ số lượng tối đa
            </button>
            <Link to="/cart" className="rounded-lg border px-4 py-3 font-medium">
              Xem giỏ
            </Link>
          </>
        ) : (
          <>
            <button
              disabled={!ed.canBuy || add.isPending}
              onClick={() => submit()}
              className="flex-1 whitespace-nowrap rounded-lg bg-amber-600 px-3 py-3 font-semibold text-white shadow-sm md:px-5 transition hover:bg-amber-700 disabled:opacity-40 md:flex-none"
            >
              {!ed.canBuy ? (discontinued ? 'Ngừng kinh doanh' : 'Hết hàng') : add.isPending ? 'Đang thêm...' : '🛒 Thêm vào giỏ'}
            </button>
            {ed.canBuy && (
              <button
                disabled={add.isPending}
                onClick={() => submit(() => navigate('/cart'))}
                className="whitespace-nowrap rounded-lg border-2 border-amber-600 px-4 py-3 font-semibold text-amber-700 transition hover:bg-amber-50 disabled:opacity-40"
              >
                Mua ngay
              </button>
            )}
          </>
        )}
      </div>
      {!ed.canBuy && !discontinued && <PreorderButton editionId={ed.editionId} />}
      <Err error={add.error} />
    </>
  );
}
