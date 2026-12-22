import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { formatInt, toNumber, TOOLTIP_CLASS } from './chartTheme.js';

function SliceTooltip({ active, payload, unit }) {
  const slice = active ? payload?.[0]?.payload : null;
  if (!slice || slice.key === 'empty') return null;
  return (
    <div className={TOOLTIP_CLASS}>
      <p className="font-semibold text-slate-100">{slice.label}</p>
      <p className="tabular-nums">
        {formatInt(slice.value)} {unit} · {slice.pct}%
      </p>
    </div>
  );
}

/**
 * Generic donut: `segments` = [{ key, label, value, color }]. Shows a centre value and a legend with
 * each slice's share. Empty data renders a quiet grey ring instead of nothing.
 */
export function DonutChart({ segments, centerValue, centerLabel, unit = '', height = 176, thickness = 18, legend = true }) {
  const rows = (segments ?? []).map((segment) => ({ ...segment, value: Math.max(0, toNumber(segment.value)) }));
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  const withPct = rows.map((row) => ({ ...row, pct: total > 0 ? Math.round((row.value / total) * 100) : 0 }));
  const data = total > 0 ? withPct.filter((row) => row.value > 0) : [{ key: 'empty', label: 'None', value: 1, color: 'var(--color-slate-800)' }];
  const outer = Math.round(height / 2) - 6;

  return (
    <div>
      <div className="relative" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="label"
              innerRadius={outer - thickness}
              outerRadius={outer}
              startAngle={90}
              endAngle={-270}
              paddingAngle={data.length > 1 ? 3 : 0}
              cornerRadius={data.length > 1 ? 6 : 0}
              stroke="none"
              isAnimationActive={total > 0}
              animationDuration={900}
            >
              {data.map((slice) => (
                <Cell key={slice.key} fill={slice.color} />
              ))}
            </Pie>
            {total > 0 && <Tooltip content={<SliceTooltip unit={unit} />} />}
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-bold tabular-nums text-slate-100">{centerValue}</span>
          {centerLabel && <span className="text-xs text-slate-400">{centerLabel}</span>}
        </div>
      </div>
      {legend && (
        <ul className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {withPct.map((row) => (
            <li key={row.key} className="flex min-w-0 items-center gap-1.5 rounded-lg bg-slate-800/40 px-2 py-1.5 text-xs">
              <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: row.color }} />
              <span className="min-w-0 flex-1 truncate text-slate-300">{row.label}</span>
              <span className="shrink-0 font-semibold tabular-nums text-slate-100">{total > 0 ? `${row.pct}%` : '—'}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
