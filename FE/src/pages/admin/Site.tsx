import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api';
import { ActionDialog } from './screen/ActionDialog';
import type { Action } from './screen/screens';

const FIELDS = [
  ['sellerName', 'Tên pháp nhân'],
  ['taxCode', 'Mã số thuế'],
  ['businessAddress', 'Địa chỉ kinh doanh'],
  ['phone', 'SĐT'],
  ['email', 'Email'],
  ['businessLicense', 'Giấy phép kinh doanh'],
  ['tradeNoticeUrl', 'Link thông báo Bộ Công Thương'],
  ['complaintEmail', 'Email khiếu nại'],
  ['complaintPhone', 'SĐT khiếu nại'],
  ['complaintResponseDays', 'Số ngày phản hồi khiếu nại'],
] as const;

const action: Action = {
  label: 'Sửa thông tin người bán',
  path: '/api/admin/content/site',
  method: 'PUT',
  prefill: true,
  fields: FIELDS.map(([name, label]) => ({ name, label, type: name === 'complaintResponseDays' ? 'number' : 'text' })),
};

export default function Site() {
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ['/api/content/site'], queryFn: () => api<Record<string, string | number | null>>('/api/content/site') });
  return (
    <div className="screen space-y-3">
      <h1 className="text-xl font-bold">Thông tin người bán</h1>
      <dl className="kv">
        {FIELDS.map(([k, label]) => (
          <div key={k}>
            <dt>{label}</dt>
            <dd>{data?.[k] ?? '—'}</dd>
          </div>
        ))}
      </dl>
      <button onClick={() => setOpen(true)}>Chỉnh sửa</button>
      {open && <ActionDialog action={action} row={data ?? {}} endpoint="/api/content/site" onClose={() => setOpen(false)} />}
    </div>
  );
}
