import { useMemo, useState } from 'react';
import {
  Area,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { foodApi } from '../../api/foodApi.js';
import { ChartTabs } from '../../components/charts/ChartTabs.jsx';
import { AXIS_TICK, formatInt, GRID_STROKE, TOOLTIP_CLASS } from '../../components/charts/chartTheme.js';
import { DonutChart } from '../../components/charts/DonutChart.jsx';
import { StatTile } from '../../components/charts/StatTile.jsx';
import { Card } from '../../components/ui/Card.jsx';
import { useAsyncData } from '../../hooks/useAsyncData.js';
import { dateFromKey, getDayLabel, shiftDayKey } from '../../hooks/useSelectedDate.js';
import { dayKey } from '../../utils/date.js';
import { MEAL_TYPES } from './constants.js';

const DAYS = 7;
const COLORS = {
  under: '#34d399',
  over: '#fb923c',
  empty: 'var(--color-slate-700)',
  protein: '#818cf8',
  goal: 'var(--color-slate-400)',
};
const MEAL_COLORS = { BREAKFAST: '#fbbf24', LUNCH: '#34d399', SNACK: '#818cf8', DINNER: '#38bdf8' };
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' });

const TABS = [
  { id: 'calories', label: 'Calories' },
  { id: 'protein', label: 'Protein' },
  { id: 'meals', label: 'Meals' },
];

function DayTooltip({ active, payload, targets }) {
  const point = active ? payload?.[0]?.payload : null;
  if (!point) return null;
  return (
    <div className={TOOLTIP_CLASS}>
      <p className="font-semibold text-slate-100">{point.fullLabel}</p>
      <p className="tabular-nums">{formatInt(point.calories)} kcal · goal {formatInt(targets.calories)}</p>
      <p className="tabular-nums text-slate-400">
        P {formatInt(point.proteinG)} g · C {formatInt(point.carbsG)} g · F {formatInt(point.fatG)} g
      </p>
    </div>
  );
}

function sumEntries(entries) {
  return entries.reduce(
    (acc, entry) => ({
      calories: acc.calories + (Number(entry.calories) || 0),
      proteinG: acc.proteinG + (Number(entry.proteinG) || 0),
      carbsG: acc.carbsG + (Number(entry.carbsG) || 0),
      fatG: acc.fatG + (Number(entry.fatG) || 0),
      count: acc.count + 1,
    }),
    { calories: 0, proteinG: 0, carbsG: 0, fatG: 0, count: 0 },
  );
}

/**
 * Seven-day food trends for the Food tab: calories against the goal, protein against its target,
 * and a donut of the selected day's calories by meal. The selected day uses the live list, so a
 * meal shows up here the moment it's logged.
 */
/** `entries` (the selected day's meals) is optional: without it the day comes from the fetched range. */
export function FoodTrendsCard({ selectedDate, entries, targets }) {
  const [tab, setTab] = useState('calories');
  const startKey = shiftDayKey(selectedDate, -(DAYS - 1));
  const { data, loading } = useAsyncData(
    (signal) => foodApi.getFoodLogsRange(startKey, selectedDate, 200, { signal }),
    [startKey, selectedDate],
  );

  const dayEntries = useMemo(
    () => entries ?? (data?.data ?? []).filter((entry) => dayKey(entry.loggedAt) === selectedDate),
    [data, entries, selectedDate],
  );

  const days = useMemo(() => {
    const byDay = new Map();
    for (const entry of data?.data ?? []) {
      const key = dayKey(entry.loggedAt);
      if (key === selectedDate) continue;
      byDay.set(key, [...(byDay.get(key) ?? []), entry]);
    }
    byDay.set(selectedDate, dayEntries);
    return Array.from({ length: DAYS }, (_, index) => {
      const key = shiftDayKey(startKey, index);
      const totals = sumEntries(byDay.get(key) ?? []);
      const date = dateFromKey(key);
      return {
        key,
        label: weekday.format(date),
        fullLabel: getDayLabel(key),
        ...totals,
        calories: Math.round(totals.calories),
        proteinG: Math.round(totals.proteinG * 10) / 10,
      };
    });
  }, [data, dayEntries, selectedDate, startKey]);

  const logged = days.filter((day) => day.calories > 0);
  const avgCalories = logged.length ? logged.reduce((s, d) => s + d.calories, 0) / logged.length : null;
  const avgProtein = logged.length ? logged.reduce((s, d) => s + d.proteinG, 0) / logged.length : null;
  const onGoal = logged.filter((d) => Math.abs(d.calories - targets.calories) <= targets.calories * 0.1).length;

  const mealSegments = useMemo(
    () =>
      MEAL_TYPES.map(({ value, label }) => ({
        key: value,
        label,
        color: MEAL_COLORS[value],
        value: dayEntries.filter((entry) => entry.mealType === value).reduce((s, e) => s + (Number(e.calories) || 0), 0),
      })),
    [dayEntries],
  );
  const dayTotal = mealSegments.reduce((s, m) => s + m.value, 0);
  const yMax = Math.max(targets.calories * 1.2, ...days.map((d) => d.calories)) || 100;

  return (
    <Card title="Food trends" subtitle={`Last 7 days through ${getDayLabel(selectedDate)}`}>
      <div className="mb-3 grid grid-cols-3 gap-2">
        <StatTile label="Avg kcal" value={avgCalories} suffix="kcal" caption={`Goal ${formatInt(targets.calories)}`} />
        <StatTile label="Avg protein" value={avgProtein} suffix="g" caption={`Target ${targets.proteinG} g`} tone="indigo" />
        <StatTile label="On goal" value={logged.length ? onGoal : null} suffix={`/${logged.length}`} caption="Within 10%" tone="emerald" />
      </div>

      <ChartTabs tabs={TABS} value={tab} onChange={setTab} label="Food chart" />

      {loading && !data ? (
        <div className="h-48 animate-pulse rounded-xl bg-slate-800/40" aria-busy="true" />
      ) : tab === 'meals' ? (
        <DonutChart
          segments={mealSegments}
          centerValue={formatInt(dayTotal)}
          centerLabel={`kcal · ${getDayLabel(selectedDate)}`}
          unit="kcal"
        />
      ) : (
        <div className="h-48">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={days} margin={{ top: 14, right: 6, bottom: 0, left: -14 }}>
              <defs>
                <linearGradient id="food-protein-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={COLORS.protein} stopOpacity={0.45} />
                  <stop offset="100%" stopColor={COLORS.protein} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="3 3" />
              <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} />
              {tab === 'calories' ? (
                <>
                  <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} allowDecimals={false} domain={[0, Math.ceil(yMax / 100) * 100]} width={44} />
                  <Tooltip content={<DayTooltip targets={targets} />} cursor={{ fill: 'var(--color-slate-800)', opacity: 0.35 }} />
                  <ReferenceLine
                    y={targets.calories}
                    stroke={COLORS.goal}
                    strokeDasharray="4 4"
                    label={{ value: 'Goal', position: 'insideTopRight', fill: 'var(--color-slate-400)', fontSize: 10 }}
                  />
                  <Bar dataKey="calories" radius={[8, 8, 3, 3]} maxBarSize={30} animationDuration={800}>
                    {days.map((day) => (
                      <Cell
                        key={day.key}
                        fill={day.calories <= 0 ? COLORS.empty : day.calories > targets.calories * 1.1 ? COLORS.over : COLORS.under}
                        fillOpacity={day.key === selectedDate ? 1 : 0.75}
                      />
                    ))}
                  </Bar>
                </>
              ) : (
                <>
                  <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} allowDecimals={false} width={44} domain={[0, (max) => Math.ceil(Math.max(max, targets.proteinG * 1.15) / 10) * 10]} />
                  <Tooltip content={<DayTooltip targets={targets} />} cursor={{ stroke: 'var(--color-slate-700)' }} />
                  <ReferenceLine
                    y={targets.proteinG}
                    stroke={COLORS.goal}
                    strokeDasharray="4 4"
                    label={{ value: `${targets.proteinG} g`, position: 'insideTopRight', fill: 'var(--color-slate-400)', fontSize: 10 }}
                  />
                  <Area
                    type="monotone"
                    dataKey="proteinG"
                    stroke={COLORS.protein}
                    strokeWidth={2.5}
                    fill="url(#food-protein-fill)"
                    dot={{ r: 3, fill: COLORS.protein, strokeWidth: 0 }}
                    activeDot={{ r: 5 }}
                    animationDuration={800}
                  />
                </>
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
      {tab === 'calories' && (
        <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1">
            <span className="size-2 rounded-full" style={{ backgroundColor: COLORS.under }} /> At or under goal
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="size-2 rounded-full" style={{ backgroundColor: COLORS.over }} /> More than 10% over
          </span>
        </p>
      )}
    </Card>
  );
}
