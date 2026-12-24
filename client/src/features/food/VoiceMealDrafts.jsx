import { AudioWaveIcon, CheckIcon, CloseIcon, SpinnerIcon, TrashIcon } from '../../components/icons.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { formatNumber } from '../../utils/number.js';
import { MEAL_TYPES } from './constants.js';

export const VOICE_DRAFTS_ANCHOR_ID = 'voice-meal-drafts';

const MEAL_TIME_HINT = {
  BREAKFAST: 'Morning',
  LUNCH: 'Afternoon',
  SNACK: 'In between',
  DINNER: 'Evening',
};

const AI_TO_MEAL_TYPE = { breakfast: 'BREAKFAST', lunch: 'LUNCH', dinner: 'DINNER', snack: 'SNACK' };

const round1 = (value) => Math.round((Number(value) || 0) * 10) / 10;

/** Totals recomputed from items, so removing an item keeps the numbers honest. */
export function withTotals(draft) {
  const items = draft.items ?? [];
  return {
    ...draft,
    totalCalories: Math.round(items.reduce((sum, item) => sum + (Number(item.calories) || 0), 0)),
    totalProtein: round1(items.reduce((sum, item) => sum + (Number(item.protein) || 0), 0)),
    totalCarbs: round1(items.reduce((sum, item) => sum + (Number(item.carbs) || 0), 0)),
    totalFat: round1(items.reduce((sum, item) => sum + (Number(item.fat) || 0), 0)),
  };
}

/** Turns a `meal_draft` from the voice coach into a draft row for Log a meal. */
export function toVoiceDraft(coachDraft) {
  const items = (coachDraft?.items ?? []).map((item) => ({
    name: item.name,
    quantity: item.quantity,
    calories: Number(item.calories) || 0,
    protein: Number(item.protein) || 0,
    carbs: Number(item.carbs) || 0,
    fat: Number(item.fat) || 0,
  }));
  const base = {
    id: `voice-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    mealType: AI_TO_MEAL_TYPE[String(coachDraft?.suggestedMealType || '').toLowerCase()] ?? 'LUNCH',
    mealTitle: coachDraft?.mealTitle || items.map((item) => item.name).join(', ') || 'Voice logged meal',
    items,
  };
  return items.length > 0 ? withTotals(base) : { ...base, ...pickTotals(coachDraft) };
}

function pickTotals(draft) {
  return {
    totalCalories: Math.round(Number(draft?.totalCalories) || 0),
    totalProtein: round1(draft?.totalProtein),
    totalCarbs: round1(draft?.totalCarbs),
    totalFat: round1(draft?.totalFat),
  };
}

/**
 * Adds a coach draft to the list. A new draft for a meal time that already has an unrecorded
 * draft replaces it, because the coach re-sends the whole meal when the user adds or corrects food.
 */
export function upsertVoiceDraft(drafts, coachDraft) {
  const next = toVoiceDraft(coachDraft);
  const existing = drafts.find((draft) => draft.mealType === next.mealType);
  if (!existing) return [...drafts, next];
  return drafts.map((draft) => (draft.id === existing.id ? { ...next, id: existing.id } : draft));
}

export function mealTypeLabel(mealType) {
  return MEAL_TYPES.find((type) => type.value === mealType)?.label ?? 'Meal';
}

function MacroPill({ label, value, tone }) {
  return (
    <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${tone}`}>
      {label} {value}g
    </span>
  );
}

function DraftCard({ draft, busy, recording, onRecord, onRemove, onRemoveItem, onChangeType }) {
  return (
    <li className="animate-pop-in rounded-2xl border border-slate-700/80 bg-slate-900/70 p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-slate-100">{draft.mealTitle}</p>
          <p className="mt-0.5 text-xs tabular-nums text-slate-400">
            <span className="font-semibold text-slate-200">{formatNumber(draft.totalCalories)} kcal</span>
            {' · '}
            {draft.items.length} {draft.items.length === 1 ? 'item' : 'items'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onRemove(draft.id)}
          disabled={busy}
          aria-label={`Remove ${draft.mealTitle}`}
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-800 hover:text-rose-300 disabled:opacity-50"
        >
          <TrashIcon className="size-4" />
        </button>
      </div>

      {draft.items.length > 0 && (
        <ul className="mt-2.5 divide-y divide-slate-800/80 rounded-xl border border-slate-800 bg-slate-950/60" aria-label={`${draft.mealTitle} items`}>
          {draft.items.map((item, index) => (
            <li key={`${index}-${item.name}`} className="flex items-center gap-2 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-slate-100">{item.name}</p>
                <p className="truncate text-[11px] text-slate-500">
                  {item.quantity || 'Typical serving'} · P {round1(item.protein)} · C {round1(item.carbs)} · F {round1(item.fat)}
                </p>
              </div>
              <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-200">{formatNumber(item.calories)}</span>
              {draft.items.length > 1 && (
                <button
                  type="button"
                  onClick={() => onRemoveItem(draft.id, index)}
                  disabled={busy}
                  aria-label={`Remove ${item.name}`}
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-800 hover:text-rose-300 disabled:opacity-50"
                >
                  <CloseIcon className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <MacroPill label="P" value={draft.totalProtein} tone="bg-emerald-500/15 text-emerald-300" />
        <MacroPill label="C" value={draft.totalCarbs} tone="bg-sky-500/15 text-sky-300" />
        <MacroPill label="F" value={draft.totalFat} tone="bg-amber-500/15 text-amber-300" />
      </div>

      <div className="mt-3 flex items-center gap-2">
        <label className="sr-only" htmlFor={`${draft.id}-type`}>
          Meal time
        </label>
        <select
          id={`${draft.id}-type`}
          value={draft.mealType}
          disabled={busy}
          onChange={(event) => onChangeType(draft.id, event.target.value)}
          className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 focus:border-brand-500 focus:outline-none disabled:opacity-50"
        >
          {MEAL_TYPES.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <Button type="button" onClick={() => onRecord(draft)} disabled={busy} className="shrink-0 px-4 py-2">
          {recording ? <SpinnerIcon className="size-4" /> : <CheckIcon className="size-4" />}
          Record
        </Button>
      </div>
    </li>
  );
}

/**
 * Foods the user told the Live Voice Coach about, grouped by meal time, ready to record.
 * The coach card only shows the conversation; the meals live here.
 */
export function VoiceMealDrafts({ drafts, recordingId = null, error = null, onRecord, onRecordAll, onRemove, onRemoveItem, onChangeType }) {
  if (!drafts || drafts.length === 0) return null;
  const busy = Boolean(recordingId);
  const totalCalories = drafts.reduce((sum, draft) => sum + (Number(draft.totalCalories) || 0), 0);
  const groups = MEAL_TYPES.map((type) => ({ ...type, drafts: drafts.filter((draft) => draft.mealType === type.value) })).filter(
    (group) => group.drafts.length > 0,
  );

  return (
    <section
      id={VOICE_DRAFTS_ANCHOR_ID}
      aria-label="Meals from your voice coach"
      className="scroll-mt-24 space-y-3 rounded-2xl border border-brand-500/30 bg-brand-500/5 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-500/20 text-brand-300">
            <AudioWaveIcon className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-100">From your voice coach</p>
            <p className="text-xs tabular-nums text-slate-400">
              {drafts.length} {drafts.length === 1 ? 'meal' : 'meals'} · {formatNumber(totalCalories)} kcal to record
            </p>
          </div>
        </div>
        {drafts.length > 1 && (
          <Button type="button" variant="secondary" onClick={onRecordAll} disabled={busy} className="shrink-0 px-3 py-2 text-xs">
            {recordingId === 'all' ? <SpinnerIcon className="size-3.5" /> : <CheckIcon className="size-3.5" />}
            Record all
          </Button>
        )}
      </div>

      {groups.map((group) => (
        <div key={group.value} className="space-y-2">
          <p className="flex items-center gap-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            {group.label}
            <span className="font-normal normal-case tracking-normal text-slate-500">{MEAL_TIME_HINT[group.value]}</span>
          </p>
          <ul className="space-y-2">
            {group.drafts.map((draft) => (
              <DraftCard
                key={draft.id}
                draft={draft}
                busy={busy}
                recording={recordingId === draft.id || recordingId === 'all'}
                onRecord={onRecord}
                onRemove={onRemove}
                onRemoveItem={onRemoveItem}
                onChangeType={onChangeType}
              />
            ))}
          </ul>
        </div>
      ))}

      {error && (
        <p role="alert" className="rounded-xl border border-rose-900/60 bg-rose-950/40 px-3 py-2 text-sm text-rose-200">
          {error.message ?? String(error)}
        </p>
      )}
    </section>
  );
}
