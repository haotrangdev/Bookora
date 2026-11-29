import { useState } from 'react';
import type { Bundle } from '../../../types';
import { num } from '../../../format';

export type Shift = {
  shiftId: string;
  openingCash: number;
  expectedCash: number;
  openedAt: string;
  totals: { sales: number; cash: number; transfer: number; card: number };
};
export type Item = {
  editionId: string;
  isbn: string;
  title: string;
  price: number;
  listPrice?: number;
  qtyAvailable: number | null;
  coverImageUrl?: string | null;
  format?: string;
  businessStatus?: string;
  incoming?: { onOrder: number } | null;
};
export type Line = Item & { quantity: number };
type SaleItem = { editionId: string; isbn: string; title: string; quantity: number; unitPrice: number; lineTotal: number };
export type Sale = {
  saleId: string;
  saleCode: string;
  paymentMethod: string;
  totalAmount: number;
  discountAmount?: number;
  status: string;
  createdAt: string;
  staffName: string;
  customerName?: string | null;
  items?: SaleItem[];
};

export type Cust = { customerId: string; fullName: string; phone: string | null };
export type Held = { id: number; lines: Line[]; cust: Cust | null; at: number };

export const METHODS = [
  ['CASH', 'Tiền mặt', '💵'],
  ['TRANSFER', 'Chuyển khoản', '🏦'],
  ['CARD', 'Thẻ', '💳'],
] as const;
export const methodName = (m: string) => METHODS.find((x) => x[0] === m)?.[1] ?? m;
export const digits = (s: string) => Number(s.replace(/\D/g, ''));
export const group = (n: number) => (n ? num(n) : '');
export const off = (i: Pick<Item, 'price' | 'listPrice'>) => (i.listPrice && i.listPrice > i.price ? Math.round((1 - i.price / i.listPrice) * 100) : 0);
const BILLS = [10_000, 20_000, 50_000, 100_000, 200_000, 500_000];

export const quickCash = (total: number) => [...new Set([total, ...BILLS.map((b) => Math.ceil(total / b) * b)])].filter((v) => v >= total).slice(0, 4);

function comboOf(lines: Line[], bundles: Bundle[]) {
  const left = new Map(lines.map((l) => [l.editionId, l.quantity]));
  const price = new Map(lines.map((l) => [l.editionId, l.price]));
  const ranked = bundles
    .filter((b) => b.items.every((i) => price.has(i.editionId)))
    .map((b) => ({ b, per: b.items.reduce((s, i) => s + price.get(i.editionId)! * i.quantity, 0) - b.bundlePrice }))
    .filter((x) => x.per > 0)
    .sort((a, b) => b.per - a.per);
  const applied: { name: string; sets: number; amount: number }[] = [];
  for (const { b, per } of ranked) {
    const sets = Math.min(...b.items.map((i) => Math.floor((left.get(i.editionId) ?? 0) / i.quantity)));
    if (sets <= 0) continue;
    b.items.forEach((i) => left.set(i.editionId, left.get(i.editionId)! - sets * i.quantity));
    applied.push({ name: b.name, sets, amount: per * sets });
  }
  return { applied, amount: applied.reduce((s, a) => s + a.amount, 0) };
}

export function usePosCart(bundles: Bundle[] = []) {
  const [lines, setLines] = useState<Line[]>([]);
  const addMany = (items: (Item & { quantity: number })[]) =>
    setLines((ls) => {
      const next = [...ls];
      for (const it of items) {
        const i = next.findIndex((l) => l.editionId === it.editionId);
        if (i >= 0) next[i] = { ...next[i], quantity: next[i].quantity + it.quantity };
        else next.push(it);
      }
      return next;
    });
  const add = (b: Item) =>
    setLines((ls) =>
      ls.some((l) => l.editionId === b.editionId)
        ? ls.map((l) => (l.editionId === b.editionId ? { ...l, quantity: l.quantity + 1 } : l))
        : [...ls, { ...b, quantity: 1 }],
    );
  const setQty = (id: string, q: number) => setLines((ls) => ls.map((l) => (l.editionId === id ? { ...l, quantity: q } : l)).filter((l) => l.quantity > 0));
  const clear = () => setLines([]);
  const load = (ls: Line[]) => setLines(ls);
  const combo = comboOf(lines, bundles);
  const gross = lines.reduce((n, l) => n + l.price * l.quantity, 0);
  const total = gross - combo.amount;
  const saved = lines.reduce((n, l) => n + ((l.listPrice ?? l.price) - l.price) * l.quantity, 0);
  const count = lines.reduce((n, l) => n + l.quantity, 0);
  const over = lines.some((l) => l.quantity > (l.qtyAvailable ?? 0));
  return { lines, add, addMany, setQty, clear, load, total, saved, count, over, combo };
}
