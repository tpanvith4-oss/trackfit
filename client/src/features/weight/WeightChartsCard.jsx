import { useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChartEmpty } from '../../components/charts/ChartEmpty.jsx';
import { ChartTabs } from '../../components/charts/ChartTabs.jsx';
import { AXIS_TICK, GRID_STROKE, TOOLTIP_CLASS } from '../../components/charts/chartTheme.js';
import { DonutChart } from '../../components/charts/DonutChart.jsx';
import { StatTile } from '../../components/charts/StatTile.jsx';
import { Card } from '../../components/ui/Card.jsx';
import { dateFromKey, getDayLabel, shiftDayKey } from '../../hooks/useSelectedDate.js';
import { dayKey } from '../../utils/date.js';

const COLORS = {
  raw: '#38bdf8',
  avg: '#818cf8',
  zone: '#34d399',
  loss: '#34d399',
  gain: '#fb923c',
  rest: 'var(--color-slate-700)',
};
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const round1 = (value) => Math.round(value * 10) / 10;
const round2 = (value) => Math.round(value * 100) / 100;

const RANGES = [
  { id: 30, label: '30 days' },
  { id: 90, label: '90 days' },
];
const CHARTS = [
  { id: 'trend', label: 'Trend' },
  { id: 'weekly', label: 'Weekly change' },
];

/** One point per day (mean of that day's weigh-ins) plus a 7-day rolling average. */
export function buildDailySeries(entries) {
  const byDay = new Map();
  for (const entry of entries ?? []) {
    const weight = Number(entry?.weightKg);
    if (!entry?.loggedAt || !Number.isFinite(weight)) continue;
    const key = dayKey(entry.loggedAt);
    byDay.set(key, [...(byDay.get(key) ?? []), weight]);
  }
  const days = [...byDay.entries()]
    .map(([key, weights]) => ({ key, weight: weights.reduce((a, b) => a + b, 0) / weights.length }))
    .sort((a, b) => (a.key < b.key ? -1 : 1));

  return days.map((day) => {
    const windowStart = shiftDayKey(day.key, -6);
    const windowDays = days.filter((d) => d.key >= windowStart && d.key <= day.key);
    const avg = windowDays.reduce((sum, d) => sum + d.weight, 0) / windowDays.length;
    return {
      key: day.key,
      label: shortDate.format(dateFromKey(day.key)),
      weight: round1(day.weight),
      avg: round2(avg),
    };
  });
}

/** Average weight for each 7-day block ending on `endKey`, and the change from the block before. */
export function buildWeeklyChanges(series, endKey, weeks) {
  const blocks = [];
  for (let i = weeks - 1; i >= 0; i -= 1) {
    const end = shiftDayKey(endKey, -7 * i);
    const start = shiftDayKey(end, -6);
    const inBlock = series.filter((d) => d.key >= start && d.key <= end);
    blocks.push({
      key: end,
      label: shortDate.format(dateFromKey(end)),
      avg: inBlock.length ? inBlock.reduce((s, d) => s + d.weight, 0) / inBlock.length : null,
      count: inBlock.length,
    });
  }
  return blocks.slice(1).map((block, index) => {
    const prev = blocks[index];
    const change = block.avg != null && prev.avg != null ? round2(block.avg - prev.avg) : null;
    return { ...block, avg: block.avg != null ? round2(block.avg) : null, change };
  });
}

function TrendTooltip({ active, payload }) {
  const point = active ? payload?.[0]?.payload : null;
  if (!point) return null;
  return (
    <div className={TOOLTIP_CLASS}>
      <p className="font-semibold text-slate-100">{point.label}</p>
      <p className="tabular-nums">Scale {point.weight} kg</p>
      <p className="tabular-nums text-slate-400">7-day avg {point.avg} kg</p>
    </div>
  );
}

function WeeklyTooltip({ active, payload }) {
  const point = active ? payload?.[0]?.payload : null;
  if (!point) return null;
  return (
    <div className={TOOLTIP_CLASS}>
      <p className="font-semibold text-slate-100">Week to {point.label}</p>
      <p className="tabular-nums">
        {point.change == null ? 'Not enough weigh-ins' : `${point.change > 0 ? '+' : ''}${point.change} kg vs week before`}
      </p>
      {point.avg != null && <p className="tabular-nums text-slate-400">Average {point.avg} kg</p>}
    </div>
  );
}

/** Weight trend with rolling average and target zone, plus week-over-week change bars. */
export function WeightChartsCard({ entries, selectedDate, protocol, isLoading }) {
  const [range, setRange] = useState(30);
  const [chart, setChart] = useState('trend');
  const { targetMinKg, targetMaxKg } = protocol;

  const series = useMemo(() => buildDailySeries(entries), [entries]);
  const oldestKey = shiftDayKey(selectedDate, -(range - 1));
  const visible = series.filter((d) => d.key >= oldestKey && d.key <= selectedDate);
  const weekly = useMemo(() => buildWeeklyChanges(series, selectedDate, range === 30 ? 5 : 13), [series, selectedDate, range]);

  const values = visible.flatMap((d) => [d.weight, d.avg]).concat([targetMinKg, targetMaxKg].filter(Number.isFinite));
  const domain = values.length ? [Math.floor(Math.min(...values) - 0.5), Math.ceil(Math.max(...values) + 0.5)] : [0, 1];

  return (
    <Card title="Weight trend" subtitle={`Through ${getDayLabel(selectedDate)}`}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex gap-1">
          {RANGES.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setRange(option.id)}
              className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                range === option.id ? 'bg-slate-100 text-slate-950' : 'bg-slate-800/60 text-slate-400 hover:text-slate-200'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-slate-500">{visible.length} weigh-in days</span>
      </div>
      <ChartTabs tabs={CHARTS} value={chart} onChange={setChart} label="Weight chart" />

      {isLoading ? (
        <div className="h-52 animate-pulse rounded-xl bg-slate-800/40" aria-busy="true" />
      ) : chart === 'trend' ? (
        visible.length === 0 ? (
          <ChartEmpty>No weigh-ins in this range yet.</ChartEmpty>
        ) : (
          <>
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={visible} margin={{ top: 10, right: 8, bottom: 0, left: -14 }}>
                  <defs>
                    <linearGradient id="weight-avg-fill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={COLORS.avg} stopOpacity={0.35} />
                      <stop offset="100%" stopColor={COLORS.avg} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="3 3" />
                  <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} minTickGap={24} />
                  <YAxis domain={domain} tick={AXIS_TICK} axisLine={false} tickLine={false} allowDecimals={false} width={40} />
                  <Tooltip content={<TrendTooltip />} cursor={{ stroke: 'var(--color-slate-700)' }} />
                  {Number.isFinite(targetMinKg) && Number.isFinite(targetMaxKg) && (
                    <ReferenceArea
                      y1={targetMinKg}
                      y2={targetMaxKg}
                      fill={COLORS.zone}
                      fillOpacity={0.12}
                      stroke={COLORS.zone}
                      strokeOpacity={0.35}
                      strokeDasharray="4 4"
                      label={{ value: 'Target zone', position: 'insideBottomLeft', fill: COLORS.zone, fontSize: 10 }}
                    />
                  )}
                  <Area type="monotone" dataKey="avg" stroke={COLORS.avg} strokeWidth={2.5} fill="url(#weight-avg-fill)" dot={false} animationDuration={900} />
                  <Line
                    type="linear"
                    dataKey="weight"
                    stroke={COLORS.raw}
                    strokeOpacity={0.45}
                    strokeWidth={1}
                    dot={{ r: 3, fill: COLORS.raw, strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                    animationDuration={900}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1">
                <span className="size-2 rounded-full" style={{ backgroundColor: COLORS.raw }} /> Daily weigh-in
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-0.5 w-3 rounded-full" style={{ backgroundColor: COLORS.avg }} /> 7-day average
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="size-2 rounded-sm" style={{ backgroundColor: COLORS.zone, opacity: 0.5 }} /> Target zone
              </span>
            </p>
          </>
        )
      ) : weekly.every((w) => w.change == null) ? (
        <ChartEmpty>Weigh in across two weeks to see weekly change.</ChartEmpty>
      ) : (
        <>
          <div className="h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={weekly} margin={{ top: 10, right: 8, bottom: 0, left: -14 }}>
                <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="3 3" />
                <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} minTickGap={12} />
                <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={40} domain={[(min) => Math.min(-0.8, Math.floor(min * 10) / 10), (max) => Math.max(0.4, Math.ceil(max * 10) / 10)]} />
                <Tooltip content={<WeeklyTooltip />} cursor={{ fill: 'var(--color-slate-800)', opacity: 0.35 }} />
                <ReferenceArea y1={-0.6} y2={-0.4} fill={COLORS.zone} fillOpacity={0.12} label={{ value: 'Target pace', position: 'insideTopLeft', fill: COLORS.zone, fontSize: 10 }} />
                <ReferenceLine y={0} stroke="var(--color-slate-600)" />
                <Bar dataKey="change" radius={[6, 6, 6, 6]} maxBarSize={26} animationDuration={800}>
                  {weekly.map((week) => (
                    <Cell key={week.key} fill={week.change == null ? COLORS.rest : week.change <= 0 ? COLORS.loss : COLORS.gain} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-2 text-[11px] text-slate-400">Green bars are weeks you lost weight. The shaded band is the 0.4–0.6 kg a week target pace.</p>
        </>
      )}
    </Card>
  );
}

/** Donut of progress from the starting weight to the top of the target zone. */
export function WeightGoalCard({ stats, protocol }) {
  const { baselineKg, targetMaxKg } = protocol;
  const current = stats.currentAvg ?? stats.latest?.weightKg ?? null;
  const total = Math.max(0.1, baselineKg - targetMaxKg);
  const lost = current != null ? Math.max(0, Math.min(total, baselineKg - current)) : 0;
  const toGo = current != null ? Math.max(0, current - targetMaxKg) : total;
  const pct = Math.round((lost / total) * 100);
  const weeklyRate = stats.weeklyDelta != null && stats.weeklyDelta < 0 ? -stats.weeklyDelta : null;
  const weeksLeft = weeklyRate && toGo > 0 ? Math.ceil(toGo / weeklyRate) : null;

  return (
    <Card title="Goal progress" subtitle={`From ${baselineKg} kg to ${targetMaxKg} kg`}>
      <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3">
        <DonutChart
          height={150}
          thickness={16}
          legend={false}
          unit="kg"
          centerValue={`${current == null ? 0 : pct}%`}
          centerLabel="done"
          segments={[
            { key: 'lost', label: 'Lost', value: lost, color: COLORS.loss },
            { key: 'left', label: 'To go', value: toGo, color: 'var(--color-slate-700)' },
          ]}
        />
        <div className="grid gap-2">
          <StatTile label="Lost so far" value={current != null ? lost : null} decimals={1} suffix="kg" tone="emerald" />
          <StatTile label="To go" value={current != null ? toGo : null} decimals={1} suffix="kg" tone="sky" />
          <StatTile
            label="At this pace"
            value={toGo <= 0 && current != null ? 0 : weeksLeft}
            suffix={weeksLeft === 1 ? 'week' : 'weeks'}
            caption={weeklyRate ? `${weeklyRate.toFixed(2)} kg a week` : 'Needs two weeks of logs'}
            tone="amber"
          />
        </div>
      </div>
    </Card>
  );
}
