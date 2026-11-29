import { useState } from 'react';
import { vi } from '../../labels';
import { Badge, Card, Err, Field, btn, input } from '../../components/ui';
import { dt } from '../../format';
import { Head, List, Mini, Table, useAct, useGet, usePaged } from './kit';
import { useDialogs } from '../../components/Dialogs';

type Staff = {
  staffId: string;
  fullName: string;
  email: string;
  phone: string | null;
  position: string;
  jobRole: string;
  role: string;
  status: string;
  lastLoginAt: string | null;
};
type Catalog = { permissions: Record<string, string>; adminOnly: Record<string, string>; jobRoles: { code: string; name: string; permissions: string[] }[] };
type Perms = { jobRole: string; role: string; effective: string[] };

function Editor({ staff, onClose }: { staff: Staff; onClose: () => void }) {
  const cat = useGet<Catalog>(['staff-cat'], '/api/admin/staff/permissions');
  const cur = useGet<Perms>(['staff-perm', staff.staffId], `/api/admin/staff/${staff.staffId}/permissions`);
  if (!cat.data || !cur.data) return <Card>Đang tải...</Card>;
  return <EditorForm staff={staff} onClose={onClose} cat={cat.data} cur={cur.data} />;
}

function EditorForm({ staff, onClose, cat, cur }: { staff: Staff; onClose: () => void; cat: Catalog; cur: Perms }) {
  const [jobRole, setJobRole] = useState(cur.jobRole);
  const [on, setOn] = useState<Set<string>>(new Set(cur.effective));
  const act = useAct(['staff-perm', 'staff'], onClose);
  const { permissions, jobRoles } = cat;
  const preset = (code: string) => new Set(jobRoles.find((r) => r.code === code)?.permissions);
  const pick = (code: string) => {
    setJobRole(code);
    setOn(preset(code));
  };
  const flip = (p: string) =>
    setOn((s) => {
      const n = new Set(s);
      if (!n.delete(p)) n.add(p);
      return n;
    });
  const save = () => {
    const base = preset(jobRole),
      keys = Object.keys(permissions);
    act.mutate({
      path: `/api/admin/staff/${staff.staffId}/permissions`,
      method: 'PUT',
      body: { jobRole, grant: keys.filter((p) => on.has(p) && !base.has(p)), deny: keys.filter((p) => !on.has(p) && base.has(p)) },
    });
  };
  const admin = cur.role === 'ADMIN';
  return (
    <Card className="mb-4 space-y-3">
      <div className="flex items-center justify-between">
        <b>Phân quyền · {staff.fullName}</b>
        <Mini onClick={onClose}>Đóng</Mini>
      </div>
      {admin ? (
        <p className="text-stone-500">Quản trị viên luôn có toàn bộ quyền.</p>
      ) : (
        <>
          <Field label="Bộ quyền">
            <select value={jobRole} onChange={(e) => pick(e.target.value)} className={input}>
              {jobRoles.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid gap-1 sm:grid-cols-2">
            {Object.entries(permissions).map(([p, text]) => (
              <label key={p} className="flex items-start gap-2 text-xs">
                <input type="checkbox" checked={on.has(p)} onChange={() => flip(p)} className="mt-0.5" />
                <span>
                  <b>{p}</b> · {text}
                </span>
              </label>
            ))}
          </div>
          <button className={btn} onClick={save} disabled={act.isPending}>
            Lưu phân quyền
          </button>
        </>
      )}
      <Err error={act.error} />
    </Card>
  );
}

function Create({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ fullName: '', email: '', phone: '', position: '', role: 'STAFF', jobRole: 'GENERAL' });
  const jr = useGet<Catalog>(['staff-cat'], '/api/admin/staff/permissions').data?.jobRoles ?? [];
  const act = useAct('staff', onDone);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Card className="mb-4 grid gap-3 sm:grid-cols-2">
      <Field label="Họ tên">
        <input className={input} value={f.fullName} onChange={set('fullName')} />
      </Field>
      <Field label="Email">
        <input className={input} value={f.email} onChange={set('email')} />
      </Field>
      <Field label="Điện thoại">
        <input className={input} value={f.phone} onChange={set('phone')} />
      </Field>
      <Field label="Chức danh">
        <input className={input} value={f.position} onChange={set('position')} />
      </Field>
      <Field label="Vai trò">
        <select className={input} value={f.role} onChange={set('role')}>
          <option value="STAFF">Nhân viên</option>
          <option value="ADMIN">Quản trị viên</option>
        </select>
      </Field>
      <Field label="Bộ quyền">
        <select className={input} value={f.jobRole} onChange={set('jobRole')}>
          {jr.map((r) => (
            <option key={r.code} value={r.code}>
              {r.name}
            </option>
          ))}
        </select>
      </Field>
      <div>
        <button className={btn} onClick={() => act.mutate({ path: '/api/admin/staff', body: { ...f, phone: f.phone || null } })}>
          Tạo nhân viên
        </button>
        <p className="mt-1 text-xs text-stone-500">Hệ thống gửi email để nhân viên tự đặt mật khẩu.</p>
        <Err error={act.error} />
      </div>
    </Card>
  );
}

export default function AdminStaff() {
  const { confirm } = useDialogs();
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState<Staff>();
  const r = usePaged<Staff>('staff', '/api/admin/staff', { q });
  const act = useAct('staff');
  const sendLink = (id: string) => act.mutate({ path: `/api/admin/staff/${id}/resend-password-link` });
  const reset2fa = async (id: string) => (await confirm('Đặt lại 2FA cho nhân viên này?')) && act.mutate({ path: `/api/admin/staff/${id}/reset-2fa` });
  return (
    <>
      <Head title="Nhân viên & phân quyền">
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            r.setPage(1);
          }}
          placeholder="Tìm tên / email"
          className="rounded border px-3 py-1 text-sm"
        />
        <Mini onClick={() => setAdding(!adding)}>+ Thêm nhân viên</Mini>
      </Head>
      <Err error={act.error} />
      {adding && <Create onDone={() => setAdding(false)} />}
      {edit && <Editor staff={edit} onClose={() => setEdit(undefined)} />}
      <List r={r}>
        {(items) => (
          <Table head={['Nhân viên', 'Chức danh', 'Vai trò', 'Bộ quyền', 'Đăng nhập gần nhất', 'Trạng thái', '']}>
            {items.map((s) => (
              <tr key={s.staffId}>
                <td className="font-medium">
                  {s.fullName}
                  <p className="text-xs font-normal text-stone-500">{s.email}</p>
                </td>
                <td>{s.position}</td>
                <td>{s.role === 'ADMIN' ? 'Quản trị' : 'Nhân viên'}</td>
                <td className="text-xs">{s.jobRole}</td>
                <td className="text-xs">{dt(s.lastLoginAt)}</td>
                <td>
                  <Badge tone={s.status === 'ACTIVE' ? 'green' : 'amber'}>{vi(s.status)}</Badge>
                </td>
                <td className="space-x-1 whitespace-nowrap">
                  <Mini onClick={() => setEdit(s)}>Quyền</Mini>
                  <Mini onClick={() => sendLink(s.staffId)}>Gửi lại link</Mini>
                  <Mini onClick={() => reset2fa(s.staffId)}>Reset 2FA</Mini>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </List>
    </>
  );
}
