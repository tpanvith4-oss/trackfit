import { ChartColumn, ChartPie, Hand, Maximize2, Minimize2, Pause, Play, RefreshCw, RotateCcw, TrendingDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { weightApi } from '../../api/weightApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useAsyncData } from '../../hooks/useAsyncData.js';
import { todayKey } from '../../hooks/useSelectedDate.js';
import { getDailyTargets } from '../food/constants.js';
import { FoodTrendsCard } from '../food/FoodTrendsCard.jsx';
import { WeightChartsCard } from '../weight/WeightChartsCard.jsx';
import { TrainingInsightsCard } from '../workout/TrainingInsightsCard.jsx';
import { useCountUp } from '../../hooks/useCountUp.js';
import { getCutProtocol } from '../weight/constants.js';
import { LAB_COLORS, LabEngine } from './labEngine.js';
import { useAnalyticsData } from './useAnalyticsData.js';

const VIEWS = [
  { id: 'calories', label: 'Calories', Icon: ChartColumn, caption: 'Daily calories, split by macro, against your goal' },
  { id: 'macros', label: 'Macros', Icon: ChartPie, caption: 'Where your calories come from' },
  { id: 'weight', label: 'Weight', Icon: TrendingDown, caption: 'Weigh-ins over time and your target zone' },
];

const TONE_TEXT = {
  emerald: 'text-emerald-300',
  sky: 'text-sky-300',
  amber: 'text-amber-300',
  rose: 'text-rose-300',
  indigo: 'text-indigo-300',
  slate: 'text-slate-100',
};

const LEGENDS = {
  calories: [
    { label: 'Protein', color: LAB_COLORS.protein },
    { label: 'Carbs', color: LAB_COLORS.carbs },
    { label: 'Fat', color: LAB_COLORS.fat },
    { label: 'Goal', color: LAB_COLORS.target, line: true },
  ],
  macros: [
    { label: 'Protein', color: LAB_COLORS.protein },
    { label: 'Carbs', color: LAB_COLORS.carbs },
    { label: 'Fat', color: LAB_COLORS.fat },
  ],
  weight: [
    { label: 'Weight', color: LAB_COLORS.weight },
    { label: 'Target zone', color: LAB_COLORS.target, line: true },
  ],
};

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

function useThemeName() {
  const [theme, setTheme] = useState(() => (document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'));
  useEffect(() => {
    const observer = new MutationObserver(() => {
      setTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return theme;
}

function KpiTile({ label, value, suffix, caption, tone = 'slate', delay = 0 }) {
  const animated = useCountUp(value, { duration: 900, delay });
  return (
    <div className="lab-rise min-w-0 rounded-2xl border border-slate-800 bg-slate-900/70 px-3 py-3" style={{ animationDelay: `${delay}ms` }}>
      <p className="truncate text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className={`mt-1 truncate text-2xl font-bold tabular-nums ${TONE_TEXT[tone]}`}>
        {Math.round(animated).toLocaleString()}
        {suffix && <span className="ml-0.5 text-xs font-medium text-slate-400">{suffix}</span>}
      </p>
      {caption && <p className="truncate text-[11px] text-slate-500">{caption}</p>}
    </div>
  );
}

function buildInsights(dataset) {
  const { daily, targets, kpis } = dataset;
  const last7 = daily.slice(-7).filter((d) => d.calories > 0);
  const lines = [];
  if (last7.length > 0 && targets.calories) {
    const onTarget = last7.filter((d) => Math.abs(d.calories - targets.calories) <= targets.calories * 0.1).length;
    lines.push(
      `You were within 10% of your ${targets.calories.toLocaleString()} kcal goal on ${onTarget} of the last ${last7.length} logged days.`,
    );
  }
  if (kpis.avgProtein7d > 0 && targets.proteinG) {
    lines.push(`Protein averaged ${kpis.avgProtein7d} g a day, ${kpis.proteinAdherencePct}% of your ${targets.proteinG} g target.`);
  }
  const best = [...last7].sort((a, b) => b.calories - a.calories)[0];
  if (best) lines.push(`Your highest day this week was ${best.weekday} at ${best.calories.toLocaleString()} kcal.`);
  if (kpis.avgActiveBurn7d > 0) lines.push(`You burned about ${kpis.avgActiveBurn7d} active kcal a day on average.`);
  if (lines.length === 0) lines.push('Log meals and weigh-ins for a few days and your patterns will show up here.');
  return lines.slice(0, 3);
}

export function Analytics3DPanel() {
  const { user } = useAuth();
  const protocol = useMemo(() => getCutProtocol(user), [user]);
  const { dataset, effectiveMode, hasLiveData, loading, setDataMode, reload } = useAnalyticsData();
  const theme = useThemeName();
  const [view, setView] = useState('calories');
  const [macroRange, setMacroRange] = useState('today');
  const [selected, setSelected] = useState(null);
  const [autoRotate, setAutoRotate] = useState(() => !prefersReducedMotion());
  const [expanded, setExpanded] = useState(false);
  const [engineError, setEngineError] = useState(null);
  const [engineKey, setEngineKey] = useState(0);
  const mountRef = useRef(null);
  const engineRef = useRef(null);

  const viewMeta = VIEWS.find((v) => v.id === view) ?? VIEWS[0];

  const viewData = useMemo(() => {
    if (view === 'calories') {
      return { days: dataset.daily, target: dataset.targets.calories };
    }
    if (view === 'macros') {
      const source = macroRange === 'today' ? [dataset.today] : dataset.daily.slice(-7).filter((d) => d.calories > 0);
      const n = Math.max(source.length, 1);
      const avg = (field) => source.reduce((sum, d) => sum + (Number(d?.[field]) || 0), 0) / n;
      return {
        protein: avg('proteinG'),
        carbs: avg('carbsG'),
        fat: avg('fatG'),
        totalCalories: avg('calories'),
        title: macroRange === 'today' ? 'Today' : '7-day average',
      };
    }
    return { points: dataset.weightSeries ?? [], targetMin: protocol.targetMinKg, targetMax: protocol.targetMaxKg };
  }, [view, macroRange, dataset, protocol]);

  // One engine per mount (or per retry after a WebGL failure).
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return undefined;
    setEngineError(null);
    const engine = new LabEngine(container, { onSelect: setSelected, onError: setEngineError });
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [engineKey]);

  useEffect(() => {
    if (loading) return;
    engineRef.current?.show(view, viewData);
  }, [view, viewData, loading, engineKey]);

  useEffect(() => {
    engineRef.current?.setTheme(theme);
  }, [theme, engineKey]);
  useEffect(() => {
    engineRef.current?.setAutoRotate(autoRotate);
  }, [autoRotate, engineKey]);
  useEffect(() => {
    engineRef.current?.resize();
  }, [expanded]);

  useEffect(() => {
    if (!expanded) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const kpis = dataset.kpis;
  const insights = useMemo(() => buildInsights(dataset), [dataset]);
  const isSample = effectiveMode === 'sample';

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-4 pt-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-slate-100">3D Lab</h1>
          <p className="text-sm text-slate-400">Your last 14 days, in three dimensions</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setDataMode(isSample ? 'live' : 'sample')}
            disabled={!hasLiveData && isSample}
            className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition disabled:cursor-default ${
              isSample
                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
            }`}
            title={hasLiveData ? 'Switch between your data and sample data' : 'Showing sample data until you log something'}
          >
            {isSample ? 'Sample data' : 'My data'}
          </button>
          <button
            type="button"
            onClick={reload}
            disabled={loading}
            aria-label="Refresh data"
            className="flex size-9 items-center justify-center rounded-full border border-slate-700 bg-slate-900/70 text-slate-300 transition hover:text-slate-100 disabled:opacity-50"
          >
            <RefreshCw className={`size-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      <div role="tablist" aria-label="3D view" className="grid grid-cols-3 gap-1 rounded-2xl border border-slate-800 bg-slate-900/70 p-1">
        {VIEWS.map(({ id, label, Icon }) => {
          const active = id === view;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setView(id)}
              className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-sm font-semibold transition ${
                active ? 'bg-slate-100 text-slate-950 shadow-sm' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="size-4" />
              {label}
            </button>
          );
        })}
      </div>

      <section
        className={
          expanded
            ? 'lab-stage fixed inset-0 z-40'
            : 'lab-stage relative h-[clamp(340px,54vh,540px)] overflow-hidden rounded-3xl border border-slate-800 shadow-2xl shadow-black/30'
        }
        aria-label={`3D chart: ${viewMeta.caption}`}
      >
        <div ref={mountRef} key={engineKey} className="absolute inset-0" />

        {(loading || engineError) && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 px-6 text-center">
            {engineError ? (
              <>
                <p className="text-sm text-slate-300">{engineError.message}</p>
                <button
                  type="button"
                  onClick={() => setEngineKey((k) => k + 1)}
                  className="rounded-full border border-slate-600 px-4 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-400"
                >
                  Retry
                </button>
              </>
            ) : (
              <>
                <div className="lab-loader" aria-hidden />
                <p className="text-xs text-slate-400">Building your 3D view…</p>
              </>
            )}
          </div>
        )}

        <div className="pointer-events-none absolute inset-x-3 top-3 z-10 flex items-start justify-between gap-2">
          <div className="lab-glass pointer-events-auto max-w-[72%] rounded-2xl px-3 py-2">
            <p className="text-sm font-semibold text-slate-100">{viewMeta.label}</p>
            <p className="text-[11px] leading-snug text-slate-400">{viewMeta.caption}</p>
            {view === 'macros' && (
              <div className="mt-2 flex gap-1">
                {[
                  { id: 'today', label: 'Today' },
                  { id: 'week', label: '7-day avg' },
                ].map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setMacroRange(option.id)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                      macroRange === option.id ? 'bg-slate-100 text-slate-950' : 'bg-slate-800/80 text-slate-300'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="pointer-events-auto flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              aria-label={expanded ? 'Exit full screen' : 'Full screen'}
              className="lab-glass lab-icon-btn"
            >
              {expanded ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            </button>
            <button
              type="button"
              onClick={() => setAutoRotate((r) => !r)}
              aria-label={autoRotate ? 'Stop rotating' : 'Rotate automatically'}
              className="lab-glass lab-icon-btn"
            >
              {autoRotate ? <Pause className="size-4" /> : <Play className="size-4" />}
            </button>
            <button type="button" onClick={() => engineRef.current?.resetCamera()} aria-label="Reset view" className="lab-glass lab-icon-btn">
              <RotateCcw className="size-4" />
            </button>
          </div>
        </div>

        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-10 flex flex-col items-start gap-2">
          {selected ? (
            <div key={selected.title + selected.subtitle} className="lab-glass lab-pop pointer-events-auto w-full max-w-sm rounded-2xl px-3 py-2.5" role="status">
              <div className="flex items-baseline justify-between gap-2">
                <p className="text-sm font-semibold text-slate-100">{selected.title}</p>
                <span className="text-[11px] text-slate-400">{selected.subtitle}</span>
              </div>
              <div className="mt-1.5 grid grid-cols-3 gap-x-3 gap-y-1.5">
                {selected.metrics.map((metric) => (
                  <div key={metric.label} className="min-w-0">
                    <span className="block text-[10px] uppercase tracking-wide text-slate-500">{metric.label}</span>
                    <span className={`block truncate text-xs font-semibold tabular-nums ${TONE_TEXT[metric.tone] ?? 'text-slate-100'}`}>
                      {metric.value}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="lab-glass inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] text-slate-300">
              <Hand className="size-3.5" />
              Drag to turn · pinch to zoom · tap for details
            </p>
          )}
          <ul className="lab-glass flex flex-wrap gap-x-3 gap-y-1 rounded-full px-3 py-1.5">
            {LEGENDS[view].map((item) => (
              <li key={item.label} className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
                <span aria-hidden className={item.line ? 'h-0.5 w-3 rounded-full' : 'size-2.5 rounded-full'} style={{ backgroundColor: item.color }} />
                {item.label}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {isSample && !loading && (
        <p className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          You're seeing sample data. Log meals and weigh-ins, and this lab switches to your own numbers.
        </p>
      )}

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <KpiTile label="Avg intake" value={kpis.avgCalories7d} suffix="kcal" caption={`Goal ${dataset.targets.calories.toLocaleString()}`} />
        <KpiTile
          label="Protein"
          value={kpis.proteinAdherencePct}
          suffix="%"
          caption={`${kpis.avgProtein7d} g of ${dataset.targets.proteinG} g`}
          tone="indigo"
          delay={80}
        />
        <KpiTile label="Active burn" value={kpis.avgActiveBurn7d} suffix="kcal" caption="Daily average" tone="sky" delay={160} />
        <KpiTile label="Days logged" value={kpis.loggedDaysCount} suffix="/14" caption="Last two weeks" tone="emerald" delay={240} />
      </div>

      <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <h2 className="text-sm font-semibold text-slate-100">What the numbers say</h2>
        <ul className="mt-2 space-y-2">
          {insights.map((line, index) => (
            <li key={line} className="lab-rise flex gap-2 text-sm text-slate-300" style={{ animationDelay: `${120 + index * 90}ms` }}>
              <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-400" />
              {line}
            </li>
          ))}
        </ul>
      </section>

      <LabCharts />
    </div>
  );
}

/**
 * The 2D charts, gathered here so the 3D Lab is the one place for analysis: food trends (moved
 * off the Food page to keep it quick), weight and training.
 */
function LabCharts() {
  const { user } = useAuth();
  const targets = useMemo(() => getDailyTargets(user), [user]);
  const protocol = useMemo(() => getCutProtocol(user), [user]);
  const today = todayKey();
  const { data: weights, loading: weightsLoading } = useAsyncData((signal) => weightApi.list({ limit: 200 }, { signal }), []);

  return (
    <section aria-label="Charts" className="space-y-4">
      <h2 className="px-1 text-xs font-medium uppercase tracking-wide text-slate-400">Food, weight and training</h2>
      <FoodTrendsCard selectedDate={today} targets={targets} />
      <WeightChartsCard entries={weights ?? []} selectedDate={today} protocol={protocol} isLoading={weightsLoading && !weights} />
      <TrainingInsightsCard />
    </section>
  );
}
