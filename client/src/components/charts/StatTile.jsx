import { useCountUp } from '../../hooks/useCountUp.js';

const TONES = {
  slate: 'text-slate-100',
  emerald: 'text-emerald-300',
  sky: 'text-sky-300',
  amber: 'text-amber-300',
  rose: 'text-rose-300',
  indigo: 'text-indigo-300',
};

/** Compact animated number tile used above charts. */
export function StatTile({ label, value, decimals = 0, suffix, caption, tone = 'slate' }) {
  const numeric = Number.isFinite(Number(value));
  const animated = useCountUp(numeric ? Number(value) : 0, { duration: 700 });
  const shown = numeric
    ? animated.toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    : '—';
  return (
    <div className="min-w-0 rounded-xl bg-slate-800/50 px-2.5 py-2">
      <p className="truncate text-[10px] font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-0.5 truncate text-lg font-bold tabular-nums ${TONES[tone] ?? TONES.slate}`}>
        {shown}
        {numeric && suffix && <span className="ml-0.5 text-[11px] font-medium text-slate-400">{suffix}</span>}
      </p>
      {caption && <p className="truncate text-[10px] text-slate-500">{caption}</p>}
    </div>
  );
}
