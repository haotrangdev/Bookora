// eslint-disable-next-line @typescript-eslint/no-explicit-any -- dòng dữ liệu của màn khai báo, kiểu do BE quyết định
export type Row = Record<string, any>;
export type Col = { filter?: string; key: string; header: string; type?: 'money' | 'date' | 'datetime' | 'bool'; sortable?: boolean };
export type Filter = { name: string; label?: string; options?: string[]; type?: 'date' };
export type Field = {
  name: string;
  label: string;
  type?: 'text' | 'textarea' | 'checkbox' | 'number' | 'select' | 'edition' | 'category' | 'image' | 'datetime';
  options?: string[];
  required?: boolean;
  initial?: string | boolean | number;
  nullable?: boolean;
};
export type Action = {
  label: string;
  path: string;
  method?: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  prefill?: boolean;
  perm?: string;
  when?: Record<string, string[]>;
  fields?: Field[];
  confirm?: string;
  danger?: boolean;
};
export type Detail = 'order' | 'voucher';
export type Screen = {
  group?: string;
  create?: Action;
  columnFilters?: Filter[];
  id: string;
  detail?: Detail;
  idKey?: string;
  batch?: 'refund';
  perm: string;
  actions?: Action[];
  label: string;
  endpoint: string;
  columns: Col[];
  filters?: Filter[];
  sort?: { id: string; desc: boolean };
  search?: boolean;
};
