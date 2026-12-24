import { ProgressBar } from '../../components/ui/ProgressBar.jsx';
import { formatNumber } from '../../utils/number.js';

/**
 * One slim line for the Food page: calories eaten against the goal, plus protein.
 * Charts and trends live in the 3D Lab so this page stays quick to log on.
 */
export function DaySummaryLine({ totals, targets, title = 'Today', isLoading = false }) {
  const calories = Math.round(Number(totals.calories) || 0);
  const left = Math.round(targets.calories - calories);
  const over = left < 0;
  const protein = Math.round(Number(totals.proteinG) || 0);

  return (
    <section
      aria-label={`${title} summary`}
      aria-busy={isLoading}
      className={`rounded-2xl border border-slate-800 bg-slate-900/70 px-4 py-3 transition-opacity ${isLoading ? 'opacity-50' : ''}`}
    >
      <div className="flex items-baseline justify-between gap-3 tabular-nums">
        <p className="min-w-0 text-sm text-slate-300">
          <span className="font-semibold text-slate-100">{title}</span>
          {' · '}
          <span className="font-semibold text-slate-100">{formatNumber(calories)}</span> of {formatNumber(targets.calories)} kcal
        </p>
        <p className={`shrink-0 text-sm font-semibold ${over ? 'text-rose-400' : 'text-brand-400'}`}>
          {formatNumber(Math.abs(left))} {over ? 'over' : 'left'}
        </p>
      </div>
      <ProgressBar value={calories} max={targets.calories} label="Calories eaten" tone={over ? 'rose' : 'brand'} className="mt-2 h-1.5" />
      <p className="mt-1.5 text-xs tabular-nums text-slate-400">
        Protein {formatNumber(protein)} of {formatNumber(targets.proteinG)} g
      </p>
    </section>
  );
}
