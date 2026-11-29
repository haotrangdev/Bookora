import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

type Opts = { tone?: 'ok' | 'err'; action?: { label: string; to: string } };
type Item = Opts & { id: number; msg: string };

const Ctx = createContext<(msg: string, o?: Opts) => void>(() => {});
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const close = (id: number) => setItems((l) => l.filter((t) => t.id !== id));
  const push = useCallback((msg: string, o: Opts = {}) => {
    const id = Date.now() + Math.random();
    setItems((l) => [...l.slice(-2), { id, msg, ...o }]);
    setTimeout(() => close(id), 4000);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 md:bottom-6 md:items-end md:pr-6"
      >
        {items.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex max-w-sm items-center gap-3 rounded-xl px-4 py-3 text-sm text-white shadow-xl ${t.tone === 'err' ? 'bg-rose-600' : 'bg-stone-800'}`}
          >
            <span>{t.tone === 'err' ? '⚠️' : '✅'}</span>
            <span className="flex-1">{t.msg}</span>
            {t.action && (
              <Link to={t.action.to} onClick={() => close(t.id)} className="font-semibold text-amber-300 underline">
                {t.action.label}
              </Link>
            )}
            <button onClick={() => close(t.id)} aria-label="Đóng" className="text-white/60 hover:text-white">
              ✕
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
