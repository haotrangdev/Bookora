import { useState } from 'react';
import { Badge, Card, Err, Field, btn, input } from '../../components/ui';
import { d, vnd } from '../../format';
import { Head, List, Mini, Range, Select, Table, today, useAct, useGet, usePaged } from './kit';
import { useDialogs } from '../../components/Dialogs';
import { DOC_STATUS } from '../../labels';
import { LineEditor, linesBody, linesValid, type Line } from '../../components/LineEditor';

type Issue = {
  issueId: string;
  issueCode: string;
  issueType: string;
  reasonCode: string;
  note: string | null;
  recipient: string | null;
  status: string;
  totalQuantity: number;
  totalCost: number;
  createdAt: string;
  createdByName: string;
};
type Detail = Issue & {
  details: { detailId: string; title: string; sku?: string | null; isbn: string; quantity: number; unitCost: number; locationCode?: string | null }[];
};
type Report = { items: { issueType: string; reasonCode: string; issues: number; quantity: number; cost: number }[]; totalQuantity: number; totalCost: number };

const TYPES: Record<string, string> = { DISPOSAL: 'Xuất hủy', INTERNAL: 'Nội bộ', GIFT: 'Tặng', PROMO: 'Mẫu quảng cáo' };
const REASONS: Record<string, string> = {
  DAMAGED: 'Hư hỏng',
  LOST: 'Mất',
  EXPIRED: 'Quá hạn',
  INTERNAL_USE: 'Dùng nội bộ',
  GIFT: 'Quà tặng',
  PROMO_SAMPLE: 'Mẫu quảng cáo',
};
const REASONS_BY_TYPE: Record<string, string[]> = {
  DISPOSAL: ['DAMAGED', 'LOST', 'EXPIRED'],
  INTERNAL: ['INTERNAL_USE'],
  GIFT: ['GIFT'],
  PROMO: ['PROMO_SAMPLE'],
};
const opts = (m: Record<string, string>, all: string): [string, string][] => [['', all], ...Object.entries(m)];
const tone = (s: string) => (s === 'CONFIRMED' ? 'green' : s === 'CANCELLED' ? 'red' : 'amber');

function Create({ onDone }: { onDone: () => void }) {
  const [type, setType] = useState('DISPOSAL');
  const [reason, setReason] = useState('DAMAGED');
  const [note, setNote] = useState('');
  const [recipient, setRecipient] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const act = useAct(['issues', 'issue-report', 'inventory'], onDone);
  const ok = linesValid(lines, { stockLimit: true }) && !(type === 'DISPOSAL' && !note.trim());
  const submit = (confirm: boolean) =>
    act.mutate({
      path: '/api/stock-issues',
      body: { issueType: type, reasonCode: reason, confirm, lines: linesBody(lines), ...(note && { note }), ...(recipient && { recipient }) },
    });
  return (
    <Card className="mb-4 space-y-3">
      <div className="flex flex-wrap gap-3">
        <Select
          value={type}
          onChange={(v) => {
            setType(v);
            setReason(REASONS_BY_TYPE[v][0]);
          }}
          options={Object.entries(TYPES)}
        />
        <Select value={reason} onChange={setReason} options={REASONS_BY_TYPE[type].map((r) => [r, REASONS[r]] as [string, string])} />
      </div>
      <Field label="Ghi chú (bắt buộc khi xuất hủy)">
        <input value={note} onChange={(e) => setNote(e.target.value)} className={input} />
      </Field>
      {type !== 'DISPOSAL' && (
        <Field label="Người / đơn vị nhận">
          <input value={recipient} onChange={(e) => setRecipient(e.target.value)} className={input} />
        </Field>
      )}
      <LineEditor lines={lines} onChange={setLines} cols={{ location: true, stockLimit: true }} />
      <div className="flex gap-2">
        <button className={btn} disabled={!ok || act.isPending} onClick={() => submit(true)}>
          Xuất kho ngay
        </button>
        <Mini disabled={!ok || act.isPending} onClick={() => submit(false)}>
          Lưu nháp
        </Mini>
      </div>
      <Err error={act.error} />
    </Card>
  );
}

function Row({ i, act }: { i: Issue; act: ReturnType<typeof useAct> }) {
  const { confirm } = useDialogs();
  const [open, setOpen] = useState(false);
  const { data } = useGet<Detail>(['issue', i.issueId], `/api/stock-issues/${i.issueId}`, open);
  return (
    <>
      <tr>
        <td className="font-medium">{i.issueCode}</td>
        <td>{TYPES[i.issueType]}</td>
        <td>{REASONS[i.reasonCode]}</td>
        <td>{i.totalQuantity}</td>
        <td>{vnd(i.totalCost)}</td>
        <td>{d(i.createdAt)}</td>
        <td>
          <Badge tone={tone(i.status)}>{DOC_STATUS[i.status] ?? i.status}</Badge>
        </td>
        <td className="space-x-1 whitespace-nowrap">
          <Mini onClick={() => setOpen(!open)}>Chi tiết</Mini>
          {i.status === 'DRAFT' && (
            <>
              <Mini
                tone="text-green-700"
                onClick={async () => (await confirm('Xác nhận xuất kho?')) && act.mutate({ path: `/api/stock-issues/${i.issueId}/confirm` })}
              >
                Xác nhận
              </Mini>
              <Mini tone="text-red-600" onClick={() => act.mutate({ path: `/api/stock-issues/${i.issueId}/cancel` })}>
                Hủy
              </Mini>
            </>
          )}
        </td>
      </tr>
      {open && data && (
        <tr>
          <td colSpan={8} className="bg-stone-50 text-xs">
            {(i.note || i.recipient) && (
              <p className="mb-1 text-stone-500">
                {[i.note, i.recipient && `Nhận: ${i.recipient}`].filter(Boolean).join(' · ')} · {i.createdByName}
              </p>
            )}
            {data.details.map((x) => (
              <p key={x.detailId}>
                {x.title} · {x.sku ?? x.isbn}
                {x.locationCode ? ` · ${x.locationCode}` : ''} · {x.quantity} × {vnd(Number(x.unitCost))}
              </p>
            ))}
          </td>
        </tr>
      )}
    </>
  );
}

export default function StockIssues() {
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ q: '', issueType: '', reasonCode: '', status: '', from: today(30), to: today() });
  const set = (k: string) => (v: string) => setF({ ...f, [k]: v });
  const list = usePaged<Issue>('issues', '/api/stock-issues', f);
  const report = useGet<Report>(
    ['issue-report', f.from, f.to, f.issueType],
    `/api/stock-issues/report?from=${f.from}&to=${f.to}${f.issueType ? `&issueType=${f.issueType}` : ''}`,
  );
  const act = useAct(['issues', 'issue', 'issue-report', 'inventory']);
  return (
    <>
      <Head title="Xuất kho">
        <Mini onClick={() => setAdding(!adding)}>+ Phiếu xuất</Mini>
      </Head>
      {adding && <Create onDone={() => setAdding(false)} />}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          value={f.q}
          onChange={(e) => set('q')(e.target.value)}
          placeholder="Mã phiếu, SKU, ISBN, tên sách, ghi chú…"
          className="rounded border px-2 py-1 text-sm"
        />
        <Select value={f.issueType} onChange={set('issueType')} options={opts(TYPES, 'Mọi loại')} />
        <Select value={f.reasonCode} onChange={set('reasonCode')} options={opts(REASONS, 'Mọi lý do')} />
        <Select
          value={f.status}
          onChange={set('status')}
          options={[
            ['', 'Mọi trạng thái'],
            ['DRAFT', DOC_STATUS.DRAFT],
            ['CONFIRMED', DOC_STATUS.CONFIRMED],
            ['CANCELLED', DOC_STATUS.CANCELLED],
          ]}
        />
        <Range from={f.from} to={f.to} set={(from, to) => setF({ ...f, from, to })} />
      </div>
      {report.data && report.data.items.length > 0 && (
        <Card className="mb-4 text-sm">
          <p className="mb-1 font-semibold">
            Tổng xuất kỳ này: {report.data.totalQuantity} cuốn · {vnd(report.data.totalCost)}
          </p>
          {report.data.items.map((r) => (
            <p key={r.reasonCode} className="text-stone-600">
              {REASONS[r.reasonCode]}: {r.quantity} cuốn · {vnd(r.cost)} ({r.issues} phiếu)
            </p>
          ))}
        </Card>
      )}
      <Err error={act.error} />
      <List r={list}>
        {(items) => (
          <Table head={['Mã', 'Loại', 'Lý do', 'SL', 'Giá vốn', 'Ngày', 'Trạng thái', '']}>
            {items.map((i) => (
              <Row key={i.issueId} i={i} act={act} />
            ))}
          </Table>
        )}
      </List>
    </>
  );
}
