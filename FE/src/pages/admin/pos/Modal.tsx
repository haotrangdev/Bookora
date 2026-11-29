import type { ReactNode } from 'react';
import { useHotkeys } from 'react-hotkeys-hook';

type Props = { title: string; onClose?: () => void; children: ReactNode; width?: string };

export default function Modal({ title, onClose, children, width = 'max-w-md' }: Props) {
  useHotkeys('esc', () => onClose?.(), { enableOnFormTags: true });
  return (
    <div
      className="fixed inset-0 z-40 grid place-items-center bg-stone-900/50 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}
    >
      <div role="dialog" aria-label={title} className={`w-full ${width} rounded-2xl bg-white shadow-2xl`}>
        <div className="flex items-center justify-between border-b px-5 py-3">
          <h2 className="font-semibold">{title}</h2>
          {onClose && (
            <button onClick={onClose} aria-label="Đóng" className="text-stone-400 hover:text-stone-700">
              ✕
            </button>
          )}
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}
