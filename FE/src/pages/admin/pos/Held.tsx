import { vnd } from '../../../format';
import Modal from './Modal';
import type { Held } from './lib';

type Props = { items: Held[]; onResume: (h: Held) => void; onDrop: (id: number) => void; onClose: () => void };

export default function HeldList({ items, onResume, onDrop, onClose }: Props) {
  return (
    <Modal title="Đơn tạm giữ" onClose={onClose}>
      {items.length === 0 && <p className="py-6 text-center text-sm text-stone-400">Chưa có đơn nào đang giữ.</p>}
      <ul className="space-y-2">
        {items.map((h) => (
          <li key={h.id} className="flex items-center gap-3 rounded-lg border p-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">
                {h.cust?.fullName ?? 'Khách lẻ'} · {h.lines.reduce((n, l) => n + l.quantity, 0)} cuốn
              </p>
              <p className="text-xs text-stone-400">
                {new Date(h.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} ·{' '}
                {vnd(h.lines.reduce((n, l) => n + l.price * l.quantity, 0))}
              </p>
            </div>
            <button onClick={() => onResume(h)} className="rounded-lg bg-amber-700 px-3 py-1.5 text-white">
              Tiếp tục
            </button>
            <button onClick={() => onDrop(h.id)} aria-label="Xóa" className="text-stone-300 hover:text-rose-600">
              ✕
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
