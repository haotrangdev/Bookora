import type { Col, Filter, Field, Action, Screen } from './types';

export const dates: Filter[] = [
  { name: 'from', type: 'date' },
  { name: 'to', type: 'date' },
];

const name: Field = { name: 'name', label: 'Tên', required: true };
const crud = (path: string, id: string, fields: Field[]): { create: Action; actions: Action[] } => ({
  create: { label: 'Thêm mới', path, method: 'POST', fields },
  actions: [
    { label: 'Sửa', path: `${path}/{${id}}`, method: 'PATCH', prefill: true, fields },
    { label: 'Xóa', path: `${path}/{${id}}`, method: 'DELETE', danger: true, confirm: 'Xóa mục này?' },
  ],
});
const FIELDS = {
  authors: [name, { name: 'biography', label: 'Tiểu sử', type: 'textarea' }] as Field[],
  publishers: [name, { name: 'address', label: 'Địa chỉ' }, { name: 'phone', label: 'SĐT' }] as Field[],
  categories: [
    name,
    { name: 'description', label: 'Mô tả' },
    { name: 'parentId', label: 'Danh mục cha (bỏ trống = danh mục gốc)', type: 'category' },
  ] as Field[],
  series: [name] as Field[],
  pages: [
    { name: 'slug', label: 'Slug (chữ thường, số, gạch ngang)', required: true },
    { name: 'title', label: 'Tiêu đề', required: true },
    { name: 'kind', label: 'Loại', type: 'select', options: ['POLICY', 'FAQ', 'INFO'] },
    { name: 'body', label: 'Nội dung (Markdown)', type: 'textarea', required: true },
    { name: 'sortOrder', label: 'Thứ tự', type: 'number' },
    { name: 'isPublished', label: 'Xuất bản', type: 'checkbox' },
  ] as Field[],
  banners: [
    { name: 'title', label: 'Tiêu đề', required: true },
    { name: 'imageUrl', label: 'Ảnh banner (tải lên hoặc dán URL)', type: 'image', required: true },
    { name: 'linkUrl', label: 'URL liên kết' },
    { name: 'position', label: 'Vị trí', type: 'select', options: ['HOME_HERO', 'HOME_STRIP'] },
    { name: 'sortOrder', label: 'Thứ tự', type: 'number' },
    { name: 'isActive', label: 'Đang bật', type: 'checkbox' },
  ] as Field[],
};
export const GIFT_FIELDS: Field[] = [
  { name: 'name', label: 'Tên chương trình', required: true },
  { name: 'giftEditionId', label: 'Sách tặng (sách giấy)', type: 'edition', required: true },
  { name: 'giftQty', label: 'Số cuốn tặng', type: 'number', initial: 1 },
  { name: 'triggerEditionId', label: 'Sách điều kiện (bỏ trống = chỉ xét giá trị đơn)', type: 'edition' },
  { name: 'triggerQty', label: 'Số cuốn điều kiện', type: 'number', initial: 1 },
  { name: 'minSubtotal', label: 'Giá trị đơn tối thiểu (₫)', type: 'number', initial: 0 },
  { name: 'maxGifts', label: 'Tổng số quà tối đa (để trống = không giới hạn)', type: 'number' },
  { name: 'startAt', label: 'Bắt đầu (giờ Việt Nam)', type: 'datetime' },
  { name: 'endAt', label: 'Kết thúc (giờ Việt Nam)', type: 'datetime' },
];
export const cruds = {
  authors: crud('/api/admin/authors', 'authorId', FIELDS.authors),
  publishers: crud('/api/admin/publishers', 'publisherId', FIELDS.publishers),
  categories: crud('/api/admin/categories', 'categoryId', FIELDS.categories),
  series: crud('/api/admin/series', 'seriesId', FIELDS.series),
  'content-pages': crud('/api/admin/content/pages', 'pageId', FIELDS.pages),
  'content-banners': crud('/api/admin/content/banners', 'bannerId', FIELDS.banners),
};
const taxonomy = (id: keyof typeof cruds, label: string, columns: Col[]): Screen => ({
  id,
  group: 'Danh mục',
  perm: 'catalog.manage',
  label,
  endpoint: `/api/admin/${id}`,
  columns,
});

export const extra: Screen[] = [
  taxonomy('authors', 'Tác giả', [
    { key: 'name', header: 'Tên' },
    { key: 'biography', header: 'Tiểu sử' },
  ]),
  taxonomy('publishers', 'Nhà xuất bản', [
    { key: 'name', header: 'Tên' },
    { key: 'address', header: 'Địa chỉ' },
    { key: 'phone', header: 'SĐT' },
  ]),
  taxonomy('categories', 'Danh mục sách', [
    { key: 'name', header: 'Tên' },
    { key: 'description', header: 'Mô tả' },
    { key: 'parentId', header: 'Danh mục cha' },
  ]),
  taxonomy('series', 'Bộ sách', [{ key: 'name', header: 'Tên' }]),
  {
    id: 'customer-groups',
    group: 'Marketing',
    idKey: 'groupCode',
    perm: 'marketing.manage',
    label: 'Nhóm khách hàng',
    endpoint: '/api/admin/customer-groups',
    search: false,
    create: {
      label: 'Thêm nhóm',
      path: '/api/admin/customer-groups',
      method: 'POST',
      fields: [
        { name: 'groupCode', label: 'Mã nhóm (chữ hoa, số, gạch dưới, 2–20 ký tự)', required: true },
        { name: 'name', label: 'Tên nhóm', required: true },
        { name: 'discountPercent', label: 'Giảm giá (%) 0.01–99', type: 'number', required: true },
      ],
    },
    columns: [
      { key: 'groupCode', header: 'Mã nhóm' },
      { key: 'name', header: 'Tên nhóm' },
      { key: 'discountPercent', header: 'Giảm (%)' },
      { key: 'customerCount', header: 'Số khách' },
      { key: 'status', header: 'Trạng thái' },
    ],
  },
  {
    id: 'gifts',
    group: 'Marketing',
    idKey: 'giftRuleId',
    perm: 'marketing.manage',
    label: 'Quà tặng kèm',
    endpoint: '/api/admin/gifts',
    search: false,
    create: { label: 'Thêm quy tắc', path: '/api/admin/gifts', method: 'POST', fields: GIFT_FIELDS },
    columns: [
      { key: 'name', header: 'Tên' },
      { key: 'title', header: 'Sách tặng' },
      { key: 'giftQty', header: 'SL tặng' },
      { key: 'triggerQty', header: 'SL mua' },
      { key: 'minSubtotal', header: 'Đơn từ', type: 'money' },
      { key: 'usedQty', header: 'Đã tặng' },
      { key: 'maxGifts', header: 'Tối đa' },
      { key: 'startAt', header: 'Bắt đầu', type: 'datetime' },
      { key: 'endAt', header: 'Kết thúc', type: 'datetime' },
      { key: 'status', header: 'Trạng thái' },
    ],
  },
  {
    id: 'content-pages',
    group: 'Nội dung',
    idKey: 'pageId',
    perm: 'content.manage',
    label: 'Trang chính sách / FAQ',
    endpoint: '/api/admin/content/pages',
    search: false,
    columns: [
      { key: 'slug', header: 'Slug' },
      { key: 'title', header: 'Tiêu đề' },
      { key: 'kind', header: 'Loại' },
      { key: 'sortOrder', header: 'Thứ tự' },
      { key: 'isPublished', header: 'Xuất bản', type: 'bool' },
      { key: 'updatedAt', header: 'Cập nhật', type: 'datetime' },
    ],
  },
  {
    id: 'content-banners',
    group: 'Nội dung',
    idKey: 'bannerId',
    perm: 'content.manage',
    label: 'Banner',
    endpoint: '/api/admin/content/banners',
    search: false,
    columns: [
      { key: 'title', header: 'Tiêu đề' },
      { key: 'position', header: 'Vị trí' },
      { key: 'sortOrder', header: 'Thứ tự' },
      { key: 'linkUrl', header: 'Liên kết' },
      { key: 'isActive', header: 'Bật', type: 'bool' },
    ],
  },
  {
    id: 'audit-logs',
    group: 'Hệ thống',
    perm: 'audit.read',
    label: 'Nhật ký thao tác',
    endpoint: '/api/admin/audit-logs',
    search: false,
    columns: [
      { key: 'createdAt', header: 'Thời gian', type: 'datetime' },
      { key: 'actorEmail', header: 'Người thực hiện' },
      { key: 'action', header: 'Hành động' },
      { key: 'entityType', header: 'Đối tượng' },
      { key: 'entityId', header: 'ID' },
      { key: 'reason', header: 'Lý do' },
    ],
    filters: [...dates],
  },
];
