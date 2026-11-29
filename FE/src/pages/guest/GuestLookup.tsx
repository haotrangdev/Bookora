import { FormEvent, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import Turnstile from '../../components/Turnstile';
import { api } from '../../api';
import { Card, Err, Field, btn, input } from '../../components/ui';
import { useConfig } from '../../hooks';

export default function GuestLookup() {
  const navigate = useNavigate();
  const { data: config } = useConfig();
  const siteKey = config?.guest?.turnstileSiteKey;
  const [orderCode, setOrderCode] = useState('');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [sent, setSent] = useState(false);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);

  const send = useMutation({
    mutationFn: () =>
      api('/api/guest/orders/lookup/otp', { method: 'POST', body: { orderCode: orderCode.trim(), phone: phone.trim(), turnstileToken: captcha ?? undefined } }),
    onSuccess: () => setSent(true),
    onSettled: () => (setCaptcha(null), setCaptchaKey((k) => k + 1)),
  });
  const verify = useMutation({
    mutationFn: () =>
      api<{ orderId: string; token: string }>('/api/guest/orders/lookup/verify', {
        method: 'POST',
        body: { orderCode: orderCode.trim(), phone: phone.trim(), otp: otp.trim() },
      }),
    onSuccess: (r) => navigate(`/guest/orders/${r.orderId}?token=${encodeURIComponent(r.token)}`),
  });
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (sent) verify.mutate();
    else send.mutate();
  };

  return (
    <form onSubmit={onSubmit} className="mx-auto max-w-sm">
      <Card className="space-y-3">
        <h1 className="text-xl font-bold">Tra cứu đơn hàng</h1>
        <p className="text-xs text-stone-500">
          Dành cho đơn đặt không cần tài khoản. Nhập mã đơn và số điện thoại đã dùng khi đặt, chúng tôi gửi mã OTP để xác nhận.
        </p>
        <Field label="Mã đơn">
          <input value={orderCode} onChange={(e) => setOrderCode(e.target.value.toUpperCase())} placeholder="DH12345678" required className={input} />
        </Field>
        <Field label="Số điện thoại">
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" required className={input} />
        </Field>
        {!sent && <Turnstile siteKey={siteKey} onToken={setCaptcha} resetKey={captchaKey} />}
        {sent && (
          <Field label="Mã OTP (6 số)">
            <input value={otp} onChange={(e) => setOtp(e.target.value)} inputMode="numeric" maxLength={6} required className={input} />
          </Field>
        )}
        <button disabled={send.isPending || verify.isPending || (!sent && !!siteKey && !captcha)} className={`${btn} w-full`}>
          {sent ? 'Xem đơn hàng' : 'Gửi mã OTP'}
        </button>
        {sent && (
          <button type="button" onClick={() => (setSent(false), setOtp(''))} className="w-full text-sm text-stone-500">
            Gửi lại mã
          </button>
        )}
        <Err error={send.error ?? verify.error} />
      </Card>
    </form>
  );
}
