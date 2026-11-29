import { z } from 'zod';
import { AUTHOR_ROLE, BOOK_FORMAT, DISCOUNT_TYPE } from '../constants.js';

export const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = z.coerce.number().int().min(1).max(100).optional();
const sort = z
  .string()
  .regex(/^-?[A-Za-z]{1,30}$/)
  .optional();
export const listParams = { page, pageSize, sort };
export const uuid = z.string().uuid();
export const cursor = z.string().max(300).optional();
export const idParam = (name) => z.object({ [name]: uuid });
export const search = z.string().trim().min(1).max(100).optional();
export const reason = z.string().trim().min(3, 'Cần nhập lý do').max(255);
export const phone = z
  .string()
  .trim()
  .regex(/^(\+?84|0)[1-9]\d{8}$/, 'Số điện thoại không hợp lệ');
export const text = (max) => z.string().trim().min(1).max(max);
export const dateTime = z
  .string()
  .datetime({ offset: true, message: 'Thời gian phải theo định dạng ISO 8601' })
  .transform((s) => new Date(s));
export const email = z.string().trim().email().max(100);
export const zEnum = (obj) => z.enum(Object.values(obj));
export const bookFormat = zEnum(BOOK_FORMAT);
export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(255)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Slug chỉ gồm chữ thường không dấu, số và dấu gạch ngang');
export const skuSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9][A-Z0-9._-]{0,19}$/, 'SKU chỉ gồm chữ, số, . _ - và tối đa 20 ký tự');
export const emptyToUndefined = (schema) => z.preprocess((v) => (typeof v === 'string' && !v.trim() ? undefined : v), schema);
export const authorItem = z.union([
  z.string().trim().min(1).max(150),
  z.object({ name: z.string().trim().min(1).max(150), role: zEnum(AUTHOR_ROLE).default(AUTHOR_ROLE.AUTHOR) }),
]);
export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày phải có dạng YYYY-MM-DD');
export const realDate = dateSchema.refine((d) => new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d, 'Ngày không tồn tại');
const dayParam = dateSchema.optional();
export const dateFilter = { from: dayParam, to: dayParam };
export const rangeQuery = z.object({ from: dayParam, to: dayParam });

const issue = (ctx, path, message) => ctx.addIssue({ code: 'custom', path: [path], message });
export function discountValueIssues(ctx, path, type, value) {
  if (value === undefined) return;
  if (type === DISCOUNT_TYPE.PERCENT && value >= 100) issue(ctx, path, 'Phần trăm giảm phải nhỏ hơn 100');
  if (type === DISCOUNT_TYPE.FREESHIP && value > 100) issue(ctx, path, 'Phần trăm giảm phí ship không vượt quá 100');
  if (type === DISCOUNT_TYPE.FIXED && !Number.isInteger(value)) issue(ctx, path, 'Số tiền giảm phải là số nguyên đồng');
}
export function windowIssues(d, ctx, { future = false } = {}) {
  if (d.startAt && d.endAt && d.startAt >= d.endAt) issue(ctx, 'endAt', 'Thời gian kết thúc phải sau thời gian bắt đầu');
  if (future && d.endAt <= new Date()) issue(ctx, 'endAt', 'Thời gian kết thúc phải ở tương lai');
}
