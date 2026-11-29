import { FormEvent, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api, token } from '../../api';
import { useLogout, useMe } from '../../hooks';
import { Card, Err, Field, btn, btnGhost, input } from '../../components/ui';
import { useDialogs } from '../../components/Dialogs';

export default function Profile() {
  const { ask } = useDialogs();
  const { data: me } = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const logout = useLogout();
  const [saved, setSaved] = useState(false);
  const [pwDone, setPwDone] = useState(false);
  const p = me?.profile;

  const save = useMutation({
    mutationFn: (body: Record<string, string>) => api('/api/auth/me', { method: 'PATCH', body }),
    onSuccess: () => {
      setSaved(true);
      qc.invalidateQueries({ queryKey: ['me'] });
    },
  });
  const changePw = useMutation({
    mutationFn: (body: { currentPassword: string; newPassword: string }) => api('/api/auth/change-password', { method: 'POST', body }),
    onSuccess: () => setPwDone(true),
  });
  const exportData = useMutation({
    mutationFn: () => api<unknown>('/api/auth/me/export', { method: 'POST' }),
    onSuccess: (data) => {
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
      Object.assign(document.createElement('a'), { href: url, download: 'bookora-du-lieu-ca-nhan.json' }).click();
      URL.revokeObjectURL(url);
    },
  });
  const remove = useMutation({
    mutationFn: (password: string) => api('/api/auth/me', { method: 'DELETE', body: { password } }),
    onSuccess: () => {
      token.set(null);
      qc.clear();
      navigate('/');
    },
  });

  const onSave = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSaved(false);
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    save.mutate(Object.fromEntries(Object.entries(f).filter(([, v]) => v)));
  };
  const onPw = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setPwDone(false);
    const f = new FormData(e.currentTarget);
    changePw.mutate({ currentPassword: String(f.get('currentPassword')), newPassword: String(f.get('newPassword')) });
    e.currentTarget.reset();
  };
  const onDelete = async () => {
    const v = await ask({
      title: 'Xóa tài khoản',
      message: 'Xóa tài khoản sẽ ẩn danh toàn bộ thông tin cá nhân và không thể khôi phục.',
      fields: [{ name: 'password', label: 'Nhập mật khẩu để xác nhận', type: 'password', required: true }],
      submit: 'Xóa tài khoản',
    });
    if (v) remove.mutate(v.password);
  };

  if (!me) return null;
  return (
    <div className="max-w-xl space-y-6">
      <h1 className="text-2xl font-bold">Hồ sơ của tôi</h1>
      <form key={p?.fullName} onSubmit={onSave} className="space-y-3">
        <Card className="space-y-3">
          <p className="text-stone-500">Email: {me.email}</p>
          <Field label="Họ tên">
            <input name="fullName" required defaultValue={p?.fullName} className={input} />
          </Field>
          <Field label="Số điện thoại">
            <input name="phone" defaultValue={p?.phone ?? ''} className={input} placeholder="09xxxxxxxx" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Ngày sinh">
              <input name="dateOfBirth" type="date" defaultValue={p?.dateOfBirth?.slice(0, 10) ?? ''} className={input} />
            </Field>
            <Field label="Giới tính">
              <select name="gender" defaultValue={p?.gender ?? ''} className={input}>
                <option value="">Không nêu</option>
                <option>Nam</option>
                <option>Nữ</option>
                <option>Khác</option>
              </select>
            </Field>
          </div>
          <button disabled={save.isPending} className={btn}>
            Lưu thay đổi
          </button>
          {saved && <span className="ml-3 text-sm text-green-700">Đã lưu.</span>}
          <Err error={save.error} />
        </Card>
      </form>

      <form onSubmit={onPw}>
        <Card className="space-y-3">
          <h2 className="font-bold">Đổi mật khẩu</h2>
          <input name="currentPassword" type="password" required placeholder="Mật khẩu hiện tại" className={input} />
          <input name="newPassword" type="password" required minLength={8} placeholder="Mật khẩu mới (từ 8 ký tự, có chữ và số)" className={input} />
          <button disabled={changePw.isPending} className={btn}>
            Đổi mật khẩu
          </button>
          {pwDone && <span className="ml-3 text-sm text-green-700">Đã đổi mật khẩu.</span>}
          <Err error={changePw.error} />
        </Card>
      </form>

      <Card className="space-y-3">
        <h2 className="font-bold">Dữ liệu cá nhân</h2>
        <p className="text-stone-500">
          Bạn có thể tải toàn bộ dữ liệu của mình, hoặc xóa tài khoản (không xóa được khi còn đơn đang xử lý, công nợ hoặc hoàn tiền chưa xong).
        </p>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => exportData.mutate()} disabled={exportData.isPending} className={btnGhost}>
            Tải dữ liệu của tôi
          </button>
          <button onClick={onDelete} disabled={remove.isPending} className={`${btnGhost} text-red-600`}>
            Xóa tài khoản
          </button>
          <button
            onClick={() => {
              logout();
              navigate('/');
            }}
            className={btnGhost}
          >
            Đăng xuất
          </button>
        </div>
        <Err error={exportData.error ?? remove.error} />
      </Card>
    </div>
  );
}
