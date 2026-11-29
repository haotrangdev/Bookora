import { Fragment, useState } from 'react';
import { Badge, Card, Err } from '../../components/ui';
import { dt, vnd } from '../../format';
import { RETURN_REASON, RETURN_STATUS, label, vi } from '../../labels';
import { Head, List, Mini, Select, Table, useAct, useGet, usePaged } from './kit';
import { useDialogs } from '../../components/Dialogs';

type Row = { returnId: string; orderCode: string; reason: string; resolution: string; status: string; createdAt: string; shipBackDueAt: string | null };
type Detail = Row & {
  inspectionNote: string | null;
  totalAmount: number;
  paymentMethod: string;
  imageUrls: string[] | string | null;
  items: { orderItemId: string; title: string; quantity: number; unitPrice: number; returnQuantity: number }[];
};

const tone = (s: string) => (s === 'PENDING' ? 'amber' : s === 'APPROVED' ? 'blue' : s === 'COMPLETED' ? 'green' : s === 'REJECTED' ? 'red' : 'gray');
const images = (v: Detail['imageUrls']): string[] => (Array.isArray(v) ? v : typeof v === 'string' ? JSON.parse(v || '[]') : []);

function Panel({ id, act }: { id: string; act: ReturnType<typeof useAct> }) {
  const { ask } = useDialogs();
  const { data: d } = useGet<Detail>(['admin-return', id], `/api/staff/returns/${id}`);
  if (!d) return null;
  const reject = async () => {
    const v = await ask({ title: 'Từ chối đổi trả', fields: [{ name: 'note', label: 'Lý do từ chối', required: true }] });
    if (v) act.mutate({ path: `/api/staff/returns/${id}/reject`, body: { note: v.note } });
  };
  const receive = async () => {
    const v = await ask({
      title: 'Nhận hàng trả',
      fields: [
        { name: 'fee', label: 'Phí ship trả (đ)', type: 'number', defaultValue: '0' },
        {
          name: 'res',
          label: 'Hướng xử lý',
          type: 'select',
          options: [
            ['', 'Giữ nguyên'],
            ['REFUND', 'Hoàn tiền'],
            ['EXCHANGE', 'Đổi hàng'],
          ],
        },
        { name: 'note', label: 'Ghi chú kiểm hàng' },
      ],
    });
    if (!v) return;
    const fee = Number(v.fee || 0);
    act.mutate({
      path: `/api/staff/returns/${id}/receive`,
      body: { ...(fee >= 0 && { shipBackFee: fee }), ...(v.res && { resolution: v.res }), ...(v.note && { note: v.note }) },
    });
  };
  return (
    <Card className="mt-2 space-y-2">
      <p>
        Đơn {d.orderCode} · {vnd(d.totalAmount)} · {vi(d.paymentMethod)} · {vi(d.resolution)}
      </p>
      <ul className="list-disc pl-5">
        {d.items.map((i) => (
          <li key={i.orderItemId} className={i.returnQuantity ? 'font-medium' : 'text-stone-400'}>
            {i.title} · mua {i.quantity}
            {i.returnQuantity ? ` · trả ${i.returnQuantity}` : ''} · {vnd(i.unitPrice)}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        {images(d.imageUrls).map((u) => (
          <a key={u} href={u} target="_blank" rel="noreferrer">
            <img src={u} className="h-20 rounded border" />
          </a>
        ))}
      </div>
      {d.inspectionNote && <p className="text-stone-500">Ghi chú: {d.inspectionNote}</p>}
      <div className="space-x-2">
        {d.status === 'PENDING' && (
          <>
            <Mini tone="text-green-700" onClick={() => act.mutate({ path: `/api/staff/returns/${id}/approve` })}>
              Duyệt
            </Mini>
            <Mini tone="text-red-600" onClick={reject}>
              Từ chối
            </Mini>
          </>
        )}
        {d.status === 'APPROVED' && <Mini onClick={receive}>Đã nhận hàng</Mini>}
      </div>
    </Card>
  );
}

export default function AdminReturns() {
  const [status, setStatus] = useState('PENDING');
  const [open, setOpen] = useState<string>();
  const r = usePaged<Row>('admin-returns', '/api/staff/returns', { status });
  const act = useAct(['admin-returns', 'admin-return']);
  return (
    <>
      <Head title="Duyệt đổi trả">
        <Select
          value={status}
          onChange={(v) => {
            setStatus(v);
            r.setPage(1);
          }}
          options={[...Object.entries(RETURN_STATUS), ['', 'Tất cả']]}
        />
      </Head>
      <Err error={act.error} />
      <List r={r}>
        {(items) => (
          <Table head={['Đơn', 'Lý do', 'Hướng xử lý', 'Hạn gửi về', 'Tạo lúc', 'Trạng thái', '']}>
            {items.map((x) => (
              <Fragment key={x.returnId}>
                <tr>
                  <td className="font-medium">{x.orderCode}</td>
                  <td>{label(RETURN_REASON, x.reason)}</td>
                  <td>{vi(x.resolution)}</td>
                  <td className="text-xs">{dt(x.shipBackDueAt)}</td>
                  <td className="text-xs">{dt(x.createdAt)}</td>
                  <td>
                    <Badge tone={tone(x.status)}>{label(RETURN_STATUS, x.status)}</Badge>
                  </td>
                  <td>
                    <Mini onClick={() => setOpen(open === x.returnId ? undefined : x.returnId)}>Chi tiết</Mini>
                  </td>
                </tr>
                {open === x.returnId && (
                  <tr>
                    <td colSpan={7}>
                      <Panel id={x.returnId} act={act} />
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </Table>
        )}
      </List>
    </>
  );
}
