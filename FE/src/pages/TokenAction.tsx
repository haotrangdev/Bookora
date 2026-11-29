import { FormEvent, useEffect } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { api } from '../api';

const input = 'w-full rounded border px-3 py-2';
const TITLE: Record<string, string> = {
  'verify-email': 'Xác thực email',
  'reset-password': 'Đặt lại mật khẩu',
  'set-password': 'Đặt mật khẩu',
  'claim-account': 'Kích hoạt tài khoản',
};

export default function TokenAction() {
  const action = useLocation().pathname.slice(1);
  const tk = useSearchParams()[0].get('token') ?? '';
  const needsPassword = action !== 'verify-email';
  const run = useMutation({
    mutationFn: (body: object) =>
      api<{ message: string }>(`/api/auth/${action}`, {
        method: 'POST',
        body: { token: tk, ...(action === 'claim-account' && { acceptTerms: true }), ...body },
      }),
  });
  useEffect(() => {
    if (!needsPassword && tk) run.mutate({});
  }, []);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    run.mutate({ password: new FormData(e.currentTarget).get('password') });
  };
  return (
    <div className="mx-auto max-w-sm space-y-3 rounded-lg border bg-white p-6">
      <h1 className="text-xl font-bold">{TITLE[action]}</h1>
      {!tk && <p className="text-sm text-red-600">Liên kết không hợp lệ.</p>}
      {needsPassword && tk && !run.isSuccess && (
        <form onSubmit={submit} className="space-y-3">
          <input name="password" type="password" required minLength={8} placeholder="Mật khẩu mới" className={input} />
          <button disabled={run.isPending} className="w-full rounded bg-amber-700 py-2 text-white">
            Xác nhận
          </button>
        </form>
      )}
      {run.isPending && <p className="text-sm text-stone-500">Đang xử lý...</p>}
      {run.error && <p className="text-sm text-red-600">{run.error.message}</p>}
      {run.isSuccess && <p className="text-sm text-green-700">{run.data.message}</p>}
      <Link to="/login" className="block text-center text-sm text-amber-700">
        Về trang đăng nhập
      </Link>
    </div>
  );
}
