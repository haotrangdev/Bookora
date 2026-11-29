import { useState } from 'react';
import { Badge, Card, Err, btn, input } from '../../components/ui';
import { d, dt, vnd } from '../../format';
import { Head, Mini, Range, Stat, Table, today, useAct, useGet, usePaged } from './kit';
import { useDialogs } from '../../components/Dialogs';
import { useToast } from '../../components/Toast';
import { vi } from '../../labels';

type Summary = {
  received: number;
  applied: number;
  refundDue: number;
  unmatched: number;
  groups: { source: string; state: string; count: number; amount: number }[];
};
type Anomalies = {
  ok: boolean;
  counts: Record<string, number>;
  unmatched: { providerTxnId: string; amount: number; txnAt: string; content: string | null; source: string }[];
  orderMismatch: { orderCode: string; totalAmount: number; received: number }[];
  refundBacklog: { status: string; source: string; count: number; amount: number }[];
};
type Cod = {
  count: number;
  total: number;
  overdue: { days: number; count: number; total: number };
  items: { orderCode: string; ghnOrderCode: string; codAmount: number; deliveredAt: string; ageDays: number }[];
};
type Remit = {
  remitId: string;
  refCode: string;
  receivedAt: string;
  codTotal: number;
  feeAmount: number;
  amount: number;
  difference: number;
  shipmentCount: number;
};
type Compare = {
  bankCount: number;
  bankTotal: number;
  systemTotal: number;
  matched: number;
  amountMismatch: { id: string; bankAmount: number; systemAmount: number; refCode: string | null }[];
  missingInSystem: { id: string; amount: number; at: string; content: string }[];
  systemOnly: { id: string; amount: number; refCode: string | null }[];
};

const COUNT_LABEL: Record<string, string> = { orderMismatch: 'Đơn PAID thiếu tiền', unmatched: 'Giao dịch chưa gán' };

function Statement() {
  const { confirm } = useDialogs();
  const toast = useToast();
  const [raw, setRaw] = useState('');
  const [bad, setBad] = useState('');
  const [res, setRes] = useState<Compare>();
  const done = (r: unknown) => setRes(r as Compare);
  const cmp = useAct('recon-summary', done),
    replay = useAct(['recon-summary', 'recon-anom'], () => toast('Đã nạp lại giao dịch thiếu'));
  const run = (kind: 'compare' | 'replay') => {
    try {
      const body = JSON.parse(raw);
      setBad('');
      (kind === 'compare' ? cmp : replay).mutate({ path: `/api/admin/reconcile/sepay/${kind}`, body: Array.isArray(body) ? { transactions: body } : body });
    } catch {
      setBad('JSON không hợp lệ');
    }
  };
  return (
    <Card className="space-y-2">
      <b>So sao kê ngân hàng (SePay)</b>
      <textarea
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        rows={4}
        placeholder='Dán JSON: [{"id":1,"transferAmount":100000,"transactionDate":"2026-11-01 10:00:00","content":"..."}]'
        className={`${input} font-mono text-xs`}
      />
      <div className="space-x-2">
        <button className={btn} disabled={!raw} onClick={() => run('compare')}>
          So sánh
        </button>
        <button
          className="rounded border px-3 py-2 text-sm"
          disabled={!raw}
          onClick={async () => (await confirm('Nạp lại các giao dịch thiếu vào hệ thống?')) && run('replay')}
        >
          Nạp giao dịch thiếu
        </button>
      </div>
      <Err error={cmp.error ?? replay.error} />
      <p className="text-sm text-red-600">{bad}</p>
      {res && (
        <div className="space-y-2">
          <p>
            Sao kê {res.bankCount} giao dịch ({vnd(res.bankTotal)}) · hệ thống {vnd(res.systemTotal)} · khớp {res.matched}
          </p>
          {res.missingInSystem.length > 0 && (
            <Table head={['Thiếu ở hệ thống', 'Số tiền', 'Lúc', 'Nội dung']}>
              {res.missingInSystem.map((x) => (
                <tr key={x.id}>
                  <td>{x.id}</td>
                  <td>{vnd(x.amount)}</td>
                  <td>{dt(x.at)}</td>
                  <td className="text-xs">{x.content}</td>
                </tr>
              ))}
            </Table>
          )}
          {res.amountMismatch.length > 0 && (
            <Table head={['Lệch tiền', 'Ngân hàng', 'Hệ thống', 'Mã']}>
              {res.amountMismatch.map((x) => (
                <tr key={x.id}>
                  <td>{x.id}</td>
                  <td>{vnd(x.bankAmount)}</td>
                  <td>{vnd(x.systemAmount)}</td>
                  <td>{x.refCode}</td>
                </tr>
              ))}
            </Table>
          )}
          {res.systemOnly.length > 0 && (
            <Table head={['Chỉ có ở hệ thống', 'Số tiền', 'Mã']}>
              {res.systemOnly.map((x) => (
                <tr key={x.id}>
                  <td>{x.id}</td>
                  <td>{vnd(x.amount)}</td>
                  <td>{x.refCode}</td>
                </tr>
              ))}
            </Table>
          )}
        </div>
      )}
    </Card>
  );
}

function Cod() {
  const { ask } = useDialogs();
  const out = useGet<Cod>(['recon-cod'], '/api/admin/reconcile/cod/outstanding');
  const rem = usePaged<Remit>('recon-remit', '/api/admin/reconcile/cod/remittances');
  const act = useAct(['recon-cod', 'recon-remit']);
  const add = async () => {
    const v = await ask({
      title: 'Ghi nhận đối soát COD',
      fields: [
        { name: 'refCode', label: 'Mã đối soát GHN', required: true },
        { name: 'receivedAt', label: 'Ngày nhận', type: 'date', required: true },
        { name: 'amount', label: 'Số tiền thực nhận (đ)', type: 'number', required: true },
        { name: 'fee', label: 'Phí (đ)', type: 'number', defaultValue: '0' },
        { name: 'codes', label: 'Mã vận đơn GHN (cách nhau bằng dấu phẩy/dòng)', type: 'textarea', required: true },
      ],
    });
    if (v)
      act.mutate({
        path: '/api/admin/reconcile/cod/remittances',
        body: {
          refCode: v.refCode,
          receivedAt: v.receivedAt,
          amount: Number(v.amount),
          feeAmount: Number(v.fee) || 0,
          ghnOrderCodes: v.codes.split(/[\s,]+/).filter(Boolean),
        },
      });
  };
  const o = out.data;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <h2 className="font-semibold">COD GHN</h2>
        <Mini onClick={add}>+ Ghi nhận đối soát</Mini>
      </div>
      <Err error={act.error ?? out.error} />
      {o && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Stat label="Chưa nhận từ GHN" value={`${o.count} đơn · ${vnd(o.total)}`} />
          <Stat
            label={`Quá hạn > ${o.overdue.days} ngày`}
            value={`${o.overdue.count} đơn · ${vnd(o.overdue.total)}`}
            tone={o.overdue.count ? 'text-red-600' : ''}
          />
        </div>
      )}
      {o && o.items.length > 0 && (
        <Table head={['Đơn', 'Vận đơn', 'COD', 'Giao lúc', 'Tuổi']}>
          {o.items.map((i) => (
            <tr key={i.ghnOrderCode}>
              <td>{i.orderCode}</td>
              <td>{i.ghnOrderCode}</td>
              <td>{vnd(i.codAmount)}</td>
              <td className="text-xs">{d(i.deliveredAt)}</td>
              <td>{i.ageDays} ngày</td>
            </tr>
          ))}
        </Table>
      )}
      {rem.data && rem.data.items.length > 0 && (
        <Table head={['Mã đối soát', 'Ngày nhận', 'COD', 'Phí', 'Thực nhận', 'Chênh', 'Số đơn']}>
          {rem.data.items.map((x) => (
            <tr key={x.remitId}>
              <td>{x.refCode}</td>
              <td>{d(x.receivedAt)}</td>
              <td>{vnd(x.codTotal)}</td>
              <td>{vnd(x.feeAmount)}</td>
              <td>{vnd(x.amount)}</td>
              <td className={x.difference ? 'text-red-600' : ''}>{vnd(x.difference)}</td>
              <td>{x.shipmentCount}</td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

export default function AdminReconcile() {
  const [[from, to], setR] = useState([today(7), today()]);
  const sum = useGet<Summary>(['recon-summary', from, to], `/api/admin/reconcile/summary?from=${from}&to=${to}`);
  const an = useGet<Anomalies>(['recon-anom'], '/api/admin/reconcile/anomalies');
  const s = sum.data,
    a = an.data;
  return (
    <div className="space-y-6">
      <Head title="Đối soát">
        <Range from={from} to={to} set={(f, t) => setR([f, t])} />
      </Head>
      <Err error={sum.error ?? an.error} />
      {s && (
        <div className="grid gap-3 sm:grid-cols-4">
          <Stat label="Tổng nhận" value={vnd(s.received)} />
          <Stat label="Đã áp vào đơn" value={vnd(s.applied)} />
          <Stat label="Chờ hoàn" value={vnd(s.refundDue)} tone={s.refundDue ? 'text-amber-700' : ''} />
          <Stat label="Chưa gán" value={vnd(s.unmatched)} tone={s.unmatched ? 'text-red-600' : ''} />
        </div>
      )}
      {a && (
        <Card className="space-y-2">
          <div className="flex items-center gap-2">
            <b>Bất thường</b>
            <Badge tone={a.ok ? 'green' : 'red'}>{a.ok ? 'Sạch' : 'Có vấn đề'}</Badge>
          </div>
          {Object.entries(a.counts)
            .filter(([, n]) => n)
            .map(([k, n]) => (
              <p key={k} className="text-red-600">
                {COUNT_LABEL[k] ?? k}: {n}
              </p>
            ))}
          {a.orderMismatch.map((x) => (
            <p key={x.orderCode} className="text-xs">
              Đơn {x.orderCode}: cần {vnd(x.totalAmount)}, nhận {vnd(Number(x.received))}
            </p>
          ))}
          {a.unmatched.map((x) => (
            <p key={x.providerTxnId} className="text-xs">
              Chưa gán [{x.source}] {x.providerTxnId} · {vnd(x.amount)} · {dt(x.txnAt)} · {x.content}
            </p>
          ))}
          {a.refundBacklog.length > 0 && (
            <p className="text-xs text-stone-600">
              Hoàn tiền tồn: {a.refundBacklog.map((x) => `${vi(x.source)} / ${vi(x.status)}: ${x.count} (${vnd(x.amount)})`).join(' · ')}
            </p>
          )}
        </Card>
      )}
      <Statement />
      <Cod />
    </div>
  );
}
