import { FormEvent, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { GoogleLogin, GoogleOAuthProvider } from '@react-oauth/google';
import { ApiError, api, token } from '../api';
import { useConfig } from '../hooks';

const input = 'w-full rounded border px-3 py-2';

export default function Login() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [sp] = useSearchParams();
  const [mode, setMode] = useState<'login' | 'register'>(sp.get('ref') ? 'register' : 'login');
  const [done, setDone] = useState('');
  const [needOtp, setNeedOtp] = useState(false);
  const { data: config } = useConfig();
  const loggedIn = (r: { token?: string }) => {
    token.set(r.token ?? null);
    qc.invalidateQueries();
    const next = sp.get('next');
    navigate(next && /^\/(?![/\\])[^\\]*$/.test(next) ? next : '/');
  };
  const submit = useMutation({
    mutationFn: (body: Record<string, unknown>) => api<{ token?: string }>(`/api/auth/${mode}`, { method: 'POST', body }),
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'OTP_REQUIRED') setNeedOtp(true);
    },
    onSuccess: (r) => (mode === 'register' ? setDone('Đăng ký thành công. Hãy kiểm tra email để xác thực tài khoản.') : loggedIn(r)),
  });
  const google = useMutation({
    mutationFn: (idToken: string) =>
      api<{ token?: string }>('/api/auth/google', {
        method: 'POST',
        body: { idToken },
      }),
    onSuccess: loggedIn,
  });

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget));
    if (!f.otp) delete f.otp;
    submit.mutate(mode === 'register' ? { ...f, marketingEmail: f.marketingEmail === 'on', acceptTerms: true } : f);
  };

  return (
    <form onSubmit={onSubmit} className="mx-auto max-w-sm space-y-3 rounded-lg border bg-white p-6">
      <h1 className="text-xl font-bold">{mode === 'login' ? 'Đăng nhập' : 'Đăng ký'}</h1>
      {mode === 'register' && <input name="fullName" required placeholder="Họ tên" className={input} />}
      <input name="email" type="email" required placeholder="Email" defaultValue={mode === 'login' ? 'khach1@demo.vn' : ''} className={input} />
      <input name="password" type="password" required placeholder="Mật khẩu" defaultValue={mode === 'login' ? 'Demo12345' : ''} className={input} />
      {mode === 'register' && (
        <>
          <label className="flex items-start gap-2 text-sm text-stone-600">
            <input type="checkbox" name="marketingEmail" className="mt-1" /> Nhận email khuyến mãi, sách mới (có thể tắt bất cứ lúc nào)
          </label>
          <p className="text-xs text-stone-500">Bằng việc đăng ký, bạn đồng ý với điều khoản sử dụng và chính sách dữ liệu cá nhân.</p>
        </>
      )}
      {mode === 'login' && needOtp && (
        <input
          name="otp"
          required
          autoFocus
          inputMode="numeric"
          pattern="\d{6}"
          maxLength={6}
          placeholder="Mã xác thực 2 lớp (6 số)"
          autoComplete="one-time-code"
          className={input}
        />
      )}
      {(submit.error ?? google.error) && <p className="text-sm text-red-600">{(submit.error ?? google.error)!.message}</p>}
      {done && <p className="text-sm text-green-700">{done}</p>}
      <button disabled={submit.isPending} className="w-full rounded bg-amber-700 py-2 text-white">
        {mode === 'login' ? 'Đăng nhập' : 'Đăng ký'}
      </button>
      {mode === 'login' && (
        <Link to="/forgot-password" className="block text-center text-sm text-stone-500">
          Quên mật khẩu?
        </Link>
      )}
      {config?.googleClientId && (
        <div className="flex justify-center border-t pt-3">
          <GoogleOAuthProvider clientId={config.googleClientId}>
            <GoogleLogin onSuccess={(c) => c.credential && google.mutate(c.credential)} onError={() => google.reset()} />
          </GoogleOAuthProvider>
        </div>
      )}
      <button type="button" onClick={() => setMode(mode === 'login' ? 'register' : 'login')} className="w-full text-sm text-amber-700">
        {mode === 'login' ? 'Chưa có tài khoản? Đăng ký' : 'Đã có tài khoản? Đăng nhập'}
      </button>
    </form>
  );
}
