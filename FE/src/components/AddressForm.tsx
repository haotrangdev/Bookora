import { FormEvent, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../api';
import type { Address, DraftAddress } from '../types';

type Place = { id: string; name: string };
const useGeo = (path: string | null, key: string, id: string, label: string) =>
  useQuery({
    queryKey: ['geo', path],
    enabled: !!path,
    queryFn: async () => (await api<{ items: Record<string, string>[] }>(path!)).items.map((r): Place => ({ id: String(r[id]), name: r[label] ?? r[key] })),
  });

const input = 'w-full rounded border px-3 py-2 text-sm';

type Props = {
  onCreated?: (a: Address) => void;
  initial?: Address;
  onDraft?: (a: DraftAddress) => void;
  onCancel?: () => void;
  submitLabel?: string;
  defaults?: { receiverName?: string; phone?: string };
};

export default function AddressForm({ onCreated, initial, onDraft, onCancel, submitLabel, defaults }: Props) {
  const [province, setProvince] = useState(initial?.ghnProvinceId ? String(initial.ghnProvinceId) : '');
  const [district, setDistrict] = useState(initial?.ghnDistrictId ? String(initial.ghnDistrictId) : '');
  const [ward, setWard] = useState(initial?.ghnWardCode ?? '');
  const [isDefault, setDefault] = useState(false);
  const provinces = useGeo('/api/geo/provinces', 'name', 'provinceId', 'name');
  const districts = useGeo(province ? `/api/geo/provinces/${province}/districts` : null, 'name', 'districtId', 'name');
  const wards = useGeo(district ? `/api/geo/districts/${district}/wards` : null, 'name', 'wardCode', 'name');
  const save = useMutation({
    mutationFn: (body: unknown) =>
      initial ? api<Address>(`/api/addresses/${initial.addressId}`, { method: 'PATCH', body }) : api<Address>('/api/addresses', { method: 'POST', body }),
    onSuccess: (a) => onCreated?.(a),
  });

  const nameOf = (list: Place[] | undefined, id: string) => list?.find((p) => p.id === id)?.name ?? '';

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const base = {
      receiverName: String(f.get('receiverName')),
      phone: String(f.get('phone')),
      detail: String(f.get('detail')),
      ghnProvinceId: Number(province),
      ghnDistrictId: Number(district),
      ghnWardCode: ward,
    };
    if (onDraft) {
      onDraft({
        ...base,
        label: [base.detail, nameOf(wards.data, ward), nameOf(districts.data, district), nameOf(provinces.data, province)].filter(Boolean).join(', '),
      });
      return;
    }
    save.mutate(isDefault ? { ...base, isDefault: true } : base);
  };

  const select = (value: string, set: (v: string) => void, list: Place[] | undefined, label: string, reset?: () => void) => (
    <select
      required
      value={value}
      onChange={(e) => {
        set(e.target.value);
        reset?.();
      }}
      className={input}
    >
      <option value="">{label}</option>
      {list?.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );

  return (
    <form onSubmit={submit} className="grid gap-2 rounded border bg-white p-4 sm:grid-cols-2">
      <input name="receiverName" required defaultValue={initial?.receiverName ?? defaults?.receiverName} placeholder="Họ tên người nhận" className={input} />
      <input name="phone" required defaultValue={initial?.phone ?? defaults?.phone} placeholder="Số điện thoại" className={input} />
      {select(province, setProvince, provinces.data, 'Tỉnh / Thành phố', () => (setDistrict(''), setWard('')))}
      {select(district, setDistrict, districts.data, 'Quận / Huyện', () => setWard(''))}
      {select(ward, setWard, wards.data, 'Phường / Xã')}
      <input name="detail" required defaultValue={initial?.detail} placeholder="Số nhà, tên đường" className={input} />
      {!onDraft && !initial && (
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={isDefault} onChange={(e) => setDefault(e.target.checked)} />
          Đặt làm địa chỉ mặc định
        </label>
      )}
      {save.error && <p className="text-sm text-red-600 sm:col-span-2">{save.error.message}</p>}
      <div className="flex gap-2 sm:col-span-2">
        <button disabled={save.isPending} className="rounded bg-amber-700 px-4 py-2 text-white disabled:opacity-40">
          {submitLabel ?? (initial ? 'Cập nhật địa chỉ' : onDraft ? 'Dùng địa chỉ này' : 'Lưu địa chỉ')}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className="rounded border px-4 py-2">
            Hủy
          </button>
        )}
      </div>
    </form>
  );
}
