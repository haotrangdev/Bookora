import { FormEvent, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useMe } from '../hooks';
import { SUPPORT_CATEGORY } from '../labels';
import { Card, Err, Field, btn, input } from './ui';

export default function SupportForm({ orderCode }: { orderCode?: string }) {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const [sent, setSent] = useState(false);
  const send = useMutation({
    mutationFn: (body: Record<string, string>) => api<{ linkedOrder: boolean }>('/api/support', { method: 'POST', body }),
    onSuccess: () => {
      setSent(true);
      qc.invalidateQueries({ queryKey: ['tickets'] });
    },
  });
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    send.mutate(Object.fromEntries(Object.entries(f).filter(([, v]) => v)));
  };
  if (sent)
    return (
      <Card className="space-y-2">
        <p className="font-bold text-green-700">Đã gửi yêu cầu.</p>
        <p className="text-stone-600">Chúng tôi sẽ phản hồi qua email. Bạn có thể xem lại trạng thái trong mục Hỗ trợ của tài khoản.</p>
        <button onClick={() => setSent(false)} className="text-amber-700">
          Gửi yêu cầu khác
        </button>
      </Card>
    );
  return (
    <form onSubmit={submit}>
      <Card className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Họ tên">
            <input name="name" required defaultValue={me?.profile?.fullName} className={input} />
          </Field>
          <Field label="Email nhận phản hồi">
            <input name="email" type="email" required defaultValue={me?.email} className={input} />
          </Field>
          <Field label="Số điện thoại (không bắt buộc)">
            <input name="phone" defaultValue={me?.profile?.phone ?? ''} className={input} />
          </Field>
          <Field label="Mã đơn (nếu có)" hint="Dạng DHxxxxxxxx; gắn đúng đơn của bạn để nhân viên xử lý nhanh hơn.">
            <input name="orderCode" defaultValue={orderCode} placeholder="DH12345678" className={input} />
          </Field>
        </div>
        <Field label="Vấn đề của bạn">
          <select name="category" className={input} defaultValue="ORDER">
            {Object.entries(SUPPORT_CATEGORY).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Nội dung (từ 10 ký tự)">
          <textarea name="message" required minLength={10} maxLength={2000} rows={5} className={input} />
        </Field>
        <button disabled={send.isPending} className={btn}>
          Gửi yêu cầu
        </button>
        <Err error={send.error} />
      </Card>
    </form>
  );
}
