import { useState } from 'react';
import { vi } from '../../labels';
import { Badge, Err } from '../../components/ui';
import { dt, vnd } from '../../format';
import { Head, List, Mini, Select, Table, useAct, useGet, usePaged } from './kit';
import { useDialogs } from '../../components/Dialogs';

type Exc = {
  exceptionId: string;
  type: string;
  refType: string | null;
  refId: string | null;
  level: string;
  status: string;
  detail: unknown;
  notes: string | null;
  dueAt: string | null;
  resolution: string | null;
  overdue: boolean;
};
type Cands = { amount: number; content: string | null; candidates: { type: 'ORDER'; refId: string; code: string; amount: number; createdAt: string }[] };

const STATUS: [string, string][] = [
  ['OPEN', 'Mở'],
  ['IN_PROGRESS', 'Đang xử lý'],
  ['RESOLVED', 'Đã xử lý'],
  ['AUTO_RESOLVED', 'Tự xử lý'],
  ['', 'Tất cả'],
];
const tone = (s: string) => (s === 'OPEN' ? 'red' : s === 'IN_PROGRESS' ? 'amber' : 'green');

function Candidates({ id, act }: { id: string; act: ReturnType<typeof useAct> }) {
  const { ask } = useDialogs();
  const { data, error } = useGet<Cands>(['exc-cand', id], `/api/admin/exceptions/${id}/candidates`);
  const refund = async () => {
    const v = await ask({
      title: 'Hoàn tiền cho người chuyển',
      fields: [
        { name: 'bankName', label: 'Ngân hàng nhận hoàn', required: true },
        { name: 'accountNumber', label: 'Số tài khoản', required: true },
        { name: 'accountHolderName', label: 'Chủ tài khoản', required: true },
      ],
    });
    if (v) act.mutate({ path: `/api/admin/exceptions/${id}/refund`, body: v });
  };
  return (
    <div className="mt-2 rounded bg-amber-50 p-2 text-xs">
      <Err error={error} />
      {data && (
        <p className="mb-1">
          Giao dịch {vnd(data.amount)} · {data.content ?? '—'}
        </p>
      )}
      {data?.candidates.length === 0 && <p>Không có đơn nào khớp số tiền.</p>}
      {data?.candidates.map((c) => (
        <p key={c.refId} className="flex items-center gap-2 py-0.5">
          Đơn <b>{c.code}</b> · {vnd(c.amount)} · {dt(c.createdAt)}
          <Mini onClick={() => act.mutate({ path: `/api/admin/exceptions/${id}/assign`, body: { type: c.type, refId: c.refId } })}>Gán</Mini>
        </p>
      ))}
      <Mini onClick={refund}>Hoàn tiền cho người chuyển</Mini>
    </div>
  );
}

export default function AdminExceptions() {
  const { ask } = useDialogs();
  const [status, setStatus] = useState('OPEN');
  const [open, setOpen] = useState<string>();
  const r = usePaged<Exc>('admin-exceptions', '/api/admin/exceptions', { status });
  const act = useAct(['admin-exceptions', 'exc-cand']);
  const text = async (m: string, path: string, key: 'resolution' | 'note') => {
    const v = await ask({ title: m, fields: [{ name: key, label: m, type: 'textarea', required: true }] });
    if (v) act.mutate({ path, body: v });
  };
  return (
    <>
      <Head title="Hàng đợi ngoại lệ">
        <Select
          value={status}
          onChange={(v) => {
            setStatus(v);
            r.setPage(1);
          }}
          options={STATUS}
        />
      </Head>
      <Err error={act.error} />
      <List r={r}>
        {(items) => (
          <Table head={['Loại', 'Tham chiếu', 'Chi tiết', 'Hạn', 'Trạng thái', '']}>
            {items.map((e) => (
              <tr key={e.exceptionId} className="align-top">
                <td>
                  {vi(e.type)}
                  <p className="text-xs text-stone-400">{e.level}</p>
                </td>
                <td className="text-xs">
                  {e.refType} {e.refId?.slice(0, 8)}
                </td>
                <td className="max-w-xs text-xs">
                  {typeof e.detail === 'string' ? e.detail : JSON.stringify(e.detail)}
                  {e.notes && <p className="mt-1 whitespace-pre-wrap text-stone-500">{e.notes}</p>}
                  {e.resolution && <p className="mt-1 text-green-700">→ {e.resolution}</p>}
                  {open === e.exceptionId && <Candidates id={e.exceptionId} act={act} />}
                </td>
                <td className={`text-xs ${e.overdue ? 'text-red-600' : ''}`}>{dt(e.dueAt)}</td>
                <td>
                  <Badge tone={tone(e.status)}>{vi(e.status)}</Badge>
                </td>
                <td className="space-x-1 whitespace-nowrap">
                  {['OPEN', 'IN_PROGRESS'].includes(e.status) && (
                    <>
                      <Mini onClick={() => text('Ghi chú:', `/api/admin/exceptions/${e.exceptionId}/note`, 'note')}>Ghi chú</Mini>
                      {e.type === 'UNKNOWN_SEPAY_TXN' && <Mini onClick={() => setOpen(open === e.exceptionId ? undefined : e.exceptionId)}>Gán/hoàn</Mini>}
                      <Mini tone="text-green-700" onClick={() => text('Cách xử lý:', `/api/admin/exceptions/${e.exceptionId}/resolve`, 'resolution')}>
                        Đóng
                      </Mini>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </List>
    </>
  );
}
