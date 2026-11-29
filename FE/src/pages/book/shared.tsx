import { Link } from 'react-router-dom';
import { BookDetail } from '../../types';

export const AuthorLinks = ({ authors }: { authors: BookDetail['authors'] }) => (
  <>
    {authors.map((a, i) => (
      <span key={a.authorId}>
        {i > 0 && ', '}
        <Link to={`/authors/${a.authorId}`} className="hover:text-amber-700 hover:underline">
          {a.name}
        </Link>
      </span>
    ))}
  </>
);

export const Stars = ({ value, size = 'text-base' }: { value: number; size?: string }) => (
  <span className={`relative inline-block leading-none ${size}`} aria-label={`${value} sao`}>
    <span className="text-stone-300">★★★★★</span>
    <span className="absolute inset-y-0 left-0 overflow-hidden text-amber-500" style={{ width: `${(Math.min(5, value) / 5) * 100}%` }}>
      ★★★★★
    </span>
  </span>
);
