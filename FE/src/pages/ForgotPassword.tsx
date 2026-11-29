import { FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';

export default function ForgotPassword() {
  const send = useMutation({
    mutationFn: (email: string) =>
      api<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: { email },
      }),
  });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    send.mutate(String(new FormData(e.currentTarget).get('email')));
  };
  return (
    <form onSubmit={submit} className="mx-auto max-w-sm space-y-3 rounded-lg border bg-white p-6">
      <h1 className="text-xl font-bold">Quên mật khẩu</h1>
      <input name="email" type="email" required placeholder="Email" className="w-full rounded border px-3 py-2" />
      {send.error && <p className="text-sm text-red-600">{send.error.message}</p>}
      {send.isSuccess && <p className="text-sm text-green-700">{send.data.message}</p>}
      <button disabled={send.isPending} className="w-full rounded bg-amber-700 py-2 text-white">
        Gửi liên kết
      </button>
      <Link to="/login" className="block text-center text-sm text-amber-700">
        Quay lại đăng nhập
      </Link>
    </form>
  );
}
