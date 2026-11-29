import { FormEvent, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';

export default function ReviewForm({ editionId, workId }: { editionId: string; workId: string }) {
  const qc = useQueryClient();
  const [rating, setRating] = useState(5);
  const send = useMutation({
    mutationFn: (comment: string) =>
      api('/api/reviews', {
        method: 'POST',
        body: { editionId, rating, ...(comment ? { comment } : {}) },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reviews', workId] }),
  });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    send.mutate(String(new FormData(e.currentTarget).get('comment') ?? '').trim());
  };
  if (send.isSuccess) return <p className="text-xs text-green-700">Đã gửi đánh giá.</p>;
  return (
    <form onSubmit={submit} className="mt-1 flex flex-wrap items-center gap-2 text-xs">
      <select value={rating} onChange={(e) => setRating(+e.target.value)} className="rounded border px-1 py-1">
        {[5, 4, 3, 2, 1].map((n) => (
          <option key={n} value={n}>
            {'★'.repeat(n)}
          </option>
        ))}
      </select>
      <input name="comment" placeholder="Nhận xét (tùy chọn)" className="min-w-0 flex-1 rounded border px-2 py-1" />
      <button disabled={send.isPending} className="rounded border px-2 py-1">
        Đánh giá
      </button>
      {send.error && <span className="w-full text-red-600">{send.error.message}</span>}
    </form>
  );
}
