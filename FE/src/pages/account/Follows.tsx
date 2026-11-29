import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { useFollows } from '../../components/FollowButton';
import { Card, Empty, Err, Loading, btnGhost } from '../../components/ui';
import { d } from '../../format';

export default function Follows() {
  const qc = useQueryClient();
  const { data, error } = useFollows();
  const remove = useMutation({
    mutationFn: (f: { targetType: string; targetId: string }) => api(`/api/follows/${f.targetType}/${f.targetId}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['follows'] }),
  });
  return (
    <div className="max-w-xl space-y-4">
      <h1 className="text-2xl font-bold">Đang theo dõi</h1>
      <p className="text-sm text-stone-500">Bạn sẽ nhận email khi tác giả hoặc bộ sách bạn theo dõi có ấn bản mới. Theo dõi tối đa 100 mục.</p>
      <Err error={error ?? remove.error} />
      {!data && !error && <Loading />}
      {data?.length === 0 && <Empty>Bạn chưa theo dõi tác giả hay bộ sách nào. Mở trang tác giả hoặc sách để theo dõi.</Empty>}
      <div className="space-y-2">
        {data?.map((f) => (
          <Card key={`${f.targetType}:${f.targetId}`} className="flex items-center justify-between gap-3">
            <div>
              {f.targetType === 'AUTHOR' ? (
                <Link to={`/authors/${f.targetId}`} className="font-medium text-amber-700 hover:underline">
                  ✍️ {f.name}
                </Link>
              ) : (
                <span className="font-medium">📑 {f.name}</span>
              )}
              <p className="text-xs text-stone-400">
                {f.targetType === 'AUTHOR' ? 'Tác giả' : 'Bộ sách'} · từ {d(f.createdAt)}
              </p>
            </div>
            <button disabled={remove.isPending} onClick={() => remove.mutate(f)} className={btnGhost}>
              Bỏ theo dõi
            </button>
          </Card>
        ))}
      </div>
    </div>
  );
}
