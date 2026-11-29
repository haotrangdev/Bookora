import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Empty } from '../../components/ui';
import type { BookDetail } from '../../types';

export function Description({ book }: { book: BookDetail }) {
  const [open, setOpen] = useState(false);
  const long = (book.description?.length ?? 0) > 500;
  const bios = book.authors.filter((a) => a.biography);
  if (!book.description && !bios.length) return <Empty>Chưa có mô tả cho sách này.</Empty>;
  return (
    <div className="max-w-3xl space-y-8">
      {book.description && (
        <div>
          <p className={`whitespace-pre-line text-sm leading-relaxed ${long && !open ? 'line-clamp-6' : ''}`}>{book.description}</p>
          {long && (
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="mt-2 text-sm text-amber-700 hover:underline">
              {open ? 'Thu gọn' : 'Xem thêm'}
            </button>
          )}
        </div>
      )}
      {bios.map((a) => (
        <div key={a.authorId}>
          <h3 className="mb-1 font-bold">Về tác giả {a.name}</h3>
          <p className="line-clamp-4 text-sm leading-relaxed text-stone-700">{a.biography}</p>
          <Link to={`/authors/${a.authorId}`} className="mt-1 inline-block text-sm text-amber-700 hover:underline">
            Xem sách của tác giả
          </Link>
        </div>
      ))}
    </div>
  );
}
