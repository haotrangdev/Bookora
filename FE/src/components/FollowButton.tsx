import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, token } from '../api';
import { useToast } from './Toast';

type FollowType = 'AUTHOR' | 'SERIES';
type Follow = { targetType: FollowType; targetId: string; name: string; createdAt: string };

export const useFollows = () => useQuery({ queryKey: ['follows'], queryFn: () => api<Follow[]>('/api/follows'), enabled: !!token.get() });

export default function FollowButton({ type, targetId, className = '' }: { type: FollowType; targetId: string; className?: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data } = useFollows();
  const on = !!data?.some((f) => f.targetType === type && f.targetId === targetId);
  const toggle = useMutation({
    mutationFn: () => api(`/api/follows/${type}/${targetId}`, { method: on ? 'DELETE' : 'PUT' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['follows'] });
      toast(on ? 'Đã bỏ theo dõi' : 'Đã theo dõi. Bạn sẽ nhận email khi có ấn bản mới.');
    },
    onError: (e) => toast((e as Error).message, { tone: 'err' }),
  });
  if (!token.get())
    return (
      <Link to={`/login?next=${encodeURIComponent(location.pathname)}`} className={`rounded-full border px-3 py-1 text-sm hover:bg-stone-50 ${className}`}>
        + Theo dõi
      </Link>
    );
  return (
    <button
      disabled={toggle.isPending}
      onClick={() => toggle.mutate()}
      className={`rounded-full border px-3 py-1 text-sm disabled:opacity-40 ${on ? 'border-amber-600 bg-amber-50 text-amber-800' : 'hover:bg-stone-50'} ${className}`}
    >
      {on ? '✓ Đang theo dõi' : '+ Theo dõi'}
    </button>
  );
}
