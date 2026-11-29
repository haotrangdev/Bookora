import { type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BookDetail, Edition } from '../../types';
import { AuthorLinks } from './shared';

const LANG: Record<string, string> = { vi: 'Tiếng Việt', en: 'Tiếng Anh' };

const PENDING = <span className="italic text-stone-400">Đang cập nhật</span>;

const val = (v?: string | number | null): ReactNode => (v ? String(v) : PENDING);

export function Info({ book, ed }: { book: BookDetail; ed: Edition }) {
  const cm = (mm?: number | null) => (mm ? String(+(mm / 10).toFixed(1)) : null);
  const size = ed.lengthMm && ed.widthMm ? [cm(ed.lengthMm), cm(ed.widthMm), cm(ed.heightMm)].filter(Boolean).join(' x ') + ' cm' : null;
  const rank = book.bestseller;
  const rows: [string, ReactNode][] = [
    ['Mã hàng', val(ed.isbn)],
    ['Tên Nhà Cung Cấp', val(ed.supplierName)],
    ['Tác giả', book.authors.length ? <AuthorLinks authors={book.authors} /> : PENDING],
  ];
  if (ed.translators?.length)
    rows.push([
      'Người Dịch',
      ed.translators.map((t, i) => (
        <span key={t.authorId}>
          {i > 0 && ', '}
          <Link to={`/authors/${t.authorId}`} className="hover:text-amber-700 hover:underline">
            {t.name}
          </Link>
        </span>
      )),
    ]);
  else if (ed.translator) rows.push(['Người Dịch', ed.translator]);
  rows.push(['NXB', val(ed.publisherName)], ['Năm XB', val(ed.publishedYear)], ['Ngôn Ngữ', val(book.language && (LANG[book.language] ?? book.language))]);
  rows.push(['Trọng lượng (gr)', val(ed.weightGram)], ['Kích Thước Bao Bì', val(size)]);
  rows.push(['Số trang', val(ed.pageCount)], ['Hình thức', val(ed.format)]);
  if (book.volumeNo) rows.push(['Tập', `Tập ${book.volumeNo}`]);
  if (book.categories.length)
    rows.push([
      'Thể loại',
      book.categories.map((c, i) => (
        <span key={c.categoryId}>
          {i > 0 && ', '}
          <Link to={`/books?categoryId=${c.categoryId}`} className="hover:text-amber-700 hover:underline">
            {c.name}
          </Link>
        </span>
      )),
    ]);
  if (rank)
    rows.push([
      'Sản phẩm bán chạy nhất',
      <span className="font-medium text-rose-600">
        Top {rank.rank <= 10 ? 10 : rank.rank <= 50 ? 50 : 100} (hạng #{rank.rank}) sản phẩm {rank.category} bán chạy của{' '}
        {{ week: 'tuần', month: 'tháng', year: 'năm' }[rank.period]}
      </span>,
    ]);

  return (
    <dl className="rounded-lg border bg-white px-4 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[170px_1fr] gap-3 border-b py-2.5 last:border-b-0">
          <dt className="text-stone-500">{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
