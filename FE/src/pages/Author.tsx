import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { api } from '../api';
import BookGrid from '../components/BookGrid';
import FollowButton from '../components/FollowButton';
import { useBooks } from '../hooks';
import type { Author } from '../types';

export default function AuthorPage() {
  const { authorId = '' } = useParams();
  const { data: a, error } = useQuery({ queryKey: ['author', authorId], queryFn: () => api<Author>(`/api/authors/${authorId}`) });
  const { data: books, isLoading } = useBooks({ authorId });
  if (error) return <p className="text-red-600">{error.message}</p>;
  if (!a) return <p className="text-stone-500">Đang tải...</p>;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{a.name}</h1>
        <FollowButton type="AUTHOR" targetId={a.authorId} />
      </div>
      {a.biography && <p className="mt-2 max-w-3xl text-sm leading-relaxed text-stone-700">{a.biography}</p>}
      <h2 className="mb-3 mt-6 text-lg font-bold">Sách của tác giả{books ? ` (${books.total})` : ''}</h2>
      <BookGrid items={books?.items} loading={isLoading} />
    </>
  );
}
