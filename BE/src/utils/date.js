import { unprocessable } from './errors.js';

export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;
const VN_OFFSET_MS = 7 * HOUR_MS;

export const isoDate = (d = new Date()) => d.toISOString().slice(0, 10);

export const dateOnly = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d);

export const isoDateVN = (d = new Date()) => isoDate(new Date(d.getTime() + VN_OFFSET_MS));

export const hourVN = (d = new Date()) => new Date(d.getTime() + VN_OFFSET_MS).getUTCHours();

export const ymdVN = (d = new Date()) => isoDateVN(d).replaceAll('-', '');

export const bankTime = (s) => (s ? new Date(`${String(s).replace(' ', 'T')}+07:00`) : new Date());

export function range({ from, to }) {
  const end = to ? new Date(new Date(`${to}T00:00:00+07:00`).getTime() + DAY_MS) : new Date();
  const start = from ? new Date(`${from}T00:00:00+07:00`) : new Date(end.getTime() - 30 * DAY_MS);
  if (start >= end) throw unprocessable('Khoảng thời gian không hợp lệ', 'INVALID_RANGE');
  return [start, end];
}

export function dayFilter(col, { from, to } = {}) {
  const sql = [],
    params = [];
  if (from) (sql.push(`${col} >= ?`), params.push(new Date(`${from}T00:00:00+07:00`)));
  if (to) (sql.push(`${col} < ?`), params.push(new Date(new Date(`${to}T00:00:00+07:00`).getTime() + DAY_MS)));
  return { sql, params };
}

export const vn = (col) => `CONVERT_TZ(${col}, '+00:00', '+07:00')`;
