import { randomInt } from 'node:crypto';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';

export const removeAccents = (s = '') =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');

export const slugify = (s = '') =>
  removeAccents(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 200);

export const normalizeEmail = (e = '') => e.trim().toLowerCase();

export function isValidIsbn10(isbn) {
  if (!/^\d{9}[\dX]$/.test(isbn)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (isbn[i] === 'X' ? 10 : Number(isbn[i])) * (10 - i);
  return sum % 11 === 0;
}

export function isValidIsbn13(isbn) {
  if (!/^\d{13}$/.test(isbn)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(isbn[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10 === Number(isbn[12]);
}

const check13 = (d12) => (10 - (d12.split('').reduce((s, c, i) => s + Number(c) * (i % 2 === 0 ? 1 : 3), 0) % 10)) % 10;
const withIsbn13Check = (d12) => d12 + check13(d12);

export const internalIsbn = () => withIsbn13Check(`29${String(randomInt(1e10)).padStart(10, '0')}`);
export const isInternalIsbn = (isbn) => /^29\d{11}$/.test(isbn ?? '');

export const isbn10To13 = (isbn10) => (isValidIsbn10(isbn10) ? `978${isbn10.slice(0, 9)}${check13(`978${isbn10.slice(0, 9)}`)}` : null);

export function isbn13To10(isbn13) {
  if (!isValidIsbn13(isbn13) || !isbn13.startsWith('978')) return null;
  const d = isbn13.slice(3, 12);
  const c = (11 - (d.split('').reduce((s, ch, i) => s + Number(ch) * (10 - i), 0) % 11)) % 11;
  return d + (c === 10 ? 'X' : c);
}

export function normalizeIsbn(s = '') {
  const v = s.replace(/[-\s]/g, '').toUpperCase();
  return isbn10To13(v) ?? v;
}

export const normalizeSku = (s = '') => String(s).trim().toUpperCase();

export const INVALID_ISBN_MSG = 'ISBN không hợp lệ (cần ISBN-10 hoặc ISBN-13 đúng số kiểm tra)';

export function isbnQuery(raw = '') {
  if (!/^[\dXx\s-]{4,}$/.test(raw) || !/\d/.test(raw)) return null;
  const like = raw.replace(/[-\s]/g, '').toUpperCase();
  return { like, as13: isbn10To13(like) };
}

export const escapeLike = (s) => s.replace(/[\\%_]/g, (m) => '\\' + m);

export const foldD = (col) => `REPLACE(REPLACE(${col}, 'đ', 'd'), 'Đ', 'D')`;
export const accentPattern = (q) => `%${escapeLike(removeAccents(String(q).trim()))}%`;
export function nameLike(columns, q) {
  const pattern = accentPattern(q);
  return { sql: `(${columns.map((c) => `${foldD(c)} LIKE ?`).join(' OR ')})`, params: columns.map(() => pattern) };
}

export function toE164VN(raw = '') {
  const phone = parsePhoneNumberFromString(String(raw), 'VN');
  return phone?.country === 'VN' && phone.isValid() ? phone.number : null;
}
