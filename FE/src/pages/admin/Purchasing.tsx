import { useState } from 'react';
import { Badge, Card, Err, Field, btn, input } from '../../components/ui';
import { api } from '../../api';
import { d, vnd } from '../../format';
import { Head, List, Mini, Range, Select, Table, today, useAct, useGet, usePaged } from './kit';
import { parseLines, useDialogs } from '../../components/Dialogs';
import { DOC_STATUS } from '../../labels';
import { LineEditor, linesBody, linesValid, type Line } from '../../components/LineEditor';

type Supplier = { supplierId: string; name: string };
type PO = { purchaseOrderId: string; poCode: string; supplierName: string; status: string; createdAt: string };
type Voucher = {
  voucherId: string;
  supplierId: string;
  voucherCode: string;
  supplierName: string;
  importDate: string;
  status: string;
  totalQuantity: number;
  totalAmount: number;
  dueDate: string | null;
};
type PoFull = PO & { details: { editionId: string; sku: string; isbn: string; title: string; qtyOrdered: number; qtyReceived: number }[] };
type VoucherDetail = Voucher & {
  details: {
    detailId: string;
    editionId: string;
    title: string;
    sku?: string | null;
    isbn: string;
    quantity: number;
    unitCost: number;
    lotCode?: string | null;
    expiryDate?: string | null;
  }[];
};

const tone = (s: string) => (['CONFIRMED', 'RECEIVED', 'COMPLETED'].includes(s) ? 'green' : ['CANCELLED'].includes(s) ? 'red' : 'amber');

function SupplierSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { data } = usePaged<Supplier>('sup-select', '/api/suppliers', { status: 'ACTIVE' });
  return (
    <Select
      value={value}
      onChange={onChange}
      options={[['', '— chọn nhà cung cấp —'], ...(data?.items ?? []).map((s) => [s.supplierId, s.name] as [string, string])]}
    />
  );
}

const VOUCHER_STATUSES: [string, string][] = [
  ['', 'Mọi trạng thái'],
  ['DRAFT', DOC_STATUS.DRAFT],
  ['CONFIRMED', DOC_STATUS.CONFIRMED],
  ['CANCELLED', DOC_STATUS.CANCELLED],
];
const PO_STATUSES: [string, string][] = [
  ['', 'Mọi trạng thái'],
  ['OPEN', DOC_STATUS.OPEN],
  ['PARTIALLY_RECEIVED', DOC_STATUS.PARTIALLY_RECEIVED],
  ['RECEIVED', DOC_STATUS.RECEIVED],
  ['AUTO_CLOSED', DOC_STATUS.AUTO_CLOSED],
  ['CANCELLED', DOC_STATUS.CANCELLED],
];

function AllSuppliersSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { data } = useGet<{ items: Supplier[] }>(['sup-select-all'], '/api/suppliers?pageSize=100');
  return (
    <Select
      value={value}
      onChange={onChange}
      options={[['', 'Mọi nhà cung cấp'], ...(data?.items ?? []).map((s) => [s.supplierId, s.name] as [string, string])]}
    />
  );
}

function OpenPoSelect({ supplierId, value, onPick }: { supplierId: string; value: string; onPick: (po: PoFull | null) => void }) {
  const { data } = useGet<{ items: PO[] }>(['po-open', supplierId], `/api/purchase-orders?supplierId=${supplierId}&pageSize=50`, !!supplierId);
  const open = (data?.items ?? []).filter((p) => ['OPEN', 'PARTIALLY_RECEIVED'].includes(p.status));
  if (!supplierId || open.length === 0) return null;
  return (
    <Field label="Nhập theo đơn đặt hàng (tuỳ chọn)">
      <Select
        value={value}
        onChange={async (id) => onPick(id ? await api<PoFull>(`/api/purchase-orders/${id}`) : null)}
        options={[['', '— không theo đơn —'], ...open.map((p) => [p.purchaseOrderId, `${p.poCode} · ${DOC_STATUS[p.status]}`] as [string, string])]}
      />
    </Field>
  );
}

function Create({ kind, onDone }: { kind: 'po' | 'voucher'; onDone: (r: unknown) => void }) {
  const [supplierId, setSupplierId] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [poId, setPoId] = useState('');
  const [date, setDate] = useState(today());
  const [due, setDue] = useState('');
  const [direct, setDirect] = useState(true);
  const [loc, setLoc] = useState('');
  const [ack, setAck] = useState(false);
  const act = useAct(['po', 'vouchers'], onDone);
  const suspicious = (act.error as { code?: string } | null)?.code === 'COST_SUSPICIOUS';
  const isPo = kind === 'po';
  const pickPo = (po: PoFull | null) => {
    setPoId(po?.purchaseOrderId ?? '');
    if (po)
      setLines(
        po.details
          .filter((x) => x.qtyOrdered > x.qtyReceived)
          .map((x) => ({ editionId: x.editionId, sku: x.sku, isbn: x.isbn, title: x.title, quantity: x.qtyOrdered - x.qtyReceived })),
      );
  };
  const changeSupplier = (v: string) => {
    setSupplierId(v);
    setPoId('');
  };
  const submit = () =>
    act.mutate({
      path: isPo ? '/api/purchase-orders' : '/api/import-vouchers',
      body: {
        supplierId,
        lines: linesBody(lines),
        ...(!isPo && {
          importDate: date,
          confirm: direct,
          ...(poId && { purchaseOrderId: poId }),
          ...(ack && { acknowledgeCostWarnings: true }),
          ...(direct && loc && { locationCode: loc }),
          ...(due && { dueDate: due }),
        }),
      },
    });
  return (
    <Card className="mb-4 space-y-3">
      <SupplierSelect value={supplierId} onChange={changeSupplier} />
      {!isPo && <OpenPoSelect supplierId={supplierId} value={poId} onPick={pickPo} />}
      {!isPo && (
        <div className="flex gap-3">
          <Field label="Ngày nhập">
            <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} className={input} />
          </Field>
          <Field label="Hạn thanh toán">
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={input} />
          </Field>
        </div>
      )}
      <LineEditor lines={lines} onChange={setLines} cols={isPo ? {} : { cost: true, lot: true, expiry: true }} />
      {!isPo && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={direct} onChange={(e) => setDirect(e.target.checked)} />
            Nhập thẳng vào kho (không cần duyệt)
          </label>
          {direct && (
            <input value={loc} onChange={(e) => setLoc(e.target.value)} placeholder="Mã vị trí xếp hàng (tuỳ chọn)" className="rounded border px-2 py-1" />
          )}
        </div>
      )}
      {!isPo && suspicious && (
        <label className="flex items-center gap-2 rounded bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
          Tôi đã kiểm tra giá nhập bất thường ở trên, vẫn nhập
        </label>
      )}
      <button className={btn} disabled={!supplierId || !linesValid(lines) || act.isPending || (suspicious && !ack)} onClick={submit}>
        {isPo ? 'Tạo phiếu đặt hàng' : direct ? 'Nhập kho ngay' : 'Tạo phiếu nhập nháp'}
      </button>
      <Err error={act.error} />
      {!isPo && !direct && <p className="text-xs text-stone-500">Phiếu nháp chưa cộng tồn kho — bấm "Xác nhận nhập" ở danh sách sau khi kiểm hàng.</p>}
    </Card>
  );
}

function VoucherRow({ v, act }: { v: Voucher; act: ReturnType<typeof useAct> }) {
  const { confirm, ask } = useDialogs();
  const [open, setOpen] = useState(false);
  const confirmReceive = async () => {
    if (!(await confirm('Xác nhận nhập kho đủ số lượng trên phiếu?'))) return;
    const path = `/api/import-vouchers/${v.voucherId}/confirm`;
    try {
      await act.mutateAsync({ path });
    } catch (e) {
      const err = e as { code?: string; message?: string };
      if (err.code === 'COST_SUSPICIOUS' && (await confirm(`${err.message}. Vẫn nhập kho?`, { danger: true })))
        await act.mutateAsync({ path, body: { acknowledgeCostWarnings: true } }).catch(() => undefined);
    }
  };
  const returnGoods = async () => {
    const full = await api<VoucherDetail>(`/api/import-vouchers/${v.voucherId}`);
    const v2 = await ask({
      title: `Trả hàng NCC từ phiếu ${v.voucherCode}`,
      message: 'Phiếu trả trừ tồn kho và trừ công nợ NCC khi xác nhận.',
      fields: [
        { name: 'reason', label: 'Lý do', required: true, minLength: 3, placeholder: 'Nhập nhầm / hàng lỗi…' },
        {
          name: 'lines',
          label: 'Dòng hàng trả (bỏ dòng không trả)',
          type: 'lines',
          required: true,
          lineCols: { cost: true },
          defaultLines: full.details.map((x) => ({
            editionId: x.editionId,
            sku: x.sku ?? '',
            isbn: x.isbn,
            title: x.title,
            quantity: x.quantity,
            unitCost: Number(x.unitCost),
          })),
        },
      ],
      submit: 'Tạo phiếu trả',
    });
    if (!v2) return;
    try {
      const r = (await act.mutateAsync({
        path: '/api/supplier-returns',
        body: { supplierId: v.supplierId, voucherId: v.voucherId, reason: v2.reason, lines: linesBody(parseLines(v2.lines)) },
      })) as { returnId: string };
      if (await confirm('Đã tạo phiếu trả nháp. Xác nhận trả hàng ngay (trừ tồn kho và công nợ)?'))
        await act.mutateAsync({ path: `/api/supplier-returns/${r.returnId}/confirm` });
    } catch {
      return;
    }
  };
  const { data } = useGet<VoucherDetail>(['voucher', v.voucherId], `/api/import-vouchers/${v.voucherId}`, open);
  return (
    <>
      <tr>
        <td className="font-medium">{v.voucherCode}</td>
        <td>{v.supplierName}</td>
        <td>{d(v.importDate)}</td>
        <td>{v.totalQuantity}</td>
        <td>{vnd(Number(v.totalAmount))}</td>
        <td>
          <Badge tone={tone(v.status)}>{DOC_STATUS[v.status] ?? v.status}</Badge>
        </td>
        <td className="space-x-1 whitespace-nowrap">
          <Mini onClick={() => setOpen(!open)}>Chi tiết</Mini>
          {v.status === 'CONFIRMED' && (
            <Mini tone="text-red-600" onClick={returnGoods}>
              Trả hàng NCC
            </Mini>
          )}
          {v.status === 'DRAFT' && (
            <>
              <Mini tone="text-green-700" onClick={confirmReceive}>
                Xác nhận nhập
              </Mini>
              <Mini tone="text-red-600" onClick={() => act.mutate({ path: `/api/import-vouchers/${v.voucherId}/cancel` })}>
                Hủy
              </Mini>
            </>
          )}
        </td>
      </tr>
      {open && data && (
        <tr>
          <td colSpan={7} className="bg-stone-50 text-xs">
            {data.details.map((x) => (
              <p key={x.detailId}>
                {x.title} · {x.sku ?? x.isbn} · {x.quantity} × {vnd(Number(x.unitCost))}
                {x.lotCode ? ` · lô ${x.lotCode}` : ''}
                {x.expiryDate ? ` · HSD ${x.expiryDate}` : ''}
              </p>
            ))}
          </td>
        </tr>
      )}
    </>
  );
}

export default function AdminPurchasing() {
  const [tab, setTab] = useState<'voucher' | 'po'>('voucher');
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState('');
  const [vf, setVf] = useState({ q: '', supplierId: '', status: '', from: '', to: '' });
  const [pf, setPf] = useState({ supplierId: '', status: '' });
  const po = usePaged<PO>('po', '/api/purchase-orders', pf);
  const vo = usePaged<Voucher>('vouchers', '/api/import-vouchers', vf);
  const setV = (patch: Partial<typeof vf>) => {
    setVf({ ...vf, ...patch });
    vo.setPage(1);
  };
  const setP = (patch: Partial<typeof pf>) => {
    setPf({ ...pf, ...patch });
    po.setPage(1);
  };
  const act = useAct(['po', 'vouchers', 'voucher']);
  return (
    <>
      <Head title="Nhập hàng">
        <Select
          value={tab}
          onChange={(v) => {
            setTab(v as 'voucher' | 'po');
            setAdding(false);
          }}
          options={[
            ['voucher', 'Phiếu nhập kho'],
            ['po', 'Đặt hàng NCC'],
          ]}
        />
        <Mini onClick={() => setAdding(!adding)}>+ {tab === 'po' ? 'Đặt hàng' : 'Phiếu nhập'}</Mini>
      </Head>
      <Err error={act.error} />
      {notice && <p className="mb-3 rounded bg-amber-50 px-3 py-2 text-sm text-amber-800">{notice}</p>}
      {adding && (
        <Create
          kind={tab}
          onDone={(r) => {
            setAdding(false);
            const links = (r as { newSupplierLinks?: { title: string }[] }).newSupplierLinks;
            setNotice(links?.length ? `Đã nhập kho. NCC này lần đầu cung cấp: ${links.map((x) => x.title).join(', ')} (đã tự thêm vào danh mục NCC).` : '');
          }}
        />
      )}
      {tab === 'voucher' ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <input
            value={vf.q}
            onChange={(e) => setV({ q: e.target.value })}
            placeholder="Mã phiếu, NCC, SKU, ISBN, tên sách…"
            className="rounded border px-2 py-1 text-sm"
          />
          <AllSuppliersSelect value={vf.supplierId} onChange={(v) => setV({ supplierId: v })} />
          <Select value={vf.status} onChange={(v) => setV({ status: v })} options={VOUCHER_STATUSES} />
          <Range from={vf.from} to={vf.to} set={(from, to) => setV({ from, to })} />
        </div>
      ) : (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <AllSuppliersSelect value={pf.supplierId} onChange={(v) => setP({ supplierId: v })} />
          <Select value={pf.status} onChange={(v) => setP({ status: v })} options={PO_STATUSES} />
        </div>
      )}
      {tab === 'voucher' ? (
        <List r={vo}>
          {(items) => (
            <Table head={['Mã', 'NCC', 'Ngày nhập', 'SL', 'Tổng', 'Trạng thái', '']}>
              {items.map((v) => (
                <VoucherRow key={v.voucherId} v={v} act={act} />
              ))}
            </Table>
          )}
        </List>
      ) : (
        <List r={po}>
          {(items) => (
            <Table head={['Mã', 'NCC', 'Tạo lúc', 'Trạng thái', '']}>
              {items.map((p) => (
                <tr key={p.purchaseOrderId}>
                  <td className="font-medium">{p.poCode}</td>
                  <td>{p.supplierName}</td>
                  <td>{d(p.createdAt)}</td>
                  <td>
                    <Badge tone={tone(p.status)}>{DOC_STATUS[p.status] ?? p.status}</Badge>
                  </td>
                  <td>
                    {['OPEN', 'PARTIALLY_RECEIVED'].includes(p.status) && (
                      <Mini tone="text-red-600" onClick={() => act.mutate({ path: `/api/purchase-orders/${p.purchaseOrderId}/cancel` })}>
                        Hủy
                      </Mini>
                    )}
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
