import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ApiError, api } from '../../api';
import { vnd } from '../../format';
import AddressForm from '../../components/AddressForm';
import Turnstile from '../../components/Turnstile';
import { Err, Field, input } from '../../components/ui';
import { useCart, useConfig } from '../../hooks';
import type { DraftAddress, Quote } from '../../types';
import { METHOD_LABEL, QuoteSummary } from '../Checkout';

type Created = { orderId: string; guestToken: string };
const PHONE = /^(\+?84|0)[1-9]\d{8}$/;

export default function GuestCheckout() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const idempotencyKey = useRef(crypto.randomUUID());
  const { data: config } = useConfig();
  const { data: cart } = useCart();
  const needOtp = config?.guest?.phoneOtpRequired ?? true;
  const siteKey = config?.guest?.turnstileSiteKey;

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [fulfillment, setFulfillment] = useState<'SHIP' | 'PICKUP'>('SHIP');
  const [address, setAddress] = useState<DraftAddress>();
  const [code, setCode] = useState('');
  const [applied, setApplied] = useState('');
  const [method, setMethod] = useState<'COD' | 'SEPAY'>('SEPAY');
  const [note, setNote] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [verified, setVerified] = useState<{ phone: string; token: string }>();
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const takeCaptcha = () => {
    const t = captcha;
    setCaptcha(null);
    setCaptchaKey((k) => k + 1);
    return t ?? undefined;
  };

  const items = cart?.items ?? [];
  const phoneOk = PHONE.test(phone.replace(/[\s.-]/g, ''));
  const shipping = fulfillment === 'SHIP';
  const phoneVerified = !needOtp || (verified?.phone === phone && !!verified.token);
  const ready = !!items.length && name.trim().length > 0 && phoneOk && (!shipping || !!address);

  const payload = {
    kind: 'PHYSICAL' as const,
    phone: phone.replace(/[\s.-]/g, ''),
    name: name.trim(),
    email: email.trim() || undefined,
    fulfillment,
    address:
      shipping && address
        ? {
            receiverName: address.receiverName,
            phone: address.phone,
            detail: address.detail,
            ghnProvinceId: address.ghnProvinceId,
            ghnDistrictId: address.ghnDistrictId,
            ghnWardCode: address.ghnWardCode,
          }
        : undefined,
    discountCode: applied || undefined,
  };

  const quote = useQuery({
    queryKey: ['guest-quote', payload, cart?.subtotal],
    enabled: ready,
    queryFn: () => api<Quote>('/api/guest/checkout/quote', { method: 'POST', body: payload }),
  });
  const q = quote.data;
  const methodOk = q?.paymentMethods.find((m) => m.method === method)?.available;
  const effective = q && !methodOk ? (q.paymentMethods.find((m) => m.available)?.method ?? method) : method;

  const sendOtp = useMutation({
    mutationFn: () => api('/api/guest/phone/otp', { method: 'POST', body: { phone: payload.phone, turnstileToken: takeCaptcha() } }),
    onSuccess: () => setOtpSent(true),
  });
  const verify = useMutation({
    mutationFn: () => api<{ phoneToken: string }>('/api/guest/phone/verify', { method: 'POST', body: { phone: payload.phone, otp: otp.trim() } }),
    onSuccess: (r) => setVerified({ phone, token: r.phoneToken }),
  });
  const place = useMutation({
    mutationFn: () =>
      api<Created>('/api/guest/orders', {
        method: 'POST',
        headers: { 'idempotency-key': idempotencyKey.current },
        body: {
          ...payload,
          paymentMethod: effective,
          expectedTotal: q!.total,
          note: note.trim() || undefined,
          phoneToken: verified?.token,
          turnstileToken: takeCaptcha(),
        },
      }),
    onSuccess: (o) => {
      qc.invalidateQueries({ queryKey: ['cart'] });
      navigate(`/guest/orders/${o.orderId}?token=${encodeURIComponent(o.guestToken)}`);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.code === 'QUOTE_CHANGED') {
        idempotencyKey.current = crypto.randomUUID();
        quote.refetch();
      }
    },
  });

  if (cart && !items.length) return <Navigate to="/cart" />;

  return (
    <div className="mx-auto grid max-w-4xl gap-6 md:grid-cols-[1fr_320px]">
      <div className="space-y-6">
        <p className="rounded bg-stone-100 p-3 text-sm text-stone-600">
          Bạn đang mua không cần tài khoản. Muốn tích điểm, dùng điểm và xem lịch sử đơn?{' '}
          <Link to="/login?next=/checkout" className="text-amber-700 underline">
            Đăng nhập
          </Link>
          .
        </p>

        <section className="space-y-2">
          <h2 className="font-bold">Thông tin người đặt</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Họ tên" className={input} />
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Số điện thoại" inputMode="tel" className={input} />
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              type="email"
              placeholder="Email nhận xác nhận đơn (không bắt buộc)"
              className={`${input} sm:col-span-2`}
            />
          </div>
          {phone && !phoneOk && <p className="text-xs text-red-600">Số điện thoại chưa đúng định dạng (10 số, bắt đầu bằng 0).</p>}
        </section>

        <section>
          <h2 className="mb-2 font-bold">Hình thức nhận hàng</h2>
          <div className="flex gap-4 text-sm">
            {(['SHIP', 'PICKUP'] as const).map((f) => (
              <label key={f} className="flex items-center gap-2">
                <input type="radio" checked={fulfillment === f} onChange={() => setFulfillment(f)} />
                {f === 'SHIP' ? 'Giao tận nơi' : 'Nhận tại quầy (không phí ship)'}
              </label>
            ))}
          </div>
        </section>

        {shipping && (
          <section>
            <h2 className="mb-2 font-bold">Địa chỉ giao hàng</h2>
            {address ? (
              <div className="rounded border bg-white p-3 text-sm">
                <b>{address.receiverName}</b> · {address.phone}
                <br />
                {address.label}
                <button onClick={() => setAddress(undefined)} className="mt-1 block text-amber-700">
                  Sửa địa chỉ
                </button>
              </div>
            ) : (
              <AddressForm onDraft={setAddress} defaults={{ receiverName: name, phone }} />
            )}
          </section>
        )}

        {needOtp && (
          <section className="space-y-2">
            <h2 className="font-bold">Xác nhận số điện thoại</h2>
            {phoneVerified ? (
              <p className="text-sm text-green-700">Đã xác nhận số {phone}.</p>
            ) : (
              <>
                <p className="text-xs text-stone-500">
                  Chúng tôi gửi mã OTP 6 số qua SMS để chống đặt hàng giả. Số đã xác nhận mới được thanh toán khi nhận hàng (COD).
                </p>
                <Turnstile siteKey={siteKey} onToken={setCaptcha} resetKey={captchaKey} />
                <div className="flex flex-wrap gap-2">
                  <button
                    disabled={!phoneOk || sendOtp.isPending || (!!siteKey && !captcha)}
                    onClick={() => sendOtp.mutate()}
                    className="rounded border px-3 py-2 text-sm disabled:opacity-40"
                  >
                    {otpSent ? 'Gửi lại mã' : 'Gửi mã OTP'}
                  </button>
                  {otpSent && (
                    <>
                      <input
                        value={otp}
                        onChange={(e) => setOtp(e.target.value)}
                        inputMode="numeric"
                        maxLength={6}
                        placeholder="Mã 6 số"
                        className="w-32 rounded border px-3 py-2 text-sm"
                      />
                      <button
                        disabled={otp.trim().length !== 6 || verify.isPending}
                        onClick={() => verify.mutate()}
                        className="rounded bg-amber-700 px-4 py-2 text-sm text-white disabled:opacity-40"
                      >
                        Xác nhận
                      </button>
                    </>
                  )}
                </div>
                <Err error={sendOtp.error ?? verify.error} />
              </>
            )}
          </section>
        )}

        <section>
          <h2 className="mb-2 font-bold">Phương thức thanh toán</h2>
          {!q && <p className="text-sm text-stone-400">Nhập đủ thông tin để xem phương thức thanh toán.</p>}
          {q?.paymentMethods.map((m) => (
            <label key={m.method} className={`mb-1 flex items-center gap-2 text-sm ${m.available ? '' : 'text-stone-400'}`}>
              <input type="radio" disabled={!m.available} checked={effective === m.method} onChange={() => setMethod(m.method)} />
              {METHOD_LABEL[m.method]}
              {!m.available && m.reason && <span className="text-xs">({m.reason})</span>}
            </label>
          ))}
        </section>

        <Field label="Ghi chú">
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Không bắt buộc" className={input} />
        </Field>
      </div>

      <aside className="h-fit rounded-lg border bg-white p-4 text-sm">
        <h2 className="mb-3 font-bold">Đơn sách giấy</h2>
        {(q?.items ?? items.map((i) => ({ editionId: i.editionId, title: i.title, quantity: i.quantity, lineTotal: i.lineTotal }))).map((i) => (
          <div key={i.editionId} className="flex justify-between py-1">
            <span className="line-clamp-1 pr-2">
              {i.title} × {i.quantity}
            </span>
            <span>{vnd(i.lineTotal)}</span>
          </div>
        ))}
        <div className="my-3 flex gap-2">
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Mã giảm giá" className="w-full rounded border px-2 py-1" />
          <button onClick={() => setApplied(code.trim())} className="rounded border px-3">
            Áp dụng
          </button>
        </div>
        {q && <QuoteSummary q={q} />}
        {quote.error && <p className="mt-2 text-red-600">{quote.error.message}</p>}
        {!siteKey ? null : phoneVerified && <Turnstile siteKey={siteKey} onToken={setCaptcha} resetKey={captchaKey} />}
        <Err error={place.error} />
        <button
          disabled={!q || place.isPending || !phoneVerified || (!!siteKey && !captcha)}
          onClick={() => place.mutate()}
          className="mt-4 w-full rounded bg-amber-700 py-2 text-white disabled:opacity-40"
        >
          Đặt hàng
        </button>
        {!phoneVerified && <p className="mt-2 text-xs text-stone-500">Cần xác nhận số điện thoại trước khi đặt hàng.</p>}
      </aside>
    </div>
  );
}
