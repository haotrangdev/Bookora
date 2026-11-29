import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Badge, Card, Err, Loading, btn, input } from '../../components/ui';
import { d, dt, vnd } from '../../format';
import { useMe } from '../../hooks';
import { parseLines, useDialogs } from '../../components/Dialogs';
import { Head, List, Mini, Select, Stat, Table, useAct, useGet, usePaged } from './kit';

type Take = {
  stockTakeId: string;
  stockTakeCode: string;
  note: string | null;
  status: string;
  snapshotAt: string;
  varianceQty: number;
  varianceValue: number;
  reviewNote: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  createdByName: string;
  submittedByName: string | null;
  reviewedByName: string | null;
  totalLines?: number;
  countedLines?: number;
};
type Summary = {
  total: number;
  counted: number;
  uncounted: number;
  matched: number;
  problems: number;
  surplusQty: number;
  shortageQty: number;
  surplusValue: number;
  shortageValue: number;
  netQty: number;
  netValue: number;
};
type Line = {
  lineId: string;
  editionId: string;
  isbn: string;
  title: string;
  type: string;
  locationCode: string | null;
  note: string | null;
  systemQty: number;
  countedQty: number | null;
  state: string;
  problem?: { code: string; message: string } | null;
  expectedQty?: number;
  diffQty?: number;
  diffValue?: number;
};

const STATUS: Record<string, [string, 'amber' | 'blue' | 'green' | 'red']> = {
  COUNTING: ['Đang đếm', 'amber'],
  SUBMITTED: ['Chờ duyệt', 'blue'],
  APPROVED: ['Đã duyệt', 'green'],
  CANCELLED: ['Đã hủy', 'red'],
};
const StatusBadge = ({ s }: { s: string }) => <Badge tone={STATUS[s]?.[1]}>{STATUS[s]?.[0] ?? s}</Badge>;
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const tone = (n: number) => (n > 0 ? 'text-emerald-600' : n < 0 ? 'text-rose-600' : 'text-stone-400');

export default function Stocktakes() {
  const nav = useNavigate();
  const { ask } = useDialogs();
  const [f, setF] = useState({ q: '', status: '' });
  const list = usePaged<Take>('stocktakes', '/api/stocktakes', f);
  const act = useAct(['stocktakes'], (r) => nav(`/admin/stocktakes/${(r as { stockTakeId: string }).stockTakeId}`));
  const create = async () => {
    const v = await ask({
      title: 'Chốt số liệu và mở phiên kiểm kê',
      message: 'Hệ thống chụp tồn sổ sách tại thời điểm này. Các sách trong phiên bị khóa điều chỉnh lẻ cho tới khi duyệt hoặc hủy.',
      fields: [
        { name: 'note', label: 'Ghi chú', type: 'text', placeholder: 'Kiểm kê cuối quý 4' },
        { name: 'lines', label: 'Chỉ kiểm các sách này (để trống = toàn bộ sách còn tồn)', type: 'lines', lineCols: { noQty: true } },
      ],
    });
    if (!v) return;
    const lines = parseLines(v.lines).map((l) => ({ editionId: l.editionId }));
    act.mutate({ path: '/api/stocktakes', body: { ...(v.note && { note: v.note }), ...(lines.length && { lines }) } });
  };
  return (
    <>
      <Head title="Kiểm kê kho">
        <Mini onClick={create}>+ Phiên kiểm kê</Mini>
      </Head>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Mã phiên, ghi chú…" className="rounded border px-2 py-1 text-sm" />
        <Select
          value={f.status}
          onChange={(status) => setF({ ...f, status })}
          options={[['', 'Mọi trạng thái'], ...Object.entries(STATUS).map(([k, v]) => [k, v[0]] as [string, string])]}
        />
      </div>
      <Err error={act.error} />
      <List r={list}>
        {(items) => (
          <Table head={['Mã', 'Ghi chú', 'Trạng thái', 'Tiến độ', 'Chênh lệch', 'Chốt lúc', 'Người tạo', '']}>
            {items.map((t) => (
              <tr key={t.stockTakeId}>
                <td className="font-medium">{t.stockTakeCode}</td>
                <td className="text-stone-500">{t.note ?? '—'}</td>
                <td>
                  <StatusBadge s={t.status} />
                </td>
                <td>
                  {t.countedLines}/{t.totalLines}
                </td>
                <td>
                  {t.status === 'APPROVED' || t.status === 'SUBMITTED' ? (
                    <span className={tone(t.varianceQty)}>
                      {signed(t.varianceQty)} · {vnd(t.varianceValue)}
                    </span>
                  ) : (
                    '—'
                  )}
                </td>
                <td>{d(t.snapshotAt)}</td>
                <td>{t.createdByName}</td>
                <td>
                  <Link to={`/admin/stocktakes/${t.stockTakeId}`} className="text-amber-700 hover:underline">
                    Mở
                  </Link>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </List>
    </>
  );
}

export function StocktakeDetail() {
  const { id = '' } = useParams();
  const { data: me } = useMe();
  const { ask, confirm } = useDialogs();
  const can = (p: string) => !!me?.permissions?.includes(p);
  const [filter, setFilter] = useState('');
  const [q, setQ] = useState('');
  const [recount, setRecount] = useState<Set<string>>(new Set());
  const [scan, setScan] = useState({ isbn: '', qty: '' });
  const t = useGet<Take & { summary: Summary }>(['stocktake', id], `/api/stocktakes/${id}`);
  const lines = usePaged<Line>(`stocktake-lines-${id}`, `/api/stocktakes/${id}/lines`, { filter, q, pageSize: 50 });
  const act = useAct(['stocktake', `stocktake-lines-${id}`, 'stocktakes', 'inventory'], () => setRecount(new Set()));
  const run = (path: string, body?: unknown, method?: string) => act.mutate({ path: `/api/stocktakes/${id}${path}`, body, method });
  if (!t.data) return <Loading />;
  const { summary: s, status } = t.data;
  const counting = status === 'COUNTING' && can('inventory.write');
  const reviewing = status === 'SUBMITTED' && can('inventory.approve');

  const record = (rows: unknown[]) => run('/counts', { lines: rows }, 'PUT');
  const addScan = () => {
    if (!scan.isbn || scan.qty === '') return;
    record([{ isbn: scan.isbn.trim(), countedQty: Number(scan.qty) }]);
    setScan({ isbn: '', qty: '' });
  };
  const bulk = async () => {
    const v = await ask({
      title: 'Nhập số đếm hàng loạt',
      fields: [{ name: 'rows', label: 'Quét từng cuốn hoặc nhập số đếm', type: 'lines', required: true, lineCols: { location: true, qtyLabel: 'Số đếm' } }],
    });
    if (v) record(parseLines(v.rows).map((l) => ({ editionId: l.editionId, countedQty: l.quantity, ...(l.locationCode && { locationCode: l.locationCode }) })));
  };
  const edit = async (l: Line) => {
    const v = await ask({
      title: l.title,
      fields: [
        { name: 'qty', label: 'Số đếm', type: 'number', required: true, defaultValue: String(l.countedQty ?? '') },
        {
          name: 'type',
          label: 'Loại',
          type: 'select',
          options: [
            ['ADJUST', 'Kiểm đếm'],
            ['DAMAGE', 'Hư hỏng'],
          ],
          defaultValue: l.type,
        },
        { name: 'note', label: 'Ghi chú', type: 'text', defaultValue: l.note ?? '' },
      ],
    });
    if (v) record([{ editionId: l.editionId, countedQty: Number(v.qty), type: v.type, ...(v.note && { note: v.note }) }]);
  };
  const submit = async () => {
    if (s.uncounted) {
      if (await confirm(`Còn ${s.uncounted} dòng chưa đếm. Bỏ qua các dòng này và nộp duyệt?`, { danger: true })) run('/submit', { skipUncounted: true });
    } else if (await confirm('Nộp kết quả kiểm kê để duyệt? Sau khi nộp không sửa được số đếm.')) run('/submit', {});
  };
  const approve = async () => {
    const v = await ask({
      title: `Duyệt ${t.data.stockTakeCode}`,
      message: `Tồn kho sẽ được điều chỉnh: ${signed(s.netQty)} cuốn, ${vnd(s.netValue)}.`,
      fields: [{ name: 'note', label: 'Ghi chú duyệt', type: 'text' }],
      submit: 'Duyệt và điều chỉnh tồn',
    });
    if (v) run('/approve', v.note ? { note: v.note } : {});
  };
  const reject = async () => {
    const v = await ask({
      title: 'Trả lại để đếm lại',
      message: recount.size ? `${recount.size} dòng đã chọn sẽ bị xóa số đếm.` : 'Giữ nguyên số đếm; chọn dòng trong bảng nếu cần đếm lại.',
      fields: [{ name: 'reason', label: 'Lý do', type: 'text', required: true, minLength: 3 }],
    });
    if (v) run('/reject', { reason: v.reason, recountEditionIds: [...recount] });
  };
  const cancel = async () => {
    const v = await ask({ title: 'Hủy phiên kiểm kê', fields: [{ name: 'reason', label: 'Lý do', type: 'text', required: true, minLength: 3 }] });
    if (v) run('/cancel', { reason: v.reason });
  };
  const toggle = (e: string) => setRecount((p) => (p.has(e) ? new Set([...p].filter((x) => x !== e)) : new Set([...p, e])));

  return (
    <>
      <Head title={t.data.stockTakeCode}>
        <StatusBadge s={status} />
        <Link to="/admin/stocktakes" className="text-sm text-stone-500 hover:underline">
          ← Danh sách
        </Link>
        <div className="ml-auto flex gap-2">
          {counting && (
            <button className={btn} disabled={act.isPending} onClick={submit}>
              Nộp duyệt
            </button>
          )}
          {reviewing && (
            <>
              <button className={btn} disabled={act.isPending || s.problems > 0} onClick={approve}>
                Duyệt
              </button>
              <Mini onClick={reject}>Trả lại</Mini>
            </>
          )}
          {(status === 'COUNTING' || status === 'SUBMITTED') && can('inventory.write') && (
            <Mini tone="text-red-600" onClick={cancel}>
              Hủy phiên
            </Mini>
          )}
        </div>
      </Head>
      <p className="mb-3 text-sm text-stone-500">
        {[
          t.data.note,
          `Chốt ${dt(t.data.snapshotAt)} · ${t.data.createdByName}`,
          t.data.submittedByName && `Nộp: ${t.data.submittedByName}`,
          t.data.reviewedByName && `Duyệt: ${t.data.reviewedByName}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {t.data.reviewNote && <Card className="mb-3 border-amber-300 bg-amber-50">Ghi chú duyệt: {t.data.reviewNote}</Card>}
      <Err error={act.error} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Đã đếm" value={`${s.counted}/${s.total}`} sub={`${s.matched} khớp`} />
        <Stat label="Thừa" value={`+${s.surplusQty}`} tone="text-emerald-600" sub={vnd(s.surplusValue)} />
        <Stat label="Thiếu" value={`-${s.shortageQty}`} tone="text-rose-600" sub={vnd(s.shortageValue)} />
        <Stat label="Chênh lệch ròng" value={signed(s.netQty)} tone={tone(s.netQty)} sub={vnd(s.netValue)} />
        <Stat label="Vướng quy tắc" value={s.problems} tone={s.problems ? 'text-rose-600' : ''} sub={s.problems ? 'Phải xử lý trước khi duyệt' : 'Không có'} />
      </div>
      {counting && (
        <Card className="mb-4 flex flex-wrap items-end gap-2">
          <input
            value={scan.isbn}
            onChange={(e) => setScan({ ...scan, isbn: e.target.value })}
            placeholder="Quét / nhập ISBN"
            className={`${input} max-w-xs`}
            autoFocus
          />
          <input
            value={scan.qty}
            type="number"
            min={0}
            onChange={(e) => setScan({ ...scan, qty: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && addScan()}
            placeholder="Số đếm"
            className={`${input} max-w-[120px]`}
          />
          <button className={btn} disabled={act.isPending} onClick={addScan}>
            Ghi nhận
          </button>
          <Mini onClick={bulk}>Nhập hàng loạt</Mini>
        </Card>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tên sách, ISBN…" className="rounded border px-2 py-1 text-sm" />
        <Select
          value={filter}
          onChange={setFilter}
          options={[
            ['', 'Tất cả dòng'],
            ['uncounted', 'Chưa đếm'],
            ['variance', 'Có chênh lệch'],
            ['problem', 'Vướng quy tắc'],
          ]}
        />
      </div>
      <List r={lines}>
        {(items) => (
          <Table head={[...(reviewing ? ['Đếm lại'] : []), 'Sách', 'Sổ sách', 'Đã đếm', 'Dự kiến', 'Chênh lệch', 'Giá trị', 'Ghi chú', '']}>
            {items.map((l) => (
              <tr key={l.lineId} className={l.state === 'PROBLEM' ? 'bg-rose-50' : ''}>
                {reviewing && (
                  <td>
                    <input type="checkbox" checked={recount.has(l.editionId)} onChange={() => toggle(l.editionId)} />
                  </td>
                )}
                <td>
                  {l.title}
                  <span className="block text-xs text-stone-400">
                    {l.isbn}
                    {l.locationCode ? ` · ${l.locationCode}` : ''}
                  </span>
                </td>
                <td>{l.systemQty}</td>
                <td>{l.countedQty ?? <span className="text-stone-400">—</span>}</td>
                <td>{l.expectedQty ?? '—'}</td>
                <td className={`font-medium ${tone(l.diffQty ?? 0)}`}>{l.diffQty === undefined ? '—' : signed(l.diffQty)}</td>
                <td>{l.diffValue === undefined ? '—' : vnd(l.diffValue)}</td>
                <td className="text-xs">
                  {l.type === 'DAMAGE' && <Badge tone="red">Hư hỏng</Badge>} {l.problem?.message ?? l.note}
                </td>
                <td>{counting && <Mini onClick={() => edit(l)}>Sửa</Mini>}</td>
              </tr>
            ))}
          </Table>
        )}
      </List>
    </>
  );
}
