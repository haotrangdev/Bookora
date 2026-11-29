import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import SupportForm from '../../components/SupportForm';
import { Badge, Card, Empty } from '../../components/ui';
import { SUPPORT_CATEGORY, label } from '../../labels';
import { dt } from '../../format';
import type { Ticket } from '../../types';

export default function Support() {
  const [sp] = useSearchParams();
  const { data } = useQuery({ queryKey: ['tickets'], queryFn: () => api<Ticket[]>('/api/support/mine') });
  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold">Hỗ trợ khách hàng</h1>
      <SupportForm orderCode={sp.get('orderCode') ?? undefined} />
      <section>
        <h2 className="mb-2 font-bold">Yêu cầu đã gửi</h2>
        {data?.length === 0 && <Empty>Bạn chưa gửi yêu cầu nào.</Empty>}
        <div className="space-y-2">
          {data?.map((t) => (
            <Card key={t.ticketId} className="space-y-1">
              <div className="flex items-center justify-between">
                <p>
                  {label(SUPPORT_CATEGORY, t.category)}
                  {t.orderCode ? ` · ${t.orderCode}` : ''}
                </p>
                <Badge tone={t.status === 'CLOSED' ? 'green' : 'amber'}>{t.status === 'CLOSED' ? 'Đã phản hồi' : 'Đang chờ'}</Badge>
              </div>
              <p className="whitespace-pre-line text-stone-600">{t.message}</p>
              <p className="text-xs text-stone-400">{dt(t.createdAt)}</p>
              {t.reply && (
                <p className="whitespace-pre-line rounded bg-green-50 p-2 text-green-900">
                  <b>Phản hồi:</b> {t.reply}
                </p>
              )}
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}
