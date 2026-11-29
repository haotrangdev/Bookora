import { badRequest } from './errors.js';

export const PAGE_SIZE = Object.freeze({ SMALL: 10, DEFAULT: 20, LARGE: 50 });

export const limitOffset = (page, size = PAGE_SIZE.DEFAULT) => [size, (page - 1) * size];

export const paged = (items, total, page, pageSize = PAGE_SIZE.DEFAULT) => ({ items, page, pageSize, total, totalPages: Math.ceil(total / pageSize) });

export function sortBy(map, sort, fallback) {
  if (!sort) return fallback;
  const col = map[sort.replace(/^-/, '')];
  if (!col) throw badRequest(`sort phải là một trong: ${Object.keys(map).join(', ')}`, 'INVALID_SORT');
  return `${col} ${sort.startsWith('-') ? 'DESC' : 'ASC'}, ${fallback}`;
}

const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

function decode(cursor) {
  try {
    const [value, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString());
    if (typeof id !== 'string' || value == null) throw new Error();
    return [value.d ? new Date(value.d) : value, id];
  } catch {
    throw badRequest('Cursor không hợp lệ', 'INVALID_CURSOR');
  }
}

export function keyset({ cursor, limit = PAGE_SIZE.DEFAULT, column, id }) {
  const [valueField, idField] = [column, id].map((c) => c.split('.').pop());
  const [value, key] = cursor ? decode(cursor) : [];
  return {
    where: cursor ? `(${column}, ${id}) < (?, ?)` : '',
    params: cursor ? [value, key] : [],
    orderBy: `${column} DESC, ${id} DESC`,
    limit: limit + 1,
    finish(rows) {
      const items = rows.slice(0, limit);
      const last = items.at(-1);
      const v = last?.[valueField];
      return { items, nextCursor: rows.length > limit ? encode([v instanceof Date ? { d: v.toISOString() } : v, last[idField]]) : null, pageSize: limit };
    },
  };
}
