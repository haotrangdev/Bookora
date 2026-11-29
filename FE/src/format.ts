const vi = 'vi-VN';
const vndFmt = new Intl.NumberFormat(vi, { style: 'currency', currency: 'VND', maximumFractionDigits: 0 });

export const vnd = (n?: number | null) => (n == null ? '—' : vndFmt.format(n));
export const dt = (s?: string | null) => (s ? new Date(s).toLocaleString(vi) : '—');
export const d = (s?: string | null) => (s ? new Date(s).toLocaleDateString(vi) : '—');
export const num = (n: number) => n.toLocaleString(vi);
