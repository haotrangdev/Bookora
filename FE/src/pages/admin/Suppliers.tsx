import { useState } from 'react';
import { Badge, Card, Err, Field, btn, input } from '../../components/ui';
import { d, vnd } from '../../format';
import { Head, List, Mini, Select, Table, useAct, useGet, usePaged } from './kit';
import { useDialogs } from '../../components/Dialogs';

type Supplier = { supplierId: string; name: string; phone: string; email: string | null; address: string; leadTimeDays: number; status: string };
type Debt = { supplierId: string; name: string; voucherCount: number; owed: number; overdueAmount: number; nearestDueDate: string | null };
type SupDebt = {
  name: string;
  vouchers: {
    voucherId: string;
    voucherCode: string;
    importDate: string;
    dueDate: string | null;
    totalAmount: number;
    paidAmount: number;
    owed: number;
    overdue: boolean;
  }[];
};

const blank = { name: '', phone: '', email: '', address: '', leadTimeDays: '7' };

function SupplierForm({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState(blank);
  const act = useAct('suppliers', () => (setF(blank), onDone()));
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <Card className="mb-4 grid gap-3 sm:grid-cols-2">
      <Field label="Tên">
        <input className={input} value={f.name} onChange={set('name')} />
      </Field>
      <Field label="Điện thoại">
        <input className={input} value={f.phone} onChange={set('phone')} />
      </Field>
      <Field label="Email">
        <input className={input} value={f.email} onChange={set('email')} />
      </Field>
      <Field label="Thời gian giao (ngày)">
        <input className={input} type="number" value={f.leadTimeDays} onChange={set('leadTimeDays')} />
      </Field>
      <div className="sm:col-span-2">
        <Field label="Địa chỉ">
          <input className={input} value={f.address} onChange={set('address')} />
        </Field>
      </div>
      <div>
        <button
          className={btn}
          onClick={() => act.mutate({ path: '/api/suppliers', body: { ...f, email: f.email || null, leadTimeDays: Number(f.leadTimeDays) } })}
        >
          Lưu nhà cung cấp
        </button>
        <Err error={act.error} />
      </div>
    </Card>
  );
}

function Debts({ id, onClose }: { id: string; onClose: () => void }) {
  const { ask } = useDialogs();
  const { data } = useGet<SupDebt>(['sup-debt', id], `/api/suppliers/${id}/debts`);
  const pay = useAct(['sup-debt', 'sup-debts']);
  const doPay = async (voucherId: string) => {
    const v = await ask({ title: 'Thanh toán công nợ', fields: [{ name: 'amount', label: 'Số tiền thanh toán (đ)', type: 'number', required: true }] });
    if (v && Number(v.amount) > 0) pay.mutate({ path: `/api/suppliers/${id}/payments`, body: { voucherId, amount: Number(v.amount) } });
  };
  return (
    <Card className="mb-4 space-y-2">
      <div className="flex justify-between">
        <b>Công nợ · {data?.name}</b>
        <Mini onClick={onClose}>Đóng</Mini>
      </div>
      <Err error={pay.error} />
      {data && (
        <Table head={['Phiếu nhập', 'Ngày nhập', 'Hạn', 'Tổng', 'Đã trả', 'Còn nợ', '']}>
          {data.vouchers.map((v) => (
            <tr key={v.voucherId}>
              <td>{v.voucherCode}</td>
              <td>{d(v.importDate)}</td>
              <td className={v.overdue ? 'text-red-600' : ''}>{d(v.dueDate)}</td>
              <td>{vnd(v.totalAmount)}</td>
              <td>{vnd(v.paidAmount)}</td>
              <td className="font-medium">{vnd(Number(v.owed))}</td>
              <td>{Number(v.owed) > 0 && <Mini onClick={() => doPay(v.voucherId)}>Ghi nhận trả</Mini>}</td>
            </tr>
          ))}
        </Table>
      )}
    </Card>
  );
}

export default function AdminSuppliers() {
  const [tab, setTab] = useState<'list' | 'debts'>('list');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [debtOf, setDebtOf] = useState<string>();
  const list = usePaged<Supplier>('suppliers', '/api/suppliers', { q });
  const debts = usePaged<Debt>('sup-debts', '/api/suppliers/debts');
  const act = useAct('suppliers');
  const toggle = (s: Supplier) =>
    act.mutate({ path: `/api/suppliers/${s.supplierId}`, method: 'PATCH', body: { status: s.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' } });
  return (
    <>
      <Head title="Nhà cung cấp">
        <Select
          value={tab}
          onChange={(v) => setTab(v as 'list' | 'debts')}
          options={[
            ['list', 'Danh sách'],
            ['debts', 'Công nợ'],
          ]}
        />
        {tab === 'list' && (
          <>
            <input
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                list.setPage(1);
              }}
              placeholder="Tìm tên / SĐT / email"
              className="rounded border px-3 py-1 text-sm"
            />
            <Mini onClick={() => setAdding(!adding)}>+ Thêm</Mini>
          </>
        )}
      </Head>
      <Err error={act.error} />
      {debtOf && <Debts id={debtOf} onClose={() => setDebtOf(undefined)} />}
      {tab === 'list' ? (
        <>
          {adding && <SupplierForm onDone={() => setAdding(false)} />}
          <List r={list}>
            {(items) => (
              <Table head={['Tên', 'Liên hệ', 'Địa chỉ', 'Giao (ngày)', 'Trạng thái', '']}>
                {items.map((s) => (
                  <tr key={s.supplierId}>
                    <td className="font-medium">{s.name}</td>
                    <td className="text-xs">
                      {s.phone}
                      <br />
                      {s.email}
                    </td>
                    <td className="text-xs">{s.address}</td>
                    <td>{s.leadTimeDays}</td>
                    <td>
                      <Badge tone={s.status === 'ACTIVE' ? 'green' : 'gray'}>{s.status === 'ACTIVE' ? 'Đang hợp tác' : 'Ngừng'}</Badge>
                    </td>
                    <td className="space-x-1">
                      <Mini onClick={() => setDebtOf(s.supplierId)}>Công nợ</Mini>
                      <Mini onClick={() => toggle(s)}>{s.status === 'ACTIVE' ? 'Ngừng' : 'Kích hoạt'}</Mini>
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </List>
        </>
      ) : (
        <List r={debts}>
          {(items) => (
            <Table head={['Nhà cung cấp', 'Số phiếu nợ', 'Còn nợ', 'Quá hạn', 'Hạn gần nhất', '']}>
              {items.map((x) => (
                <tr key={x.supplierId}>
                  <td className="font-medium">{x.name}</td>
                  <td>{x.voucherCount}</td>
                  <td>{vnd(Number(x.owed))}</td>
                  <td className={Number(x.overdueAmount) ? 'text-red-600' : ''}>{vnd(Number(x.overdueAmount))}</td>
                  <td>{d(x.nearestDueDate)}</td>
                  <td>
                    <Mini onClick={() => setDebtOf(x.supplierId)}>Chi tiết</Mini>
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </List>
      )}
    </>
  );
}
