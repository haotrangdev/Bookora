import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ApiError, api } from '../../../api';
import { dt, vnd } from '../../../format';
import { Err } from '../../../components/ui';
import { useToast } from '../../../components/Toast';
import { useAct } from '../kit';
import Modal from './Modal';
import MoneyInput from './MoneyInput';
import { digits, type Shift } from './lib';

export const useShift = () =>
  useQuery({
    queryKey: ['pos-shift'],
    refetchInterval: 60_000,
    queryFn: () => api<Shift>('/api/staff/pos/shifts/current').catch((e) => (e instanceof ApiError && e.code === 'SHIFT_NOT_OPEN' ? null : Promise.reject(e))),
  });

export function OpenShift() {
  const [cash, setCash] = useState('');
  const act = useAct(['pos-shift']);
  return (
    <Modal title="Mở ca bán hàng">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          act.mutate({ path: '/api/staff/pos/shifts/open', body: { openingCash: digits(cash) } });
        }}
      >
        <p className="text-sm text-stone-500">Nhập số tiền mặt có trong két trước khi bắt đầu bán.</p>
        <MoneyInput autoFocus value={cash} onChange={setCash} placeholder="0" />
        <div className="flex gap-2">
          {[0, 500_000, 1_000_000, 2_000_000].map((v) => (
            <button type="button" key={v} onClick={() => setCash(String(v))} className="flex-1 rounded-lg border py-1.5 text-sm hover:bg-stone-50">
              {v ? `${v / 1000}k` : '0'}
            </button>
          ))}
        </div>
        <Err error={act.error} />
        <button disabled={cash === '' || act.isPending} className="w-full rounded-lg bg-amber-700 py-2.5 font-semibold text-white disabled:opacity-40">
          Mở ca
        </button>
      </form>
    </Modal>
  );
}

export function CloseShift({ shift, onClose }: { shift: Shift; onClose: () => void }) {
  const [cash, setCash] = useState('');
  const toast = useToast();
  const act = useAct(['pos-shift', 'pos-sales'], (r) => {
    toast(`Đã chốt ca · chênh lệch ${vnd((r as { difference: number }).difference ?? 0)}`);
    onClose();
  });
  const diff = digits(cash) - shift.expectedCash;
  const rows: [string, number][] = [
    ['Tiền đầu ca', shift.openingCash],
    ['Tiền mặt', shift.totals.cash],
    ['Chuyển khoản', shift.totals.transfer],
    ['Thẻ', shift.totals.card],
  ];
  return (
    <Modal title="Chốt ca" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          act.mutate({ path: '/api/staff/pos/shifts/close', body: { countedCash: digits(cash) } });
        }}
      >
        <p className="text-sm text-stone-500">
          Ca mở lúc {dt(shift.openedAt)} · {shift.totals.sales} hóa đơn
        </p>
        <dl className="space-y-1 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between">
              <dt className="text-stone-500">{k}</dt>
              <dd className="tabular-nums">{vnd(v)}</dd>
            </div>
          ))}
          <div className="flex justify-between border-t pt-2 font-semibold">
            <dt>Két dự kiến</dt>
            <dd className="tabular-nums">{vnd(shift.expectedCash)}</dd>
          </div>
        </dl>
        <MoneyInput autoFocus value={cash} onChange={setCash} placeholder="Tiền két đếm được" />
        {cash !== '' && (
          <p className={`text-sm font-medium ${diff === 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
            {diff === 0 ? 'Khớp với dự kiến' : diff < 0 ? `Thiếu ${vnd(-diff)}` : `Thừa ${vnd(diff)}`}
          </p>
        )}
        <Err error={act.error} />
        <button disabled={cash === '' || act.isPending} className="w-full rounded-lg bg-stone-900 py-2.5 font-semibold text-white disabled:opacity-40">
          Chốt ca
        </button>
      </form>
    </Modal>
  );
}
