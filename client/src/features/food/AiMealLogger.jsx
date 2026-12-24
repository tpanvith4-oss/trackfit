import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { foodApi } from '../../api/foodApi.js';
import {
  CheckIcon,
  ChevronDownIcon,
  GlobeIcon,
  SparklesIcon,
  SpinnerIcon,
} from '../../components/icons.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Input } from '../../components/ui/Field.jsx';
import { ErrorMessage } from '../../components/ui/StatusMessage.jsx';
import { formatNumber } from '../../utils/number.js';

const MIN_DESCRIPTION = 2;
const MAX_DESCRIPTION = 500;

const localTimeNow = () => {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
};

function ItemChip({ item }) {
  return (
    <li className="rounded-xl border border-slate-700/80 bg-slate-950/60 px-3 py-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-sm font-medium text-slate-100">{item.name}</span>
        <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-200">
          {formatNumber(item.calories)} <span className="text-xs font-normal text-slate-500">kcal</span>
        </span>
      </div>
      <div className="mt-0.5 flex items-baseline justify-between gap-3 text-[11px] tabular-nums text-slate-400">
        <span className="min-w-0 truncate">{item.quantity || 'Typical serving'}</span>
        <span className="shrink-0">
          P {item.protein}g · C {item.carbs}g · F {item.fat}g
        </span>
      </div>
    </li>
  );
}

function EstimateBreakdown({ estimate, panelId, onRecord, isRecording }) {
  const [expanded, setExpanded] = useState(false);
  const count = estimate.items?.length ?? 0;
  const sources = estimate.sources ?? [];

  return (
    <div className="rounded-xl border border-brand-500/30 bg-brand-500/5">
      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => setExpanded((open) => !open)}
          className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
        >
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-brand-300">{estimate.mealTitle}</span>
            <span className="block text-[11px] text-slate-400">
              {formatNumber(estimate.totalCalories)} kcal · {expanded ? 'Hide details' : 'Details'}
            </span>
          </span>
          <ChevronDownIcon className={`size-4 shrink-0 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button>

        {onRecord && (
          <Button
            type="button"
            onClick={() => onRecord(estimate)}
            disabled={isRecording}
            className="shrink-0 px-3 py-1.5 text-xs"
          >
            {isRecording ? <SpinnerIcon className="size-3.5" /> : <CheckIcon className="size-3.5" />}
            Record Meal
          </Button>
        )}
      </div>

      {expanded && (
        <div id={panelId} className="space-y-2 px-3 pb-3 pt-1">
          <div className="grid grid-cols-4 gap-1.5 text-center tabular-nums">
            <div className="rounded-lg bg-slate-950/60 px-2 py-1.5">
              <span className="block text-[10px] uppercase text-slate-500">Calories</span>
              <span className="text-xs font-bold text-slate-100">{formatNumber(estimate.totalCalories)}</span>
            </div>
            <div className="rounded-lg bg-slate-950/60 px-2 py-1.5">
              <span className="block text-[10px] uppercase text-emerald-400/80">Protein</span>
              <span className="text-xs font-bold text-emerald-300">{estimate.totalProtein}g</span>
            </div>
            <div className="rounded-lg bg-slate-950/60 px-2 py-1.5">
              <span className="block text-[10px] uppercase text-sky-400/80">Carbs</span>
              <span className="text-xs font-bold text-sky-300">{estimate.totalCarbs}g</span>
            </div>
            <div className="rounded-lg bg-slate-950/60 px-2 py-1.5">
              <span className="block text-[10px] uppercase text-amber-400/80">Fat</span>
              <span className="text-xs font-bold text-amber-300">{estimate.totalFat}g</span>
            </div>
          </div>
          {count > 0 && (
            <ul className="space-y-1.5" aria-label="Estimated items">
              {estimate.items.map((item, index) => (
                <ItemChip key={`${index}-${item.name}`} item={item} />
              ))}
            </ul>
          )}

          {sources.length > 0 && (
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-2.5 py-2">
              <p className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                <GlobeIcon className="size-3 text-sky-400" />
                Verified via Google Search
              </p>
              <div className="flex flex-wrap gap-1.5">
                {sources.map((src) => (
                  <a
                    key={src.uri}
                    href={src.uri}
                    target="_blank"
                    rel="noreferrer"
                    className="max-w-full truncate rounded-md border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-[11px] text-sky-300 transition hover:border-sky-400/60 hover:text-sky-200"
                  >
                    {src.title}
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Typed meal entry: describe what you ate, get Search-verified macros, tap Record Meal.
 * (Speaking a meal is done in the Live Voice Coach above, so this box is type-only.)
 */
export function AiMealLogger({ onEstimate, onRecordEstimate, externalEstimate = null, disabled = false }) {
  const id = useId();
  const [description, setDescription] = useState('');
  const [isEstimating, setIsEstimating] = useState(false);
  const [error, setError] = useState(null);
  const [estimate, setEstimate] = useState(externalEstimate);

  const controllerRef = useRef(null);

  useEffect(() => {
    if (externalEstimate) {
      setEstimate(externalEstimate);
      setDescription(externalEstimate.mealTitle || '');
      setError(null);
    }
  }, [externalEstimate]);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  const runEstimate = useCallback(
    async (rawText) => {
      const text = rawText.trim();
      if (text.length < MIN_DESCRIPTION) {
        setError(new Error('Describe what you ate, e.g. "2 rotis with dal and curd".'));
        return;
      }

      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      setIsEstimating(true);
      setError(null);
      try {
        const result = await foodApi.aiParse({ description: text, localTime: localTimeNow() }, { signal: controller.signal });
        setEstimate(result);
        onEstimate(result);
      } catch (err) {
        if (!controller.signal.aborted) setError(err);
      } finally {
        if (controllerRef.current === controller) setIsEstimating(false);
      }
    },
    [onEstimate],
  );

  const handleEstimate = (event) => {
    event.preventDefault();
    runEstimate(description);
  };

  const busy = disabled || isEstimating;

  return (
    <form onSubmit={handleEstimate} className="space-y-2.5" aria-busy={isEstimating}>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`${id}-describe`} className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-slate-400 uppercase">
          <SparklesIcon className="size-3.5 text-brand-400" />
          Type what you ate
        </label>
      </div>

      <div className="flex gap-2">
        <Input
          id={`${id}-describe`}
          value={description}
          onChange={(event) => {
            setDescription(event.target.value);
            setError(null);
          }}
          placeholder="e.g. 200g cooked rice, dal, 4 boiled eggs"
          maxLength={MAX_DESCRIPTION}
          autoComplete="off"
          enterKeyHint="go"
          disabled={busy}
          className="min-w-0 text-base sm:text-sm"
        />

        <Button type="submit" className="shrink-0 px-3.5" disabled={busy}>
          {isEstimating ? <SpinnerIcon className="size-4" /> : <SparklesIcon className="size-4" />}
          Calculate
        </Button>
      </div>

      {isEstimating && (
        <p role="status" className="flex items-center gap-2 px-1 text-xs text-slate-400">
          <SpinnerIcon className="size-3.5 text-brand-400" />
          Calculating calories…
        </p>
      )}

      <ErrorMessage error={error} />

      {estimate && !isEstimating && (
        <EstimateBreakdown
          key={estimate.mealTitle + estimate.totalCalories}
          estimate={estimate}
          panelId={`${id}-items`}
          onRecord={onRecordEstimate}
          isRecording={disabled}
        />
      )}
    </form>
  );
}
