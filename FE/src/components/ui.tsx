import type { ReactNode } from 'react';
import { num } from '../format';

export const input = 'w-full rounded border px-3 py-2 text-sm';
export const btn = 'rounded bg-amber-700 px-4 py-2 text-sm text-white disabled:opacity-40';
export const btnGhost = 'rounded border px-3 py-1.5 text-sm hover:bg-stone-50 disabled:opacity-40';

export const Err = ({ error }: { error?: Error | null }) => (error ? <p className="mt-2 text-sm text-red-600">{error.message}</p> : null);
export const Empty = ({ children }: { children: ReactNode }) => <p className="py-6 text-center text-sm text-stone-500">{children}</p>;
export const Loading = () => <p className="text-sm text-stone-500">Đang tải...</p>;

const TONES = {
  gray: 'bg-stone-100 text-stone-700',
  green: 'bg-green-100 text-green-800',
  amber: 'bg-amber-100 text-amber-800',
  red: 'bg-red-100 text-red-700',
  blue: 'bg-sky-100 text-sky-800',
};
export const Badge = ({ children, tone = 'gray' }: { children: ReactNode; tone?: keyof typeof TONES }) => (
  <span className={`inline-block rounded px-2 py-0.5 text-xs ${TONES[tone]}`}>{children}</span>
);

export const Field = ({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) => (
  <label className="block text-sm">
    <span className="mb-1 block text-stone-600">{label}</span>
    {children}
    {hint && <span className="mt-1 block text-xs text-stone-400">{hint}</span>}
  </label>
);

export function Pager({ page, totalPages, onChange }: { page: number; totalPages: number; onChange: (p: number) => void }) {
  if (totalPages <= 1) return null;
  return (
    <div className="mt-4 flex items-center gap-3 text-sm">
      <button disabled={page <= 1} onClick={() => onChange(page - 1)} className="rounded border px-2 py-1 disabled:opacity-40">
        ←
      </button>
      {page}/{totalPages}
      <button disabled={page >= totalPages} onClick={() => onChange(page + 1)} className="rounded border px-2 py-1 disabled:opacity-40">
        →
      </button>
    </div>
  );
}

export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => (
  <div className={`rounded-lg border bg-white p-4 text-sm ${className}`}>{children}</div>
);

export function PayBox({ pay }: { pay: { amount: number; bank: string; accountNo: string; accountName: string; content: string; qrUrl: string } }) {
  return (
    <div className="grid gap-4 rounded-lg border bg-white p-4 text-sm sm:grid-cols-[200px_1fr]">
      <img src={pay.qrUrl} alt="QR thanh toán" className="w-full" />
      <div className="space-y-1">
        <p>
          Ngân hàng: <b>{pay.bank}</b>
        </p>
        <p>
          Số tài khoản: <b>{pay.accountNo}</b> ({pay.accountName})
        </p>
        <p>
          Số tiền: <b className="text-amber-700">{num(pay.amount)} ₫</b>
        </p>
        <p>
          Nội dung: <b>{pay.content}</b>
        </p>
        <p className="text-xs text-stone-500">Trang tự cập nhật khi nhận được tiền.</p>
      </div>
    </div>
  );
}
