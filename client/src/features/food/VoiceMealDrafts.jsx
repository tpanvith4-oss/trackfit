import { useState } from 'react';
import { AudioWaveIcon, CheckIcon, ChevronDownIcon, CloseIcon, SpinnerIcon, TrashIcon } from '../../components/icons.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { formatNumber } from '../../utils/number.js';
import { MEAL_TYPES } from './constants.js';

export const VOICE_DRAFTS_ANCHOR_ID = 'voice-meal-drafts';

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

function DraftRow({ draft, busy, recording, expanded, onToggle, onRecord, onRemove, onRemoveItem, onChangeType }) {
  const foods = draft.items.map((item) => item.name).join(', ') || draft.mealTitle;
  return (
    <li className="animate-pop-in rounded-xl border border-slate-700/80 bg-slate-900/70">
      <div className="flex items-center gap-2 p-2.5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <span className="shrink-0 rounded-md bg-slate-800 px-2 py-1 text-[11px] font-semibold text-slate-200">
            {mealTypeLabel(draft.mealType)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm text-slate-100">{foods}</span>
            <span className="block text-xs tabular-nums text-slate-400">{formatNumber(draft.totalCalories)} kcal</span>
          </span>
          <ChevronDownIcon className={`size-4 shrink-0 text-slate-500 transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button>
        <Button type="button" onClick={() => onRecord(draft)} disabled={busy} className="shrink-0 px-3 py-2 text-xs">
          {recording ? <SpinnerIcon className="size-3.5" /> : <CheckIcon className="size-3.5" />}
          Record
        </Button>
      </div>

      {expanded && (
        <div className="animate-fade-in space-y-2 border-t border-slate-800 px-2.5 pb-2.5 pt-2">
          <ul className="space-y-1" aria-label={`${draft.mealTitle} items`}>
            {draft.items.map((item, index) => (
              <li key={`${index}-${item.name}`} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate text-slate-200">
                  {item.name}
                  {item.quantity ? <span className="text-slate-500"> · {item.quantity}</span> : null}
                </span>
                <span className="shrink-0 tabular-nums text-slate-300">{formatNumber(item.calories)}</span>
                {draft.items.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onRemoveItem(draft.id, index)}
                    disabled={busy}
                    aria-label={`Remove ${item.name}`}
                    className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-800 hover:text-rose-300 disabled:opacity-50"
                  >
                    <CloseIcon className="size-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
          <p className="text-xs tabular-nums text-slate-500">
            Protein {draft.totalProtein}g · Carbs {draft.totalCarbs}g · Fat {draft.totalFat}g
          </p>
          <div className="flex items-center gap-2">
            <label className="sr-only" htmlFor={`${draft.id}-type`}>
              Meal time
            </label>
            <select
              id={`${draft.id}-type`}
              value={draft.mealType}
              disabled={busy}
              onChange={(event) => onChangeType(draft.id, event.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 py-1.5 text-base text-slate-100 focus:border-brand-500 focus:outline-none disabled:opacity-50 sm:text-sm"
            >
              {MEAL_TYPES.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => onRemove(draft.id)}
              disabled={busy}
              aria-label={`Remove ${draft.mealTitle}`}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-slate-400 transition hover:bg-slate-800 hover:text-rose-300 disabled:opacity-50"
            >
              <TrashIcon className="size-3.5" />
              Remove
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * Foods the user told the Live Voice Coach about: one short row per meal (meal time, foods,
 * calories, Record). Item details, macros and editing open on tap.
 */
export function VoiceMealDrafts({ drafts, recordingId = null, error = null, onRecord, onRecordAll, onRemove, onRemoveItem, onChangeType }) {
  const [expandedId, setExpandedId] = useState(null);
  if (!drafts || drafts.length === 0) return null;
  const busy = Boolean(recordingId);
  const order = MEAL_TYPES.map((type) => type.value);
  const sorted = [...drafts].sort((a, b) => order.indexOf(a.mealType) - order.indexOf(b.mealType));

  return (
    <section id={VOICE_DRAFTS_ANCHOR_ID} aria-label="Meals from your voice coach" className="scroll-mt-24 space-y-2">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-slate-400">
          <AudioWaveIcon className="size-3.5 text-brand-400" />
          From voice coach
        </p>
        {drafts.length > 1 && (
          <button
            type="button"
            onClick={onRecordAll}
            disabled={busy}
            className="inline-flex items-center gap-1 text-xs font-semibold text-brand-300 transition hover:text-brand-400 disabled:opacity-50"
          >
            {recordingId === 'all' ? <SpinnerIcon className="size-3.5" /> : <CheckIcon className="size-3.5" />}
            Record all
          </button>
        )}
      </div>

      <ul className="space-y-2">
        {sorted.map((draft) => (
          <DraftRow
            key={draft.id}
            draft={draft}
            busy={busy}
            recording={recordingId === draft.id || recordingId === 'all'}
            expanded={expandedId === draft.id}
            onToggle={() => setExpandedId((current) => (current === draft.id ? null : draft.id))}
            onRecord={onRecord}
            onRemove={onRemove}
            onRemoveItem={onRemoveItem}
            onChangeType={onChangeType}
          />
        ))}
      </ul>

      {error && (
        <p role="alert" className="rounded-xl border border-rose-900/60 bg-rose-950/40 px-3 py-2 text-sm text-rose-200">
          {error.message ?? String(error)}
        </p>
      )}
    </section>
  );
}
