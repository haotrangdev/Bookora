import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { vnd } from '../format';
import Countdown from './Countdown';

type Gift = {
  giftRuleId: string;
  name: string;
  giftTitle: string;
  giftQty: number;
  triggerEditionId: string | null;
  triggerQty: number;
  minSubtotal: number;
  remainingGifts: number | null;
  endAt: string | null;
};

export default function GiftStrip() {
  const { data } = useQuery({ queryKey: ['gifts-running'], queryFn: () => api<Gift[]>('/api/gifts/running'), staleTime: 60_000 });
  if (!data?.length) return null;
  const cond = (g: Gift) =>
    [g.triggerEditionId && `mua ${g.triggerQty} cuốn áp dụng`, g.minSubtotal > 0 && `đơn từ ${vnd(g.minSubtotal)}`].filter(Boolean).join(' và ');
  return (
    <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {data.map((g) => (
        <div key={g.giftRuleId} className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <p className="font-bold text-emerald-800">🎁 {g.name}</p>
          <p className="text-sm text-emerald-700">
            Tặng {g.giftQty} × {g.giftTitle} khi {cond(g)}
          </p>
          <p className="mt-1 text-xs text-stone-600">
            {g.remainingGifts != null && <>Còn {g.remainingGifts} suất. </>}
            {g.endAt && (
              <>
                Kết thúc sau <Countdown to={g.endAt} className="font-semibold text-emerald-700" />
              </>
            )}
          </p>
        </div>
      ))}
    </div>
  );
}
