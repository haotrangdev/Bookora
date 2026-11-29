import { vnd } from '../../format';
import { Edition } from '../../types';

export function Compare({ editions, current, onPick }: { editions: Edition[]; current: string; onPick: (id: string) => void }) {
  if (editions.length < 2) return null;
  return (
    <div className="mt-8 overflow-x-auto">
      <h2 className="mb-2 text-lg font-bold">So sánh phiên bản</h2>
      <table className="w-full min-w-[480px] text-left text-sm">
        <thead className="text-stone-500">
          <tr>
            {['Định dạng', 'Giá', 'Số trang', 'Năm', 'NXB', ''].map((h) => (
              <th key={h} className="border-b py-1 pr-3 font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {editions.map((e) => (
            <tr key={e.editionId} className={e.editionId === current ? 'bg-amber-50' : ''}>
              <td className="py-1 pr-3">{e.format}</td>
              <td className="pr-3">{vnd(e.price)}</td>
              <td className="pr-3">{e.pageCount ?? '—'}</td>
              <td className="pr-3">{e.publishedYear ?? '—'}</td>
              <td className="pr-3">{e.publisherName}</td>
              <td>
                <button onClick={() => onPick(e.editionId)} className="text-amber-700">
                  Xem
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
