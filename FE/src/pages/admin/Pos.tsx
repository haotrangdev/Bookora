import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { vnd } from '../../format';
import { useMe } from '../../hooks';
import { Err } from '../../components/ui';
import { CloseShift, OpenShift, useShift } from './pos/Shift';
import Sell from './pos/Sell';
import Sales from './pos/Sales';

const TABS = [
  ['sell', 'Bán hàng'],
  ['sales', 'Hóa đơn'],
] as const;

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  return <span className="tabular-nums text-stone-500">{now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</span>;
}

export default function AdminPos() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('sell');
  const [closing, setClosing] = useState(false);
  const { data: me } = useMe();
  const shift = useShift();
  const s = shift.data;
  return (
    <div className="flex h-screen flex-col bg-stone-100">
      <header className="flex items-center gap-4 border-b bg-white px-4 py-2 text-sm">
        <Link to="/admin" className="text-stone-500 hover:text-stone-800">
          ← Quản trị
        </Link>
        <b className="text-amber-700">Bookora POS</b>
        <nav className="flex gap-1">
          {TABS.map(([k, t]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`rounded-lg px-3 py-1.5 ${tab === k ? 'bg-amber-100 font-semibold text-amber-800' : 'text-stone-600 hover:bg-stone-100'}`}
            >
              {t}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3">
          {s && (
            <>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                {s.totals.sales} đơn · két {vnd(s.expectedCash)}
              </span>
              <button onClick={() => setClosing(true)} className="rounded-lg border px-3 py-1.5 hover:bg-stone-50">
                Chốt ca
              </button>
            </>
          )}
          <span className="text-stone-500">{me?.profile?.fullName}</span>
          <Clock />
        </div>
      </header>
      <Err error={shift.error as Error | null} />
      {tab === 'sell' ? <Sell /> : <Sales />}
      {s === null && <OpenShift />}
      {closing && s && <CloseShift shift={s} onClose={() => setClosing(false)} />}
    </div>
  );
}
