import { useState } from 'react';

type Props = { value: number; max: number; min?: number; onChange: (n: number) => void; disabled?: boolean };

export default function QtyStepper({ value, max, min = 1, onChange, disabled }: Props) {
  const [draft, setDraft] = useState<string | null>(null);
  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const step = 'px-3 py-2 text-lg leading-none hover:bg-stone-50 disabled:opacity-40 disabled:hover:bg-transparent';

  return (
    <div role="group" aria-label="Số lượng" className="inline-flex items-stretch overflow-hidden rounded border bg-white">
      <button type="button" aria-label="Giảm số lượng" disabled={disabled || value <= min} onClick={() => onChange(clamp(value - 1))} className={step}>
        −
      </button>
      <input
        inputMode="numeric"
        aria-label="Số lượng"
        disabled={disabled}
        value={draft ?? String(value)}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, '').slice(0, 3);
          setDraft(digits);
          if (digits) onChange(clamp(Number(digits)));
        }}
        onBlur={() => setDraft(null)}
        className="w-12 border-x text-center text-sm disabled:opacity-40"
      />
      <button type="button" aria-label="Tăng số lượng" disabled={disabled || value >= max} onClick={() => onChange(clamp(value + 1))} className={step}>
        +
      </button>
    </div>
  );
}
