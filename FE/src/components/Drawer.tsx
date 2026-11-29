import { useEffect } from 'react';
import { dt, vnd } from '../format';

export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay drawer-wrap" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
        <header>
          <h3>{title}</h3>
          <button onClick={onClose}>Đóng</button>
        </header>
        {children}
      </aside>
    </div>
  );
}

export const money = (v: unknown) => (v == null ? '' : vnd(Number(v)));
export const when = (v: unknown) => (v ? dt(String(v)) : '');

export function Fields({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="kv">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v ?? ''}</dd>
        </div>
      ))}
    </dl>
  );
}
