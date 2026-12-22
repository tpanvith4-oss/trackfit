import { useEffect, useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { workoutsApi } from '../../api/workoutsApi.js';
import { ChartEmpty } from '../../components/charts/ChartEmpty.jsx';
import { AXIS_TICK, GRID_STROKE, TOOLTIP_CLASS, toNumber } from '../../components/charts/chartTheme.js';

const BAR_COLOR = '#34d399';
const LINE_COLOR = '#818cf8';
/** Epley estimate of a one-rep max from the day's best set. */
const estimateOneRepMax = (weight, reps) => (weight > 0 && reps > 0 ? Math.round(weight * (1 + reps / 30) * 10) / 10 : 0);
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

function VolumeTooltip({ active, payload }) {
  const point = active ? payload?.[0]?.payload : null;
  if (!point) return null;
  return (
    <div className={TOOLTIP_CLASS}>
      <p className="font-semibold text-slate-100">{point.volumeKg} kg volume</p>
      <p>
        {point.sets} sets · top {point.topWeightKg} kg × {point.topReps}
      </p>
      {point.oneRepMax > 0 && <p className="text-indigo-300">Est. 1-rep max {point.oneRepMax} kg</p>}
      <p className="text-slate-500">{point.label}</p>
    </div>
  );
}

/** Volume (weight × reps) bars and estimated 1-rep max line for one exercise over recent sessions. */
export function WorkoutAnalyticsChart({ exerciseName }) {
  const [points, setPoints] = useState([]);
  const [loading, setLoading] = useState(Boolean(exerciseName));
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!exerciseName) {
      setPoints([]);
      setLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    workoutsApi
      .history(exerciseName, { days: 60, signal: controller.signal })
      .then((data) => {
        const next = (data?.points ?? []).map((row) => {
          const at = new Date(`${row.date}T00:00:00`);
          return {
            ...row,
            ts: at.getTime(),
            label: shortDate.format(at),
            volumeKg: Math.round(toNumber(row.volumeKg) * 10) / 10,
            oneRepMax: estimateOneRepMax(toNumber(row.topWeightKg), toNumber(row.topReps)),
          };
        });
        setPoints(next);
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        setError(err);
        setPoints([]);
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [exerciseName]);

  if (!exerciseName) return null;
  if (loading) return <div className="h-44 animate-pulse rounded-xl bg-slate-800/40" aria-busy="true" />;
  if (error) return <ChartEmpty>Couldn’t load volume history.</ChartEmpty>;
  if (points.length === 0) return <ChartEmpty>Log a few sets to see volume progression.</ChartEmpty>;

  const first = points[0];
  const last = points.at(-1);
  const volumeChange = points.length > 1 && first.volumeKg > 0 ? Math.round(((last.volumeKg - first.volumeKg) / first.volumeKg) * 100) : null;
  const showOneRepMax = points.some((p) => p.oneRepMax > 0);

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-xs">
        <span className="text-slate-400">
          Last session <span className="font-semibold tabular-nums text-slate-100">{last.volumeKg} kg</span>
        </span>
        {showOneRepMax && (
          <span className="text-slate-400">
            Est. 1RM <span className="font-semibold tabular-nums text-indigo-300">{last.oneRepMax} kg</span>
          </span>
        )}
        {volumeChange != null && (
          <span className={`font-semibold tabular-nums ${volumeChange >= 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
            {volumeChange >= 0 ? '+' : ''}
            {volumeChange}% since {first.label}
          </span>
        )}
      </div>
      <div className="h-44">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={{ top: 8, right: 0, bottom: 0, left: -16 }}>
            <CartesianGrid vertical={false} stroke={GRID_STROKE} strokeDasharray="3 3" />
            <XAxis dataKey="label" tick={AXIS_TICK} axisLine={false} tickLine={false} minTickGap={28} />
            <YAxis yAxisId="volume" tick={AXIS_TICK} axisLine={false} tickLine={false} allowDecimals={false} width={40} />
            <YAxis yAxisId="orm" orientation="right" hide domain={['dataMin - 5', 'dataMax + 5']} />
            <Tooltip content={<VolumeTooltip />} cursor={{ fill: 'var(--color-slate-800)', opacity: 0.35 }} />
            <Bar yAxisId="volume" dataKey="volumeKg" fill={BAR_COLOR} fillOpacity={0.75} radius={[6, 6, 2, 2]} maxBarSize={22} animationDuration={800} />
            {showOneRepMax && (
              <Line
                yAxisId="orm"
                type="monotone"
                dataKey="oneRepMax"
                stroke={LINE_COLOR}
                strokeWidth={2.5}
                dot={points.length <= 14 ? { r: 3, fill: LINE_COLOR, strokeWidth: 0 } : false}
                activeDot={{ r: 5 }}
                animationDuration={800}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 flex gap-3 text-[11px] text-slate-400">
        <span className="inline-flex items-center gap-1">
          <span className="size-2 rounded-sm" style={{ backgroundColor: BAR_COLOR }} /> Volume (weight × reps)
        </span>
        {showOneRepMax && (
          <span className="inline-flex items-center gap-1">
            <span className="h-0.5 w-3 rounded-full" style={{ backgroundColor: LINE_COLOR }} /> Estimated 1-rep max
          </span>
        )}
      </p>
    </div>
  );
}
