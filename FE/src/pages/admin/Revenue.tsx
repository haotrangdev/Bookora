import { useState } from 'react';
import { Err } from '../../components/ui';
import { vnd } from '../../format';
import { Delta, Head, Mini, Range, Select, Stat, Table, download, today, useGet } from './kit';
import { COLORS, ChartCard, Donut, HBars, Legend2, StackedBars, TrendArea, shortPeriod } from './charts';

type Totals = { onlineSale: number; pos: number; total: number };
type Summary = { rows: ({ period: string } & Totals)[]; totals: Totals };
type Profit = {
  rows: {
    group: string;
    orders?: number;
    revenue: number;
    grossProfit: number;
    shipSubsidy?: number;
    returnLoss?: number;
    paymentFee?: number;
    packagingCost?: number;
    netProfit?: number;
    units?: number;
  }[];
};
type Overview = {
  orders: number;
  completed: number;
  cancelRate: number;
  returnRate: number;
  avgOrderValue: number;
  inventory: { unitsOnHand: number; stockValue: number; outOfStock: number; belowMin: number };
};
type Best = { editionId: string; isbn: string; title: string; units: number; revenue: number }[];

const SOURCES = [
  { key: 'onlineSale', name: 'Online', color: COLORS.online },
  { key: 'pos', name: 'POS', color: COLORS.pos },
] as const;
const PRESETS: [string, number][] = [
  ['7 ngày', 6],
  ['30 ngày', 29],
  ['90 ngày', 89],
];

const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86400_000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400_000) + 1;

export default function AdminRevenue() {
  const [[from, to], setR] = useState([today(29), today()]);
  const [groupBy, setGroupBy] = useState('day');
  const q = `from=${from}&to=${to}`;
  const prevTo = addDays(from, -1);
  const prevFrom = addDays(prevTo, -(daysBetween(from, to) - 1));
  const sum = useGet<Summary>(['rev-sum', from, to, groupBy], `/api/admin/reports/revenue-summary?${q}&groupBy=${groupBy === 'category' ? 'day' : groupBy}`);
  const prev = useGet<Summary>(['rev-prev', prevFrom, prevTo], `/api/admin/reports/revenue-summary?from=${prevFrom}&to=${prevTo}&groupBy=day`);
  const profit = useGet<Profit>(['rev-profit', from, to, groupBy], `/api/admin/reports/revenue?${q}&groupBy=${groupBy}`);
  const ov = useGet<Overview>(['rev-ov', from, to], `/api/admin/reports/overview?${q}`);
  const best = useGet<Best>(['rev-best', from, to], `/api/admin/reports/best-sellers?${q}&limit=10`);
  const [err, setErr] = useState<Error | null>(null);
  const s = sum.data,
    o = ov.data,
    p = prev.data?.totals;
  const month = groupBy === 'month';

  const byPeriod = new Map((s?.rows ?? []).map((r) => [r.period, r]));
  const periods = !s ? [] : month ? s.rows.map((r) => r.period) : Array.from({ length: Math.min(daysBetween(from, to), 400) }, (_, i) => addDays(from, i));
  const series = periods.map((pd) => {
    const r = byPeriod.get(pd);
    return { label: shortPeriod(pd), onlineSale: Number(r?.onlineSale ?? 0), pos: Number(r?.pos ?? 0) };
  });
  const mix = s ? SOURCES.map((x) => ({ name: x.name, value: Number(s.totals[x.key]), color: x.color })) : [];
  const isCat = groupBy === 'category';
  const profitRows = profit.data?.rows ?? [];
  const profitSeries = isCat
    ? profitRows.map((r) => ({ label: r.group, revenue: Number(r.revenue), grossProfit: Number(r.grossProfit) }))
    : profitRows.map((r) => ({
        label: shortPeriod(r.group),
        revenue: Number(r.revenue),
        grossProfit: Number(r.grossProfit),
        netProfit: Number(r.netProfit ?? 0),
      }));
  const bestRows = (best.data ?? []).map((b) => ({ label: b.title, revenue: Number(b.revenue), units: Number(b.units) }));

  return (
    <div className="space-y-5">
      <Head title="Báo cáo doanh thu">
        <div className="flex gap-1">
          {PRESETS.map(([l, d]) => (
            <Mini
              key={l}
              onClick={() => setR([today(d), today()])}
              tone={from === today(d) && to === today() ? 'border-amber-600 bg-amber-50 text-amber-800' : ''}
            >
              {l}
            </Mini>
          ))}
          <Mini onClick={() => setR([`${today().slice(0, 8)}01`, today()])}>Tháng này</Mini>
        </div>
        <Range from={from} to={to} set={(f, t) => setR([f, t])} />
        <Select
          value={groupBy}
          onChange={setGroupBy}
          options={[
            ['day', 'Theo ngày'],
            ['month', 'Theo tháng'],
            ['category', 'Lãi theo danh mục'],
          ]}
        />
        <Mini onClick={() => download(`/api/admin/reports/accounting.xlsx?${q}`, `ke-toan-${from}_${to}.xlsx`).catch(setErr)}>⬇ Excel kế toán</Mini>
      </Head>
      <Err error={err ?? sum.error ?? profit.error ?? ov.error} />

      {s && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Tổng doanh thu"
            value={vnd(s.totals.total)}
            tone="text-amber-700"
            accent={COLORS.online}
            sub={<Delta cur={s.totals.total} prev={p?.total} />}
          />
          {o && (
            <Stat
              label="Đơn hoàn tất"
              value={`${o.completed} / ${o.orders}`}
              accent={COLORS.pos}
              sub={
                <span className="text-stone-400">
                  Hủy {o.cancelRate}% · Hoàn {o.returnRate}%
                </span>
              }
            />
          )}
          {o && <Stat label="Giá trị TB / đơn" value={vnd(o.avgOrderValue)} accent={COLORS.online} />}
          {o && (
            <Stat
              label="Giá trị tồn kho"
              value={vnd(o.inventory.stockValue)}
              accent={COLORS.muted}
              sub={
                <span className="text-stone-400">
                  Hết hàng {o.inventory.outOfStock} · Dưới mức tối thiểu {o.inventory.belowMin}
                </span>
              }
            />
          )}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCard title="Doanh thu theo nguồn" sub={month ? 'Theo tháng' : 'Theo ngày'} className="lg:col-span-2">
          <StackedBars data={series} series={SOURCES.map((x) => ({ key: x.key, name: x.name, color: x.color }))} />
        </ChartCard>
        <ChartCard title="Cơ cấu doanh thu" sub="Tỷ trọng các nguồn">
          <Donut data={mix} />
          <Legend2 data={mix} />
        </ChartCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard title={isCat ? 'Doanh thu & lãi gộp theo danh mục' : 'Doanh thu vs lợi nhuận bán sách'} sub={isCat ? 'Top danh mục' : 'Lãi gộp & lãi ròng'}>
          {isCat ? (
            <HBars
              data={profitSeries.slice(0, 10)}
              series={[
                { key: 'revenue', name: 'Doanh thu', color: COLORS.revenue },
                { key: 'grossProfit', name: 'Lãi gộp', color: COLORS.profit },
              ]}
            />
          ) : (
            <TrendArea
              data={profitSeries}
              series={[
                { key: 'revenue', name: 'Doanh thu', color: COLORS.revenue },
                { key: 'grossProfit', name: 'Lãi gộp', color: COLORS.pos },
                { key: 'netProfit', name: 'Lãi ròng', color: COLORS.profit },
              ]}
            />
          )}
        </ChartCard>
        <ChartCard title="Top 10 sách bán chạy" sub="Theo doanh thu">
          <HBars data={bestRows} series={[{ key: 'revenue', name: 'Doanh thu', color: COLORS.revenue }]} />
        </ChartCard>
      </div>

      <details className="rounded-xl border bg-white p-4 shadow-sm">
        <summary className="cursor-pointer text-sm font-semibold">Bảng số liệu chi tiết</summary>
        <div className="mt-4 space-y-4">
          {s && s.rows.length > 0 && (
            <Table head={['Kỳ', 'Online', 'POS', 'Tổng']}>
              {s.rows.map((r) => (
                <tr key={r.period}>
                  <td>{r.period}</td>
                  <td>{vnd(r.onlineSale)}</td>
                  <td>{vnd(r.pos)}</td>
                  <td className="font-medium">{vnd(r.total)}</td>
                </tr>
              ))}
            </Table>
          )}
          {profitRows.length > 0 && (
            <Table
              head={
                isCat
                  ? ['Danh mục', 'Số lượng', 'Doanh thu', 'Lãi gộp']
                  : ['Kỳ', 'Đơn', 'Doanh thu', 'Lãi gộp', 'Bù ship', 'Lỗ hoàn hàng', 'Phí TT', 'Đóng gói', 'Lãi ròng']
              }
            >
              {profitRows.map((r) =>
                isCat ? (
                  <tr key={r.group}>
                    <td>{r.group}</td>
                    <td>{Number(r.units)}</td>
                    <td>{vnd(Number(r.revenue))}</td>
                    <td>{vnd(Number(r.grossProfit))}</td>
                  </tr>
                ) : (
                  <tr key={r.group}>
                    <td>{r.group}</td>
                    <td>{r.orders}</td>
                    <td>{vnd(Number(r.revenue))}</td>
                    <td>{vnd(Number(r.grossProfit))}</td>
                    <td>{vnd(Number(r.shipSubsidy))}</td>
                    <td>{vnd(Number(r.returnLoss ?? 0))}</td>
                    <td>{vnd(Number(r.paymentFee))}</td>
                    <td>{vnd(Number(r.packagingCost))}</td>
                    <td className="font-medium">{vnd(r.netProfit ?? 0)}</td>
                  </tr>
                ),
              )}
            </Table>
          )}
          {best.data && best.data.length > 0 && (
            <Table head={['Sách', 'ISBN', 'Đã bán', 'Doanh thu']}>
              {best.data.map((b) => (
                <tr key={b.editionId}>
                  <td>{b.title}</td>
                  <td>{b.isbn}</td>
                  <td>{Number(b.units)}</td>
                  <td>{vnd(Number(b.revenue))}</td>
                </tr>
              ))}
            </Table>
          )}
        </div>
      </details>
    </div>
  );
}
