import { FormEvent, ReactNode, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LineEditor, type Line } from '../../components/LineEditor';
import { api } from '../../api';
import { dt, vnd } from '../../format';
import type { Paged } from '../../types';
import type { Row as Data } from './screen/types';
import { useDialogs } from '../../components/Dialogs';

const PHASES: Record<string, string> = { RUNNING: 'Đang chạy', SCHEDULED: 'Sắp diễn ra', ENDED: 'Đã kết thúc', PAUSED: 'Tạm dừng', USED_UP: 'Hết lượt' };
const inp = 'rounded border px-2 py-1 text-sm';
const iso = (v: FormDataEntryValue | null) => new Date(String(v)).toISOString();
const num = (v: FormDataEntryValue | null) => (v ? Number(v) : null);
const local = (d?: string) => (d ? new Date(new Date(d).getTime() - new Date(d).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

type Init = Data;
type Row = { id: string; title: ReactNode; detail: string; start: string; end: string; phase: string; status: string; init: Init };

function Label({ text, children }: { text: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-stone-500">
      {text}
      {children}
    </label>
  );
}

function Manager({
  title,
  path,
  rows,
  form,
  toBody,
}: {
  title: string;
  path: string;
  rows: (d: Paged<Data>) => Row[];
  form: (v: Init, editing: boolean) => ReactNode;
  toBody: (f: FormData, editing: boolean) => object;
}) {
  const { confirm } = useDialogs();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [page, setPage] = useState(1);
  const list = useQuery({ queryKey: ['admin-marketing', path, page], queryFn: () => api<Paged<Data>>(`${path}?page=${page}`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-marketing', path] });
  const save = useMutation({
    mutationFn: (body: object) => (editing ? api(`${path}/${editing.id}`, { method: 'PATCH', body }) : api(path, { method: 'POST', body })),
    onSuccess: () => {
      setOpen(false);
      setEditing(null);
      refresh();
    },
  });
  const toggle = useMutation({
    mutationFn: (r: Row) => api(`${path}/${r.id}`, { method: 'PATCH', body: { status: r.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' } }),
    onSuccess: refresh,
  });
  const remove = useMutation({ mutationFn: (id: string) => api(`${path}/${id}`, { method: 'DELETE' }), onSuccess: refresh });
  const error = save.error ?? toggle.error ?? remove.error ?? list.error;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    save.mutate(toBody(new FormData(e.currentTarget), !!editing));
  };
  const edit = (r: Row | null) => {
    save.reset();
    setEditing(r);
    setOpen(r ? true : !open);
  };

  return (
    <>
      <div className="mb-4 flex items-center gap-3">
        <h1 className="text-xl font-bold">{title}</h1>
        <button onClick={() => edit(null)} className="rounded bg-amber-700 px-3 py-1 text-sm text-white">
          {open ? 'Đóng' : '+ Tạo mới'}
        </button>
      </div>
      {open && (
        <form key={editing?.id ?? 'new'} onSubmit={submit} className="mb-4 grid gap-3 rounded-lg border bg-white p-4 sm:grid-cols-3">
          {form(editing?.init ?? {}, !!editing)}
          <button disabled={save.isPending} className="rounded bg-amber-700 px-3 py-1 text-sm text-white sm:col-span-3">
            {editing ? 'Cập nhật' : 'Lưu'}
          </button>
        </form>
      )}
      {error && <p className="mb-2 text-sm text-red-600">{error.message}</p>}
      {list.data?.items.length === 0 && <p className="text-stone-500">Chưa có dữ liệu.</p>}
      <div className="space-y-2">
        {list.data &&
          rows(list.data).map((r) => (
            <div key={r.id} className="flex items-center gap-3 rounded-lg border bg-white p-3 text-sm">
              <div className="flex-1">
                <b>{r.title}</b>
                <span className="ml-2 rounded bg-stone-100 px-1.5 text-xs">{PHASES[r.phase] ?? r.phase}</span>
                <p className="text-stone-500">{r.detail}</p>
                <p className="text-xs text-stone-400">
                  {dt(r.start)} → {dt(r.end)}
                </p>
              </div>
              <button onClick={() => edit(r)} className="rounded border px-2 py-1 text-xs">
                Sửa
              </button>
              {r.phase !== 'ENDED' && (
                <button onClick={() => toggle.mutate(r)} className="rounded border px-2 py-1 text-xs">
                  {r.status === 'ACTIVE' ? 'Tạm dừng' : 'Bật lại'}
                </button>
              )}
              <button
                onClick={async () => (await confirm('Xóa mục này?', { danger: true })) && remove.mutate(r.id)}
                className="rounded border px-2 py-1 text-xs text-red-600"
              >
                Xóa
              </button>
            </div>
          ))}
      </div>
      {list.data && list.data.totalPages > 1 && (
        <div className="mt-4 flex items-center gap-3 text-sm">
          <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded border px-2 py-1 disabled:opacity-40">
            Trước
          </button>
          {page}/{list.data.totalPages}
          <button disabled={page >= list.data.totalPages} onClick={() => setPage(page + 1)} className="rounded border px-2 py-1 disabled:opacity-40">
            Sau
          </button>
        </div>
      )}
    </>
  );
}

const TypeFields = ({ v }: { v: Init }) => (
  <>
    <Label text="Kiểu giảm">
      <select name="type" defaultValue={v.type} className={inp}>
        <option value="PERCENT">Phần trăm (%)</option>
        <option value="FIXED">Số tiền (₫)</option>
      </select>
    </Label>
    <Label text="Giá trị giảm">
      <input name="value" type="number" step="any" min={1} required defaultValue={v.value} className={inp} />
    </Label>
    <span />
    <Label text="Bắt đầu">
      <input name="startAt" type="datetime-local" required defaultValue={local(v.startAt)} className={inp} />
    </Label>
    <Label text="Kết thúc">
      <input name="endAt" type="datetime-local" required defaultValue={local(v.endAt)} className={inp} />
    </Label>
  </>
);

const limitFields = [
  ['minOrderValue', 'Đơn tối thiểu (₫)'],
  ['maxDiscount', 'Giảm tối đa (₫)'],
  ['totalUsageLimit', 'Tổng lượt dùng'],
  ['perCustomerLimit', 'Lượt/khách'],
] as const;

export function AdminDiscounts() {
  return (
    <Manager
      title="Mã giảm giá"
      path="/api/admin/discount-codes"
      rows={(d) =>
        d.items.map((c) => ({
          id: c.discountCodeId,
          title: c.code,
          detail: [
            c.type === 'PERCENT' ? `Giảm ${c.value}%` : `Giảm ${vnd(c.value)}`,
            c.minOrderValue && `đơn từ ${vnd(c.minOrderValue)}`,
            c.maxDiscount && `tối đa ${vnd(c.maxDiscount)}`,
            `đã dùng ${c.usedCount}${c.totalUsageLimit ? `/${c.totalUsageLimit}` : ''}`,
            c.excludeOnSale && 'không áp dụng sách đang KM',
          ]
            .filter(Boolean)
            .join(' · '),
          start: c.startAt,
          end: c.endAt,
          phase: c.phase,
          status: c.status,
          init: c,
        }))
      }
      toBody={(f, editing) => ({
        ...(editing ? {} : { code: f.get('code') }),
        type: f.get('type'),
        value: Number(f.get('value')),
        ...Object.fromEntries(limitFields.map(([k]) => [k, num(f.get(k))])),
        excludeOnSale: f.get('excludeOnSale') === 'on',
        startAt: iso(f.get('startAt')),
        endAt: iso(f.get('endAt')),
      })}
      form={(v, editing) => (
        <>
          <Label text="Mã (chữ, số, - _)">
            <input name="code" required minLength={4} maxLength={30} defaultValue={v.code} disabled={editing} className={`${inp} uppercase`} />
          </Label>
          <TypeFields v={v} />
          {limitFields.map(([k, label]) => (
            <Label key={k} text={label}>
              <input name={k} type="number" min={1} defaultValue={v[k] ?? undefined} className={inp} />
            </Label>
          ))}
          <label className="flex items-center gap-2 self-end text-sm">
            <input name="excludeOnSale" type="checkbox" defaultChecked={v.excludeOnSale} /> Không áp dụng cho sách đang khuyến mãi
          </label>
        </>
      )}
    />
  );
}

export function AdminPromotions() {
  const [scope, setScope] = useState('ISBN_LIST');
  const [picked, setPicked] = useState<Line[]>([]);
  const { data: categories } = useQuery({
    queryKey: ['categories'],
    queryFn: () => api<{ categoryId: string; name: string }[]>('/api/categories'),
  });
  return (
    <Manager
      title="Khuyến mãi"
      path="/api/admin/promotions"
      rows={(d) =>
        d.items.map((p) => ({
          id: p.promotionId,
          title: p.name,
          detail: `${p.discountType === 'PERCENT' ? `Giảm ${p.discountValue}%` : `Giảm ${vnd(p.discountValue)}`} · ${p.targetCount} đối tượng (${p.scopeType}) · áp dụng ${p.appliedEditions} ấn bản`,
          start: p.startAt,
          end: p.endAt,
          phase: p.phase,
          status: p.status,
          init: { ...p, type: p.discountType, value: p.discountValue },
        }))
      }
      toBody={(f, editing) => ({
        name: f.get('name'),
        discountType: f.get('type'),
        discountValue: Number(f.get('value')),
        startAt: iso(f.get('startAt')),
        endAt: iso(f.get('endAt')),
        ...(editing
          ? {}
          : {
              scopeType: scope,
              targets: scope === 'CATEGORY' ? f.getAll('categories') : picked.map((l) => l.isbn),
              allowBelowCost: false,
            }),
      })}
      form={(v, editing) => (
        <>
          <Label text="Tên chiến dịch">
            <input name="name" required maxLength={150} defaultValue={v.name} className={inp} />
          </Label>
          <TypeFields v={v} />
          {editing ? (
            <p className="text-xs text-stone-500 sm:col-span-3">Đối tượng áp dụng không sửa được; muốn đổi hãy tạo chiến dịch mới.</p>
          ) : (
            <>
              <Label text="Áp dụng theo">
                <select value={scope} onChange={(e) => setScope(e.target.value)} className={inp}>
                  <option value="ISBN_LIST">Danh sách ISBN</option>
                  <option value="CATEGORY">Danh mục</option>
                </select>
              </Label>
              {scope === 'ISBN_LIST' ? (
                <div className="sm:col-span-3">
                  <span className="mb-1 block text-sm text-stone-600">Sách áp dụng</span>
                  <LineEditor lines={picked} onChange={setPicked} cols={{ noQty: true }} />
                </div>
              ) : (
                <Label text="Danh mục (giữ Ctrl để chọn nhiều)">
                  <select name="categories" multiple required size={6} className={inp}>
                    {categories?.map((c) => (
                      <option key={c.categoryId} value={c.categoryId}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </Label>
              )}
            </>
          )}
        </>
      )}
    />
  );
}
