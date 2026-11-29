import { digits, group } from './lib';

type Props = { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; className?: string };

export default function MoneyInput({ value, onChange, className = '', ...p }: Props) {
  return (
    <div className="relative">
      <input
        {...p}
        value={group(digits(value))}
        onChange={(e) => onChange(String(digits(e.target.value)))}
        inputMode="numeric"
        className={`w-full rounded-lg border px-3 py-2 pr-8 text-right text-lg font-semibold tabular-nums ${className}`}
      />
      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-stone-400">₫</span>
    </div>
  );
}
