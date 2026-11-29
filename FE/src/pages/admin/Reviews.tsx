import { useState } from 'react';
import { Badge, Err } from '../../components/ui';
import { dt } from '../../format';
import { Head, List, Mini, Select, Table, useAct, usePaged } from './kit';
import { useDialogs } from '../../components/Dialogs';

type Review = {
  reviewId: string;
  rating: number;
  comment: string | null;
  status: 'VISIBLE' | 'HIDDEN';
  hiddenBy: string | null;
  createdAt: string;
  isbn: string;
  title: string;
  customerName: string;
  reportCount: number;
};

export default function AdminReviews() {
  const { ask } = useDialogs();
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const r = usePaged<Review>('admin-reviews', '/api/admin/reviews', { status, q });
  const act = useAct('admin-reviews');
  const hide = async (id: string) => {
    const v = await ask({ title: 'Ẩn đánh giá', fields: [{ name: 'reason', label: 'Lý do ẩn', required: true }] });
    if (v) act.mutate({ path: `/api/admin/reviews/${id}/hide`, body: { reason: v.reason } });
  };
  return (
    <>
      <Head title="Duyệt đánh giá">
        <Select
          value={status}
          onChange={(v) => {
            setStatus(v);
            r.setPage(1);
          }}
          options={[
            ['', 'Tất cả'],
            ['VISIBLE', 'Đang hiện'],
            ['HIDDEN', 'Đã ẩn'],
          ]}
        />
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            r.setPage(1);
          }}
          placeholder="Tên sách, ISBN, nội dung"
          className="rounded border px-3 py-1 text-sm"
        />
      </Head>
      <Err error={act.error} />
      <List r={r}>
        {(items) => (
          <Table head={['Sách', 'Khách', 'Điểm', 'Nội dung', 'Báo cáo', 'Trạng thái', '']}>
            {items.map((v) => (
              <tr key={v.reviewId} className={`align-top ${v.reportCount ? 'bg-red-50' : ''}`}>
                <td>
                  {v.title}
                  <p className="text-xs text-stone-400">
                    {v.isbn} · {dt(v.createdAt)}
                  </p>
                </td>
                <td>{v.customerName}</td>
                <td>{'★'.repeat(v.rating)}</td>
                <td className="max-w-sm whitespace-pre-wrap text-xs">{v.comment ?? '—'}</td>
                <td className={v.reportCount ? 'font-semibold text-red-600' : ''}>{v.reportCount}</td>
                <td>
                  <Badge tone={v.status === 'VISIBLE' ? 'green' : 'gray'}>
                    {v.status === 'VISIBLE' ? 'Hiện' : `Ẩn${v.hiddenBy ? ` (${v.hiddenBy})` : ''}`}
                  </Badge>
                </td>
                <td>
                  {v.status === 'VISIBLE' ? (
                    <Mini tone="text-red-600" onClick={() => hide(v.reviewId)}>
                      Ẩn
                    </Mini>
                  ) : (
                    <Mini onClick={() => act.mutate({ path: `/api/admin/reviews/${v.reviewId}/show` })}>Hiện lại</Mini>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </List>
    </>
  );
}
