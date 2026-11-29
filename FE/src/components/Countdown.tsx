import { useEffect, useState } from 'react';

const pad = (n: number) => String(n).padStart(2, '0');

export default function Countdown({ to, className = '' }: { to: string; className?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((new Date(to).getTime() - now) / 1000));
  const d = Math.floor(s / 86400);
  return (
    <span className={`font-mono tabular-nums ${className}`}>
      {d > 0 && `${d} ngày `}
      {pad(Math.floor((s % 86400) / 3600))}:{pad(Math.floor((s % 3600) / 60))}:{pad(s % 60)}
    </span>
  );
}
