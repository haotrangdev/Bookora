import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import Markdown from 'react-markdown';
import { api } from '../api';

export default function Page() {
  const { slug = '' } = useParams();
  const { data, error } = useQuery({ queryKey: ['page', slug], queryFn: () => api<{ title: string; body: string }>(`/api/content/pages/${slug}`) });
  if (error) return <p className="text-red-600">{error.message}</p>;
  if (!data) return <p className="text-stone-500">Đang tải...</p>;
  return (
    <article className="mx-auto max-w-3xl space-y-3 [&_a]:text-amber-700 [&_h2]:mt-4 [&_h2]:text-xl [&_h2]:font-bold [&_li]:ml-5 [&_li]:list-disc [&_p]:leading-relaxed">
      <h1 className="text-2xl font-bold">{data.title}</h1>
      <Markdown>{data.body}</Markdown>
    </article>
  );
}
