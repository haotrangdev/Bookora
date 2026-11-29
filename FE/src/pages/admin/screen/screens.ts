import type { Action, Screen } from './types';
import { base } from './base';
import { cruds, GIFT_FIELDS } from './catalog';

export type * from './types';

const actions: Record<string, Action[]> = {
  ...Object.fromEntries(Object.entries(cruds).map(([k, v]) => [k, v.actions])),
  refunds: [
    {
      label: 'Đã chuyển khoản',
      path: '/api/admin/refunds/{refundId}/complete',
      when: { status: ['AWAITING_TRANSFER'] },
      fields: [
        { name: 'bankTxnRef', label: 'Mã giao dịch ngân hàng', required: true },
        { name: 'note', label: 'Ghi chú' },
      ],
    },
  ],
  'supplier-returns': [
    {
      label: 'Xác nhận',
      path: '/api/supplier-returns/{returnId}/confirm',
      perm: 'inventory.write',
      when: { status: ['DRAFT'] },
      confirm: 'Xác nhận trả hàng NCC? Tồn kho và công nợ sẽ được trừ ngay.',
    },
    {
      label: 'Hủy',
      path: '/api/supplier-returns/{returnId}/cancel',
      perm: 'inventory.write',
      when: { status: ['DRAFT'] },
      danger: true,
      fields: [{ name: 'reason', label: 'Lý do hủy (tối thiểu 3 ký tự)', required: true }],
    },
    {
      label: 'NCC hoàn tiền',
      path: '/api/supplier-returns/{returnId}/refunds',
      perm: 'supplier.pay',
      when: { status: ['CONFIRMED'] },
      fields: [
        { name: 'amount', label: 'Số tiền NCC đã hoàn', type: 'number', required: true },
        { name: 'note', label: 'Ghi chú' },
      ],
    },
  ],
  'customer-groups': [
    {
      label: 'Sửa',
      path: '/api/admin/customer-groups/{groupCode}',
      method: 'PATCH',
      prefill: true,
      fields: [
        { name: 'name', label: 'Tên nhóm', required: true },
        { name: 'discountPercent', label: 'Giảm giá (%)', type: 'number', required: true },
        { name: 'status', label: 'Trạng thái', type: 'select', options: ['ACTIVE', 'INACTIVE'] },
      ],
    },
  ],
  gifts: [
    {
      label: 'Sửa',
      path: '/api/admin/gifts/{giftRuleId}',
      method: 'PATCH',
      prefill: true,
      fields: [...GIFT_FIELDS, { name: 'status', label: 'Trạng thái', type: 'select', options: ['ACTIVE', 'INACTIVE'] }],
    },
  ],
  customers: [
    {
      label: 'Gán nhóm',
      path: '/api/admin/customer-groups/customers/{customerId}',
      method: 'PUT',
      perm: 'marketing.manage',
      fields: [{ name: 'groupCode', label: 'Mã nhóm (để trống = gỡ khỏi nhóm)', nullable: true }],
    },
  ],
  returns: [
    { label: 'Duyệt', path: '/api/staff/returns/{returnId}/approve', when: { status: ['PENDING'] }, confirm: 'Duyệt yêu cầu đổi trả này?' },
    {
      label: 'Từ chối',
      path: '/api/staff/returns/{returnId}/reject',
      when: { status: ['PENDING'] },
      danger: true,
      fields: [{ name: 'note', label: 'Lý do từ chối', type: 'textarea', required: true }],
    },
  ],
  support: [
    {
      label: 'Trả lời',
      path: '/api/staff/support/{ticketId}/reply',
      when: { status: ['OPEN', 'IN_PROGRESS'] },
      fields: [
        { name: 'reply', label: 'Nội dung trả lời', type: 'textarea', required: true },
        { name: 'close', label: 'Đóng yêu cầu sau khi trả lời', type: 'checkbox', initial: true },
      ],
    },
  ],
  exceptions: [
    {
      label: 'Giải quyết',
      path: '/api/admin/exceptions/{exceptionId}/resolve',
      when: { status: ['OPEN', 'IN_PROGRESS'] },
      fields: [{ name: 'resolution', label: 'Cách giải quyết', type: 'textarea', required: true }],
    },
  ],
  vouchers: [
    {
      label: 'Hủy',
      path: '/api/import-vouchers/{voucherId}/cancel',
      perm: 'inventory.write',
      when: { status: ['DRAFT'] },
      danger: true,
      fields: [{ name: 'reason', label: 'Lý do hủy' }],
    },
  ],
  quotations: [
    { label: 'Gửi', path: '/api/staff/quotations/{quotationId}/send', when: { status: ['DRAFT'] }, confirm: 'Gửi báo giá này cho khách qua email?' },
    { label: 'Hủy', path: '/api/staff/quotations/{quotationId}/cancel', when: { status: ['DRAFT', 'SENT'] }, danger: true, confirm: 'Hủy báo giá này?' },
  ],
};

const FILTER_COLUMNS: Record<string, string[]> = {
  status: ['status', 'orderStatus'],
  paymentStatus: ['paymentStatus'],
  risk: ['riskFlag'],
  overdue: ['overdue'],
};

export const screens: Screen[] = base.map((s) => {
  const columns = s.columns.map((c) => ({ ...c }));
  const attached = new Set<string>();
  for (const f of s.filters ?? []) {
    if (f.type === 'date') continue;
    const col = columns.find((c) => !c.filter && FILTER_COLUMNS[f.name]?.includes(c.key));
    if (col) {
      col.filter = f.name;
      attached.add(f.name);
    }
  }
  return {
    ...s,
    columns,
    filters: s.filters?.filter((f) => !attached.has(f.name)),
    columnFilters: s.filters?.filter((f) => attached.has(f.name)),
    actions: actions[s.id],
    create: s.id in cruds ? cruds[s.id as keyof typeof cruds].create : s.create,
  };
});
