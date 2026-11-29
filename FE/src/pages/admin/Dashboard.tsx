import { Link } from 'react-router-dom';
import { Badge, Err } from '../../components/ui';
import { vnd } from '../../format';
import { useMe } from '../../hooks';
import { Delta, Head, Stat, today, useGet } from './kit';
import { COLORS, ChartCard, Donut, HBars, Legend2, StackedBars, shortPeriod } from './charts';

type Totals = { onlineSale: number; pos: number; total: number };
type Summary = { rows: ({ period: string } & Totals)[]; totals: Totals };
type Overview = { orders: number; completed: number; inventory: { stockValue: number; outOfStock: number; belowMin: number } };
type Best = { title: string; units: number; revenue: number }[];
type Group = { count: number; items: { id: string; title?: string; qtyAvailable?: number; minStockLevel?: number }[] };
type Todo = Record<string, Group>;

const SOURCES = [
  { key: 'onlineSale', name: 'Online', color: COLORS.online },
  { key: 'pos', name: 'POS', color: COLORS.pos },
] as const;

const TODO: [string, string, string, string, string][] = [
  ['packing', '📦', 'Đơn chờ đóng gói', '/admin/orders', 'order.read'],
  ['returns', '↩️', 'Đổi trả chờ duyệt', '/admin/returns', 'return.manage'],
  ['refunds', '💸', 'Hoàn tiền chờ duyệt', '/admin/refunds', 'finance.refund'],
  ['exceptions', '⚠️', 'Ngoại lệ đang mở', '/admin/exceptions', 'exception.manage'],
  ['codOverdue', '🚚', 'COD chưa đối soát', '/admin/reconcile', 'finance.reconcile'],
  ['debtOverdue', '🏭', 'Công nợ NCC quá hạn', '/admin/suppliers', 'supplier.read'],
  ['draftVouchers', '📝', 'Phiếu nhập nháp', '/admin/purchasing', 'inventory.write'],
  ['lowStock', '📉', 'Sách dưới mức tối thiểu', '/admin/inventory', 'inventory.read'],
];

const DAYS = 14;
const REFRESH = 60_000;
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86400_000).toISOString().slice(0, 10);
const sumOf = (rows: Totals[]) => rows.reduce((n, r) => n + r.total, 0);

export default function AdminDashboard() {
  const { data: me } = useMe();
  const has = (p: string) => !!me?.permissions?.includes(p);
  const from = today(DAYS - 1),
    to = today();
  const fin = has('finance.report');
  const sum = useGet<Summary>(['dash-sum'], `/api/admin/reports/revenue-summary?from=${from}&to=${to}&groupBy=day`, fin, REFRESH);
  const ov = useGet<Overview>(['dash-ov'], `/api/admin/reports/overview?from=${to}&to=${to}`, fin, REFRESH);
  const best = useGet<Best>(['dash-best'], `/api/admin/reports/best-sellers?from=${today(6)}&to=${to}&limit=5`, fin, REFRESH);
  const todo = useGet<Todo>(['dash-todo'], '/api/admin/todo', has('todo.view'), REFRESH);

  const byDay = new Map((sum.data?.rows ?? []).map((r) => [r.period, r]));
  const zero: Totals = { onlineSale: 0, pos: 0, total: 0 };
  const days = Array.from({ length: DAYS }, (_, i) => {
    const day = addDays(from, i);
    return { day, ...zero, ...byDay.get(day) };
  });
  const [last7, prev7] = [days.slice(7), days.slice(0, 7)];
  const t = days[DAYS - 1],
    y = days[DAYS - 2];
  const chart = days.map(({ day, ...r }) => ({ label: shortPeriod(day), ...r }));
  const mix = SOURCES.map((x) => ({ name: x.name, value: days.reduce((n, r) => n + r[x.key], 0), color: x.color }));
  const rows = TODO.filter(([k, , , , p]) => has(p) && todo.data?.[k])
    .map(([k, icon, label, href]) => ({ k, icon, label, href, count: todo.data![k].count }))
    .sort((a, b) => b.count - a.count);
  const pending = rows.reduce((n, r) => n + r.count, 0);
  const low = todo.data?.lowStock?.items.slice(0, 6) ?? [];
  const o = ov.data;

  return (
    <div className="space-y-5">
      <Head title={`Xin chào${me?.profile?.fullName ? `, ${me.profile.fullName}` : ''}`}>
        <span className="text-sm text-stone-500">
          {new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
        </span>
        {has('pos.sell') && (
          <Link to="/admin/pos" className="ml-auto rounded bg-amber-700 px-4 py-2 text-sm text-white">
            🏪 Mở POS
          </Link>
        )}
      </Head>
      <Err error={(sum.error ?? ov.error ?? best.error ?? todo.error) as Error | null} />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {fin && (
          <Stat
            label="Doanh thu hôm nay"
            value={vnd(t.total)}
            tone="text-amber-700"
            accent={COLORS.online}
            sub={<Delta cur={t.total} prev={y.total} label="so với hôm qua" />}
          />
        )}
        {fin && (
          <Stat
            label="Doanh thu 7 ngày"
            value={vnd(sumOf(last7))}
            accent={COLORS.pos}
            sub={<Delta cur={sumOf(last7)} prev={sumOf(prev7)} label="so với 7 ngày trước" />}
          />
        )}
        {fin && o && (
          <Stat
            label="Đơn online hôm nay"
            value={o.orders}
            accent={COLORS.online}
            sub={
              <span className="text-stone-400">
                {o.completed} đã hoàn tất · POS {vnd(t.pos)}
              </span>
            }
          />
        )}
        {todo.data && (
          <Stat
            label="Việc cần xử lý"
            value={pending}
            tone={pending ? 'text-rose-600' : 'text-emerald-600'}
            accent={pending ? COLORS.penalty : COLORS.profit}
            sub={<span className="text-stone-400">{pending ? `${rows.filter((r) => r.count).length} nhóm đang tồn` : 'Không có việc tồn đọng'}</span>}
          />
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {fin && (
          <ChartCard title="Doanh thu 14 ngày" sub="Theo nguồn" className="lg:col-span-2">
            <StackedBars data={chart} series={SOURCES.map((x) => ({ key: x.key, name: x.name, color: x.color }))} />
          </ChartCard>
        )}
        {todo.data && (
          <ChartCard title="Việc cần làm hôm nay" sub="Bấm để xử lý" className={fin ? '' : 'lg:col-span-3'}>
            <ul className="space-y-0.5">
              {rows.map((r) => (
                <li key={r.k}>
                  <Link to={r.href} className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-amber-50">
                    <span>{r.icon}</span>
                    <span className="flex-1">{r.label}</span>
                    <Badge tone={r.count ? (r.k === 'lowStock' || r.k === 'draftVouchers' ? 'amber' : 'red') : 'gray'}>{r.count}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
          </ChartCard>
        )}
      </div>

      {fin && (
        <div className="grid gap-4 lg:grid-cols-3">
          <ChartCard title="Top 5 sách bán chạy" sub="7 ngày qua, theo doanh thu">
            <HBars
              data={(best.data ?? []).map((b) => ({ label: b.title, revenue: Number(b.revenue) }))}
              series={[{ key: 'revenue', name: 'Doanh thu', color: COLORS.revenue }]}
            />
          </ChartCard>
          <ChartCard title="Cơ cấu doanh thu" sub="14 ngày qua">
            <Donut data={mix} height={200} />
            <Legend2 data={mix} />
          </ChartCard>
          <ChartCard title="Sắp hết hàng" sub={o ? `Hết hàng ${o.inventory.outOfStock} · dưới mức tối thiểu ${o.inventory.belowMin}` : undefined}>
            {low.length === 0 ? (
              <p className="py-8 text-center text-sm text-stone-400">Tồn kho đều trên mức tối thiểu</p>
            ) : (
              <ul className="divide-y text-sm">
                {low.map((i) => (
                  <li key={i.id} className="flex items-center gap-2 py-2">
                    <span className="line-clamp-1 flex-1">{i.title}</span>
                    <span className="font-semibold text-rose-600">{i.qtyAvailable}</span>
                    <span className="text-xs text-stone-400">/ {i.minStockLevel}</span>
                  </li>
                ))}
              </ul>
            )}
          </ChartCard>
        </div>
      )}
    </div>
  );
}
