import { useEffect } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';

export default function Unsubscribe() {
  const tk = useSearchParams()[0].get('token') ?? '';
  const run = useMutation({ mutationFn: () => api('/api/auth/unsubscribe', { method: 'POST', body: { token: tk } }) });
  useEffect(() => {
    if (tk) run.mutate();
  }, []);
  return (
    <div className="mx-auto max-w-sm space-y-3 rounded-lg border bg-white p-6">
      <h1 className="text-xl font-bold">Hủy nhận email khuyến mãi</h1>
      {!tk && <p className="text-sm text-red-600">Liên kết không hợp lệ.</p>}
      {run.isPending && <p className="text-sm text-stone-500">Đang xử lý...</p>}
      {run.error && <p className="text-sm text-red-600">{run.error.message}</p>}
      {run.isSuccess && (
        <p className="text-sm text-green-700">
          Đã hủy. Bạn sẽ không nhận email khuyến mãi nữa (email về đơn hàng vẫn được gửi). Có thể bật lại ở Tài khoản → Bảo mật.
        </p>
      )}
      <Link to="/" className="block text-center text-sm text-amber-700">
        Về trang chủ
      </Link>
    </div>
  );
}
