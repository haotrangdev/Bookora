import { useState } from 'react';
import { Badge, Card, Err, btn, input } from '../../components/ui';
import { SUPPORT_CATEGORY, label } from '../../labels';
import { dt } from '../../format';
import { Head, List, Select, useAct, usePaged } from './kit';

type Ticket = {
  ticketId: string;
  name: string;
  email: string;
  phone: string | null;
  orderCode: string | null;
  category: string;
  message: string;
  status: 'OPEN' | 'CLOSED';
  reply: string | null;
  createdAt: string;
  closedAt: string | null;
};

function Ticket({ t, act }: { t: Ticket; act: ReturnType<typeof useAct> }) {
  const [text, setText] = useState('');
  return (
    <Card className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <b>{t.name}</b>
        <span className="text-xs text-stone-500">
          {t.email}
          {t.phone ? ` · ${t.phone}` : ''}
        </span>
        <Badge>{label(SUPPORT_CATEGORY, t.category)}</Badge>
        {t.orderCode && <Badge tone="blue">{t.orderCode}</Badge>}
        <Badge tone={t.status === 'OPEN' ? 'amber' : 'green'}>{t.status === 'OPEN' ? 'Chờ trả lời' : 'Đã trả lời'}</Badge>
        <span className="ml-auto text-xs text-stone-400">{dt(t.createdAt)}</span>
      </div>
      <p className="whitespace-pre-wrap">{t.message}</p>
      {t.reply && (
        <p className="whitespace-pre-wrap rounded bg-green-50 p-2 text-xs">
          Đã trả lời ({dt(t.closedAt)}): {t.reply}
        </p>
      )}
      {t.status === 'OPEN' && (
        <div className="flex gap-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={2}
            placeholder="Nội dung trả lời (gửi qua email cho khách)"
            className={input}
          />
          <button
            className={btn}
            disabled={text.trim().length < 3 || act.isPending}
            onClick={() => act.mutate({ path: `/api/staff/support/${t.ticketId}/reply`, body: { reply: text.trim() } })}
          >
            Gửi
          </button>
        </div>
      )}
    </Card>
  );
}

export default function AdminSupport() {
  const [status, setStatus] = useState('OPEN');
  const r = usePaged<Ticket>('admin-support', '/api/staff/support', { status });
  const act = useAct('admin-support');
  return (
    <>
      <Head title="Chăm sóc khách hàng">
        <Select
          value={status}
          onChange={(v) => {
            setStatus(v);
            r.setPage(1);
          }}
          options={[
            ['OPEN', 'Chờ trả lời'],
            ['CLOSED', 'Đã trả lời'],
            ['', 'Tất cả'],
          ]}
        />
      </Head>
      <Err error={act.error} />
      <List r={r}>
        {(items) => (
          <div className="space-y-3">
            {items.map((t) => (
              <Ticket key={t.ticketId} t={t} act={act} />
            ))}
          </div>
        )}
      </List>
    </>
  );
}
