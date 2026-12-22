import { useMemo, useState } from 'react';
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { workoutsApi } from '../../api/workoutsApi.js';
import { ChartEmpty } from '../../components/charts/ChartEmpty.jsx';
import { ChartTabs } from '../../components/charts/ChartTabs.jsx';
import { AXIS_TICK, formatInt, GRID_STROKE, TOOLTIP_CLASS } from '../../components/charts/chartTheme.js';
import { DonutChart } from '../../components/charts/DonutChart.jsx';
import { StatTile } from '../../components/charts/StatTile.jsx';
import { Card } from '../../components/ui/Card.jsx';
import { useAsyncData } from '../../hooks/useAsyncData.js';
import { addDays, startOfToday } from '../../utils/date.js';

const WEEKS = 6;
const MUSCLE_GROUPS = [
  { key: 'chest', label: 'Chest', color: '#fb7185', muscles: ['CHEST'] },
  { key: 'back', label: 'Back', color: '#38bdf8', muscles: ['LATS', 'UPPER_BACK', 'SPINAL_ERECTORS'] },
  { key: 'shoulders', label: 'Shoulders', color: '#fbbf24', muscles: ['FRONT_DELTS', 'SIDE_DELTS', 'REAR_DELTS'] },
  { key: 'arms', label: 'Arms', color: '#818cf8', muscles: ['BICEPS', 'TRICEPS'] },
  { key: 'legs', label: 'Legs', color: '#34d399', muscles: ['QUADS', 'HAMSTRINGS', 'GLUTES', 'CALVES'] },
  { key: 'core', label: 'Core', color: '#a78bfa', muscles: ['RECTUS_ABDOMINIS', 'OBLIQUES', 'TVA'] },
];
const groupOf = (muscle) => MUSCLE_GROUPS.find((g) => g.muscles.includes(muscle))?.key ?? 'core';
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

const TABS = [
  { id: 'weekly', label: 'Weekly volume' },
  { id: 'muscles', label: 'Muscle split' },
];

const workingSets = (session) => (session.sets ?? []).filter((set) => set.isCompleted !== false && !set.isWarmup);
const setVolume = (set) => (Number(set.weightKg) || 0) * (Number(set.reps) || 0);

function WeekTooltip({ active, payload }) {
  const point = active ? payload?.[0]?.payload : null;
  if (!point) return null;
  return (
    <div className={TOOLTIP_CLASS}>
      <p className="font-semibold text-slate-100">Week of {point.label}</p>
      <p className="tabular-nums">{formatInt(point.volume)} kg lifted</p>
      <p className="tabular-nums text-slate-400">
        {point.sessions} sessions · {point.sets} sets
      </p>
    </div>
  );
}

/** Training overview: this week's numbers, six weeks of volume, and a donut of sets by muscle group. */
export function TrainingInsightsCard({ refreshKey }) {
  const [tab, setTab] = useState('weekly');
  const { data, loading, error } = useAsyncData((signal) => workoutsApi.list({ limit: 60 }, { signal }), [refreshKey]);
  const sessions = useMemo(() => (Array.isArray(data) ? data : []), [data]);

  const { weeks, thisWeek, muscleSegments, muscleSets } = useMemo(() => {
    const today = startOfToday();
    const weekStarts = Array.from({ length: WEEKS }, (_, i) => addDays(today, -7 * (WEEKS - 1 - i) - 6));
    const buckets = weekStarts.map((start) => ({
      key: start.toISOString(),
      label: shortDate.format(start),
      start,
      end: addDays(start, 7),
      volume: 0,
      sets: 0,
      sessions: 0,
    }));
    const muscleCounts = Object.fromEntries(MUSCLE_GROUPS.map((g) => [g.key, 0]));
    const twoWeeksAgo = addDays(today, -13);

    for (const session of sessions) {
      const startedAt = new Date(session.startedAt);
      const sets = workingSets(session);
      const bucket = buckets.find((b) => startedAt >= b.start && startedAt < b.end);
      if (bucket && sets.length > 0) {
        bucket.sessions += 1;
        bucket.sets += sets.length;
        bucket.volume += sets.reduce((sum, set) => sum + setVolume(set), 0);
      }
      if (startedAt >= twoWeeksAgo) {
        for (const set of sets) muscleCounts[groupOf(set.primaryMuscle)] += 1;
      }
    }

    const segments = MUSCLE_GROUPS.map((g) => ({ key: g.key, label: g.label, color: g.color, value: muscleCounts[g.key] }));
    return {
      weeks: buckets.map((b) => ({ ...b, volume: Math.round(b.volume) })),
      thisWeek: buckets.at(-1),
      muscleSegments: segments,
      muscleSets: segments.reduce((s, g) => s + g.value, 0),
    };
  }, [sessions]);

  const hasAny = weeks.some((w) => w.sets > 0);

  return (
    <Card title="Training overview" subtitle="Last 7 days and recent weeks">
      <div className="mb-3 grid grid-cols-3 gap-2">
        <StatTile label="Sessions" value={loading && !data ? null : thisWeek.sessions} caption="Last 7 days" tone="emerald" />
        <StatTile label="Working sets" value={loading && !data ? null : thisWeek.sets} caption="Last 7 days" tone="indigo" />
        <StatTile
          label="Volume"
          value={loading && !data ? null : thisWeek.volume / 1000}
          decimals={1}
          suffix="t"
          caption="Weight × reps"
          tone="sky"
        />
      </div>

      <ChartTabs tabs={TABS} value={tab} onChange={setTab} label="Training chart" />

      {loading && !data ? (
        <div className="h-48 animate-pulse rounded-xl bg-slate-800/40" aria-busy="true" />
      ) : error ? (
        <ChartEmpty>Couldn’t load your training history.</ChartEmpty>
      ) : !hasAny ? (
        <ChartEmpty>Log a few sessions to see your training trends.</ChartEmpty>
      ) : tab === 'weekly' ? (
        <>
        <div className="h-44">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={weeks} margin={{ top: 12, right: 0, bottom: 0, left: -14 }}>
              <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="3 3" />
              <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} />
              <YAxis
                yAxisId="volume"
                tick={AXIS_TICK}
                axisLine={false}
                tickLine={false}
                width={44}
                tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 100) / 10}t` : String(v))}
              />
              <YAxis yAxisId="sessions" orientation="right" hide domain={[0, (max) => Math.max(7, max + 1)]} />
              <Tooltip content={<WeekTooltip />} cursor={{ fill: 'var(--color-slate-800)', opacity: 0.35 }} />
              <Bar yAxisId="volume" dataKey="volume" radius={[8, 8, 3, 3]} maxBarSize={34} animationDuration={800}>
                {weeks.map((week, index) => (
                  <Cell key={week.key} fill="#34d399" fillOpacity={index === weeks.length - 1 ? 1 : 0.6} />
                ))}
              </Bar>
              <Line
                yAxisId="sessions"
                type="monotone"
                dataKey="sessions"
                stroke="#fbbf24"
                strokeWidth={2}
                dot={{ r: 3, fill: '#fbbf24', strokeWidth: 0 }}
                animationDuration={800}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
          <p className="mt-2 flex gap-3 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <span className="size-2 rounded-full bg-emerald-400" /> Volume
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-0.5 w-3 rounded-full bg-amber-400" /> Sessions
            </span>
          </p>
        </>
      ) : (
        <DonutChart segments={muscleSegments} centerValue={formatInt(muscleSets)} centerLabel="sets · 14 days" unit="sets" />
      )}
    </Card>
  );
}
