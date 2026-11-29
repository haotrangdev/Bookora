import { useState } from 'react';
import { vi } from '../../../labels';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, upload, type Paged } from '../../../api';
import type { Action } from './screens';
import type { Row } from './types';

type Props = { action: Action; row: Row; endpoint: string; onClose: () => void };

const VN = 7 * 3600_000;
const toLocalVN = (v: unknown) => (typeof v === 'string' && v ? new Date(new Date(v).getTime() + VN).toISOString().slice(0, 16) : '');
const fromLocalVN = (v: string) => `${v.length === 16 ? `${v}:00` : v}+07:00`;

type EditionHit = { editionId: string; title: string; isbn: string };
function ImageField({ value, onChange, required }: { value: string; onChange: (v: string) => void; required?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const pick = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    setErr('');
    try {
      onChange((await upload<{ url: string }>('/api/admin/content/banners/image', 'image', file)).url);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => pick(e.target.files?.[0])} />
      <input type="text" required={required} value={value} placeholder="hoặc dán URL ảnh" onChange={(e) => onChange(e.target.value)} />
      {busy && <small>Đang tải lên...</small>}
      {err && <small className="err">{err}</small>}
      {value && <img src={value} alt="" style={{ maxWidth: '100%', maxHeight: 120, objectFit: 'contain' }} />}
    </>
  );
}

function CategoryField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { data } = useQuery({ queryKey: ['categories'], queryFn: () => api<{ categoryId: string; name: string }[]>('/api/categories') });
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">— danh mục gốc —</option>
      {data?.map((c) => (
        <option key={c.categoryId} value={c.categoryId}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

function EditionField({ value, onChange, required }: { value: string; onChange: (v: string) => void; required?: boolean }) {
  const [q, setQ] = useState('');
  const { data } = useQuery({
    queryKey: ['edition-pick', q],
    enabled: q.trim().length >= 2,
    queryFn: () => api<Paged<EditionHit>>('/api/inventory', { params: { q: q.trim() } }),
  });
  const picked = useQuery({
    queryKey: ['edition-pick-id', value],
    enabled: !!value,
    staleTime: Infinity,
    queryFn: async () => (await api<Paged<EditionHit>>('/api/inventory', { params: { q: value } })).items.find((i) => i.editionId === value) ?? null,
  });
  return (
    <div>
      {value && (
        <p className="selected">
          ✓ {picked.data ? `${picked.data.title} (${picked.data.isbn})` : value}{' '}
          <button type="button" onClick={() => onChange('')}>
            Bỏ chọn
          </button>
        </p>
      )}
      <input type="text" required={required && !value} placeholder="Gõ tên sách hoặc ISBN để tìm…" value={q} onChange={(e) => setQ(e.target.value)} />
      {q.trim().length >= 2 && (
        <ul className="picklist">
          {data?.items.length === 0 && <li>Không có kết quả (cần quyền xem kho; hoặc dán UUID bên dưới)</li>}
          {data?.items.slice(0, 8).map((i) => (
            <li key={i.editionId}>
              <button
                type="button"
                onClick={() => {
                  onChange(i.editionId);
                  setQ('');
                }}
              >
                {i.title} <small>{i.isbn}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
      <input type="text" placeholder="hoặc dán ID ấn bản (UUID)" value={value} onChange={(e) => onChange(e.target.value.trim())} />
    </div>
  );
}

const blank = (t?: string) => (t === 'checkbox' ? false : '');
const initial = (a: Action, row: Row) =>
  Object.fromEntries(
    (a.fields ?? []).map((f) => [
      f.name,
      a.prefill ? (f.type === 'datetime' ? toLocalVN(row[f.name]) : (row[f.name] ?? blank(f.type))) : (f.initial ?? blank(f.type)),
    ]),
  );

export function ActionDialog({ action, row, endpoint, onClose }: Props) {
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, string | boolean | number>>(initial(action, row));
  const mutation = useMutation({
    mutationFn: () => {
      const path = action.path.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(row[k]));
      const type = (k: string) => action.fields?.find((f) => f.name === k)?.type;
      const nullable = (k: string) => !!action.fields?.find((f) => f.name === k)?.nullable;
      const body = Object.fromEntries(
        Object.entries(values)
          .filter(([k, v]) => v !== '' || nullable(k))
          .map(([k, v]) => [k, v === '' ? null : type(k) === 'number' ? Number(v) : type(k) === 'datetime' ? fromLocalVN(String(v)) : v]),
      );
      const method = action.method ?? 'POST';
      return api(path, { method, body: method === 'DELETE' ? undefined : body });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [endpoint] });
      onClose();
    },
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    mutation.mutate();
  };
  return (
    <div className="overlay" onClick={onClose}>
      <form className="dialog" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3>{action.label}</h3>
        {action.confirm && <p>{action.confirm}</p>}
        {action.fields?.map((f) => (
          <label key={f.name}>
            {f.type === 'checkbox' ? (
              <input type="checkbox" checked={!!values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.checked })} />
            ) : null}
            {f.label}
            {f.type === 'textarea' ? (
              <textarea required={f.required} value={String(values[f.name])} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
            ) : f.type === 'select' ? (
              <select required={f.required} value={String(values[f.name])} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}>
                <option value="" />
                {f.options?.map((o) => (
                  <option key={o} value={o}>
                    {vi(o)}
                  </option>
                ))}
              </select>
            ) : f.type === 'image' ? (
              <ImageField required={f.required} value={String(values[f.name])} onChange={(v) => setValues({ ...values, [f.name]: v })} />
            ) : f.type === 'category' ? (
              <CategoryField value={String(values[f.name])} onChange={(v) => setValues({ ...values, [f.name]: v })} />
            ) : f.type === 'edition' ? (
              <EditionField required={f.required} value={String(values[f.name])} onChange={(v) => setValues({ ...values, [f.name]: v })} />
            ) : f.type === 'checkbox' ? null : (
              <input
                type={f.type === 'number' ? 'number' : f.type === 'datetime' ? 'datetime-local' : 'text'}
                required={f.required}
                value={String(values[f.name])}
                onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
              />
            )}
          </label>
        ))}
        {mutation.error && <p className="err">{mutation.error.message}</p>}
        <div className="pager">
          <button type="submit" disabled={mutation.isPending} className={action.danger ? 'danger' : ''}>
            {mutation.isPending ? 'Đang xử lý...' : 'Xác nhận'}
          </button>
          <button type="button" onClick={onClose}>
            Đóng
          </button>
        </div>
      </form>
    </div>
  );
}
