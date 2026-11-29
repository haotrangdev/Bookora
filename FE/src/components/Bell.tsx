import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useToast } from './Toast';
import { dt } from '../format';

type Notice = { notificationId: string; title: string; body: string; readAt: string | null; createdAt: string; refType?: string; refId?: string };

export default function Bell() {
  const qc = useQueryClient();
  const { data: count } = useQuery({
    queryKey: ['unread'],
    queryFn: () => api<{ unread: number }>('/api/notifications/unread-count'),
    refetchInterval: 30_000,
  });
  const { data: list } = useQuery({ queryKey: ['notifications'], queryFn: () => api<{ items: Notice[] }>('/api/notifications') });
  const toast = useToast();
  const onError = (e: Error) => toast(e.message, { tone: 'err' });
  const done = () => qc.invalidateQueries({ predicate: (q) => ['unread', 'notifications'].includes(q.queryKey[0] as string) });
  const readAll = useMutation({ mutationFn: () => api('/api/notifications/read-all', { method: 'POST' }), onSuccess: done, onError });
  const read = useMutation({ mutationFn: (id: string) => api(`/api/notifications/${id}/read`, { method: 'POST' }), onSuccess: done, onError });
  return (
    <details className="relative">
      <summary className="relative grid h-9 w-9 cursor-pointer list-none place-items-center rounded-full hover:bg-amber-50">
        🔔
        {!!count?.unread && (
          <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-rose-600 px-1 text-xs font-semibold text-white">
            {count.unread}
          </span>
        )}
      </summary>
      <div className="absolute right-0 z-30 mt-2 max-h-96 w-80 overflow-y-auto rounded-xl border bg-white p-2 text-sm shadow-xl">
        <button onClick={() => readAll.mutate()} className="mb-1 w-full text-right text-xs text-amber-700">
          Đánh dấu đã đọc tất cả
        </button>
        {!list?.items.length && <p className="p-3 text-center text-stone-400">Chưa có thông báo</p>}
        {list?.items.map((n) => (
          <Link
            key={n.notificationId}
            to={n.refType === 'ORDER' && n.refId ? `/orders/${n.refId}` : '#'}
            onClick={() => !n.readAt && read.mutate(n.notificationId)}
            className={`block rounded px-3 py-2 hover:bg-amber-50 ${n.readAt ? 'text-stone-500' : 'font-medium'}`}
          >
            <p>{n.title}</p>
            <p className="text-xs font-normal text-stone-500">{n.body}</p>
            <p className="text-xs font-normal text-stone-400">{dt(n.createdAt)}</p>
          </Link>
        ))}
      </div>
    </details>
  );
}
