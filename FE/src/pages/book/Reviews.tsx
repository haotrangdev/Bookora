import { Empty } from '../../components/ui';
import { ReviewPage } from '../../types';
import { Stars } from './shared';
import { d } from '../../format';

export function Reviews({ reviews }: { reviews?: ReviewPage }) {
  if (!reviews?.items.length) return <Empty>Chưa có đánh giá.</Empty>;
  return (
    <div className="max-w-3xl space-y-3">
      {reviews.items.map((r) => (
        <div key={r.reviewId} className="flex gap-3 rounded-xl border bg-white p-4 text-sm shadow-sm">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-amber-100 font-semibold text-amber-800">
            {r.reviewer.charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2">
              <b>{r.reviewer}</b>
              <Stars value={r.rating} size="text-sm" />
              <span className="text-xs text-stone-400">{d(r.createdAt)}</span>
            </div>
            {r.comment && <p className="mt-1 text-stone-700">{r.comment}</p>}
          </div>
        </div>
      ))}
    </div>
  );
}
