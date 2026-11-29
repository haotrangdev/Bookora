import { FormEvent, useState } from 'react';
import QRCode from 'qrcode';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ApiError, api, token } from '../../api';
import { useLogout, useMe } from '../../hooks';
import { Card, Err, Loading, btn, btnGhost, input } from '../../components/ui';
import { useDialogs } from '../../components/Dialogs';
import { d, dt } from '../../format';

type Setup = { secret: string; otpauthUrl: string };
type Stage = 'idle' | 'setup' | 'enabled';

function Qr({ value }: { value: string }) {
  const { data } = useQuery({ queryKey: ['qr', value], queryFn: () => QRCode.toDataURL(value, { margin: 1, width: 192 }), staleTime: Infinity });
  return data ? <img src={data} alt="Mã QR thiết lập 2FA" width={192} height={192} className="rounded border" /> : null;
}

function TwoFactor({ enabled }: { enabled?: boolean }) {
  const qc = useQueryClient();
  const me_unknown = enabled === undefined;
  const [stage, setStage] = useState<Stage>(enabled ? 'enabled' : 'idle');
  const [setup, setSetup] = useState<Setup>();
  const [msg, setMsg] = useState('');
  const start = useMutation({
    mutationFn: () => api<Setup>('/api/auth/2fa/setup', { method: 'POST' }),
    onSuccess: (r) => {
      setSetup(r);
      setStage('setup');
      setMsg('');
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'TOTP_ALREADY_ENABLED') setStage('enabled');
    },
  });
  const enable = useMutation({
    mutationFn: (code: string) => api('/api/auth/2fa/enable', { method: 'POST', body: { code } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['me'] });
      setStage('enabled');
      setSetup(undefined);
      setMsg('Đã bật xác thực 2 lớp. Lần đăng nhập sau bạn cần nhập mã từ ứng dụng.');
    },
  });
  const disable = useMutation({
    mutationFn: (code: string) => api('/api/auth/2fa/disable', { method: 'POST', body: { code } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['me'] });
      setStage('idle');
      setMsg('Đã tắt xác thực 2 lớp.');
    },
  });
  const submit = (m: typeof enable) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    m.mutate(String(new FormData(e.currentTarget).get('code')).trim());
    e.currentTarget.reset();
  };
  const code = (
    <input
      name="code"
      required
      inputMode="numeric"
      pattern="\d{6}"
      maxLength={6}
      placeholder="Mã 6 số"
      className={`${input} w-40 font-mono tracking-widest`}
      autoComplete="one-time-code"
    />
  );
  return (
    <>
      <Card className="space-y-3">
        <h2 className="font-bold">Xác thực 2 lớp (2FA)</h2>
        <p className="text-stone-500">Dùng ứng dụng như Google Authenticator, Authy hoặc 1Password để sinh mã 6 số mỗi lần đăng nhập.</p>
        {msg && <p className="text-green-700">{msg}</p>}

        {stage === 'idle' && (
          <>
            <button disabled={start.isPending} onClick={() => start.mutate()} className={btn}>
              Thiết lập 2FA
            </button>
            {me_unknown && <p className="text-xs text-stone-400">Nếu 2FA đã được bật, hệ thống sẽ chuyển sang màn tắt 2FA.</p>}
          </>
        )}

        {stage === 'setup' && setup && (
          <form onSubmit={submit(enable)} className="space-y-3">
            <p>
              <b>Bước 1.</b> Thêm khóa vào ứng dụng xác thực (quét mã QR, hoặc nhập khóa thủ công, hoặc bấm liên kết bên dưới trên điện thoại):
            </p>
            <Qr value={setup.otpauthUrl} />
            <code className="block break-all rounded bg-stone-100 p-3 font-mono text-base tracking-wider">{setup.secret}</code>
            <a href={setup.otpauthUrl} className="text-amber-700 underline">
              Mở trong ứng dụng xác thực
            </a>
            <p>
              <b>Bước 2.</b> Nhập mã 6 số hiện trong ứng dụng để xác nhận:
            </p>
            <div className="flex gap-2">
              {code}
              <button disabled={enable.isPending} className={btn}>
                Bật 2FA
              </button>
            </div>
            <Err error={enable.error} />
          </form>
        )}

        {stage === 'enabled' && (
          <form onSubmit={submit(disable)} className="space-y-2">
            <p className="font-medium text-green-700">✓ Xác thực 2 lớp đang bật.</p>
            <p>Để tắt, nhập mã hiện tại từ ứng dụng:</p>
            <div className="flex gap-2">
              {code}
              <button disabled={disable.isPending} className={`${btnGhost} text-red-600`}>
                Tắt 2FA
              </button>
            </div>
            <Err error={disable.error} />
          </form>
        )}
        {stage !== 'enabled' && (
          <Err error={start.error && !(start.error instanceof ApiError && start.error.code === 'TOTP_ALREADY_ENABLED') ? start.error : null} />
        )}
        <p className="text-xs text-stone-400">Mất điện thoại? Nhờ quản trị viên đặt lại 2FA ở màn “Nhân viên”.</p>
      </Card>
    </>
  );
}

type Session = { sessionId: string; ipAddress: string | null; device: string | null; createdAt: string; lastActiveAt: string | null; current: boolean };

function Sessions() {
  const { confirm } = useDialogs();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const logout = useLogout();
  const { data, error } = useQuery({ queryKey: ['sessions'], queryFn: () => api<Session[]>('/api/auth/sessions') });
  const gone = () => {
    logout();
    navigate('/login');
  };
  const revoke = useMutation({
    mutationFn: (s: Session) => api<{ current: boolean }>(`/api/auth/sessions/${s.sessionId}`, { method: 'DELETE' }),
    onSuccess: (r) => (r.current ? gone() : qc.invalidateQueries({ queryKey: ['sessions'] })),
  });
  const revokeOthers = useMutation({
    mutationFn: () => api('/api/auth/logout-all', { method: 'POST', body: { keepCurrent: true } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['sessions'] }),
  });
  const revokeAll = useMutation({ mutationFn: () => api('/api/auth/logout-all', { method: 'POST', body: {} }), onSuccess: gone });
  return (
    <Card className="space-y-3">
      <h2 className="font-bold">Thiết bị đang đăng nhập</h2>
      <Err error={error ?? revoke.error ?? revokeOthers.error ?? revokeAll.error} />
      {!data && !error && <Loading />}
      <ul className="divide-y">
        {data?.map((s) => (
          <li key={s.sessionId} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="font-medium">
                {s.device ?? 'Thiết bị không xác định'}{' '}
                {s.current && <span className="ml-1 rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-800">Thiết bị này</span>}
              </p>
              <p className="text-xs text-stone-500">
                IP {s.ipAddress ?? '—'} · hoạt động {dt(s.lastActiveAt ?? s.createdAt)}
              </p>
            </div>
            {!s.current && (
              <button disabled={revoke.isPending} onClick={() => revoke.mutate(s)} className={btnGhost}>
                Đăng xuất
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button disabled={revokeOthers.isPending || (data?.length ?? 0) < 2} onClick={() => revokeOthers.mutate()} className={btnGhost}>
          Đăng xuất các thiết bị khác
        </button>
        <button
          disabled={revokeAll.isPending}
          onClick={async () => (await confirm('Đăng xuất khỏi mọi thiết bị, kể cả thiết bị này?')) && revokeAll.mutate()}
          className={`${btnGhost} text-red-600`}
        >
          Đăng xuất mọi nơi
        </button>
      </div>
    </Card>
  );
}

type Consents = {
  terms: { version: string | null; acceptedAt: string | null; currentVersion: string };
  marketingEmail: { granted: boolean };
  marketingSms: { granted: boolean };
};

function MarketingConsents() {
  const qc = useQueryClient();
  const { data, error } = useQuery({ queryKey: ['consents'], queryFn: () => api<Consents>('/api/auth/me/consents') });
  const save = useMutation({
    mutationFn: (body: { marketingEmail?: boolean; marketingSms?: boolean }) => api<Consents>('/api/auth/me/consents', { method: 'PUT', body }),
    onSuccess: (r) => qc.setQueryData(['consents'], r),
  });
  const row = (key: 'marketingEmail' | 'marketingSms', label: string) => (
    <label className="flex items-center gap-3">
      <input type="checkbox" checked={!!data?.[key].granted} disabled={!data || save.isPending} onChange={(e) => save.mutate({ [key]: e.target.checked })} />
      {label}
    </label>
  );
  return (
    <Card className="space-y-3">
      <h2 className="font-bold">Nhận tin khuyến mãi</h2>
      <Err error={error ?? save.error} />
      {!data && !error && <Loading />}
      {data && (
        <>
          {row('marketingEmail', 'Nhận email khuyến mãi, sách mới')}
          {row('marketingSms', 'Nhận tin nhắn SMS khuyến mãi')}
          <p className="text-xs text-stone-400">
            Điều khoản đã đồng ý: phiên bản {data.terms.version ?? '—'}
            {data.terms.acceptedAt ? ` (${d(data.terms.acceptedAt)})` : ''}. Email giao dịch (đơn hàng, đổi trả) vẫn được gửi.
          </p>
        </>
      )}
    </Card>
  );
}

export default function Security() {
  const { data: me } = useMe();
  if (!me || !token.get()) return null;
  return (
    <div className="max-w-xl space-y-4">
      <h1 className="text-2xl font-bold">Bảo mật & quyền riêng tư</h1>
      {me.role !== 'CUSTOMER' && <TwoFactor enabled={me.totpEnabled} />}
      <Sessions />
      {me.role === 'CUSTOMER' && <MarketingConsents />}
    </div>
  );
}
