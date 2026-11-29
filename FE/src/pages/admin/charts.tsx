import type { ReactNode } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { vnd } from '../../format';

export const COLORS = { online: '#d97706', pos: '#0284c7', penalty: '#e11d48', profit: '#059669', revenue: '#d97706', muted: '#a8a29e' };

const compact = (n: number) =>
  Math.abs(n) >= 1e9
    ? `${+(n / 1e9).toFixed(1)} tỷ`
    : Math.abs(n) >= 1e6
      ? `${+(n / 1e6).toFixed(1)} tr`
      : Math.abs(n) >= 1e3
        ? `${Math.round(n / 1e3)}k`
        : String(n);
export const shortPeriod = (p: string) => (p.length === 10 ? `${p.slice(8)}/${p.slice(5, 7)}` : `${p.slice(5)}/${p.slice(2, 4)}`);

const tip = { formatter: (v: unknown) => vnd(Number(v)), contentStyle: { borderRadius: 8, fontSize: 12, border: '1px solid #e7e5e4' } };
const axis = { tick: { fontSize: 11, fill: '#78716c' }, tickLine: false, axisLine: false } as const;

export const ChartCard = ({ title, sub, children, className = '' }: { title: string; sub?: string; children: ReactNode; className?: string }) => (
  <div className={`rounded-xl border bg-white p-4 shadow-sm ${className}`}>
    <div className="mb-3">
      <h2 className="text-sm font-semibold text-stone-800">{title}</h2>
      {sub && <p className="text-xs text-stone-400">{sub}</p>}
    </div>
    {children}
  </div>
);

const NoData = () => <p className="flex h-full items-center justify-center text-sm text-stone-400">Chưa có dữ liệu trong khoảng này</p>;

export function StackedBars({
  data,
  series,
  height = 280,
}: {
  data: Record<string, number | string>[];
  series: { key: string; name: string; color: string }[];
  height?: number;
}) {
  if (!data.length)
    return (
      <div style={{ height }}>
        <NoData />
      </div>
    );
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ left: -8, right: 4 }}>
        <CartesianGrid vertical={false} stroke="#f5f5f4" />
        <XAxis dataKey="label" {...axis} interval="preserveStartEnd" minTickGap={16} />
        <YAxis {...axis} tickFormatter={compact} width={52} />
        <Tooltip {...tip} cursor={{ fill: '#fafaf9' }} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
        {series.map((s) => (
          <Bar key={s.key} dataKey={s.key} name={s.name} stackId="a" fill={s.color} radius={0} maxBarSize={36} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function TrendArea({
  data,
  series,
  height = 260,
}: {
  data: Record<string, number | string>[];
  series: { key: string; name: string; color: string }[];
  height?: number;
}) {
  if (!data.length)
    return (
      <div style={{ height }}>
        <NoData />
      </div>
    );
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ left: -8, right: 4 }}>
        <defs>
          {series.map((s) => (
            <linearGradient key={s.key} id={`g-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity={0.3} />
              <stop offset="100%" stopColor={s.color} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid vertical={false} stroke="#f5f5f4" />
        <XAxis dataKey="label" {...axis} interval="preserveStartEnd" minTickGap={16} />
        <YAxis {...axis} tickFormatter={compact} width={52} />
        <Tooltip {...tip} />
        <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
        {series.map((s) => (
          <Area key={s.key} type="monotone" dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2} fill={`url(#g-${s.key})`} />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function Donut({ data, height = 240 }: { data: { name: string; value: number; color: string }[]; height?: number }) {
  const rows = data.filter((d) => d.value > 0);
  const total = rows.reduce((s, d) => s + d.value, 0);
  if (!total)
    return (
      <div style={{ height }}>
        <NoData />
      </div>
    );
  return (
    <div className="relative" style={{ height }}>
      <ResponsiveContainer>
        <PieChart>
          <Pie data={rows} dataKey="value" nameKey="name" innerRadius="62%" outerRadius="88%" paddingAngle={2} stroke="none">
            {rows.map((d) => (
              <Cell key={d.name} fill={d.color} />
            ))}
          </Pie>
          <Tooltip {...tip} />
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xs text-stone-400">Tổng</span>
        <span className="text-base font-semibold">{compact(total)}</span>
      </div>
    </div>
  );
}

export function Legend2({ data }: { data: { name: string; value: number; color: string }[] }) {
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  return (
    <ul className="mt-2 space-y-1 text-xs">
      {data.map((d) => (
        <li key={d.name} className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full" style={{ background: d.color }} />
          <span className="flex-1 text-stone-600">{d.name}</span>
          <span className="font-medium">{Math.round((d.value / total) * 100)}%</span>
        </li>
      ))}
    </ul>
  );
}

export function HBars({
  data,
  series,
  height,
}: {
  data: Record<string, number | string>[];
  series: { key: string; name: string; color: string }[];
  height?: number;
}) {
  const h = height ?? Math.max(180, data.length * (series.length > 1 ? 44 : 30) + 30);
  if (!data.length)
    return (
      <div style={{ height: 180 }}>
        <NoData />
      </div>
    );
  return (
    <ResponsiveContainer width="100%" height={h}>
      <BarChart data={data} layout="vertical" margin={{ left: 0, right: 12 }}>
        <CartesianGrid horizontal={false} stroke="#f5f5f4" />
        <XAxis type="number" {...axis} tickFormatter={compact} />
        <YAxis type="category" dataKey="label" {...axis} width={150} tickFormatter={(v: string) => (v.length > 24 ? `${v.slice(0, 23)}…` : v)} />
        <Tooltip {...tip} cursor={{ fill: '#fafaf9' }} />
        {series.length > 1 && <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />}
        {series.map((s) => (
          <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} radius={[0, 4, 4, 0]} maxBarSize={18} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}
