import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CloseIcon, PencilIcon, SpinnerIcon } from '../../components/icons.jsx';
import { Button, IconButton } from '../../components/ui/Button.jsx';
import { Field, Input, Select } from '../../components/ui/Field.jsx';
import { ErrorMessage } from '../../components/ui/StatusMessage.jsx';
import { MEAL_TYPES } from './constants.js';

const pad = (value) => String(value).padStart(2, '0');
/** "HH:mm" in the phone's own time zone. */
const toTimeInput = (value) => {
  const date = new Date(value);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

const toFormValues = (entry) => ({
  name: entry.name ?? '',
  mealType: entry.mealType ?? 'SNACK',
  calories: entry.calories != null ? String(entry.calories) : '',
  proteinG: entry.proteinG != null ? String(entry.proteinG) : '',
  carbsG: entry.carbsG != null ? String(entry.carbsG) : '',
  fatG: entry.fatG != null ? String(entry.fatG) : '',
  time: toTimeInput(entry.loggedAt ?? Date.now()),
});

const toNumberOrNull = (value) => {
  if (value === '' || value == null) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

/**
 * The fields that differ from the logged meal. The time keeps the meal's own day and changes
 * only the clock time, so an edit never moves a meal to another day by accident.
 */
export function buildMealChanges(entry, values) {
  const changes = {};
  const name = values.name.trim();
  if (name && name !== entry.name) changes.name = name;
  if (values.mealType !== entry.mealType) changes.mealType = values.mealType;

  const calories = toNumberOrNull(values.calories);
  if (calories != null && Math.round(calories) !== entry.calories) changes.calories = Math.round(calories);

  for (const field of ['proteinG', 'carbsG', 'fatG']) {
    const next = toNumberOrNull(values[field]);
    const current = entry[field] ?? null;
    if (next !== current) changes[field] = next;
  }

  if (values.time && values.time !== toTimeInput(entry.loggedAt)) {
    const [hours, minutes] = values.time.split(':').map(Number);
    const loggedAt = new Date(entry.loggedAt);
    loggedAt.setHours(hours, minutes, 0, 0);
    changes.loggedAt = loggedAt.toISOString();
  }
  return changes;
}

const MACROS = [
  { field: 'proteinG', label: 'Protein' },
  { field: 'carbsG', label: 'Carbs' },
  { field: 'fatG', label: 'Fat' },
];

export function EditMealModal({ entry, onSave, onClose }) {
  const id = useId();
  const [values, setValues] = useState(() => toFormValues(entry));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState(null);
  // Set when the server says the macros don't add up, so the next save can confirm them.
  const [macroWarning, setMacroWarning] = useState(null);
  const nameRef = useRef(null);

  useEffect(() => {
    nameRef.current?.focus();
    const onKey = (event) => event.key === 'Escape' && !isSaving && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isSaving, onClose]);

  const update = (field) => (event) => {
    setValues((prev) => ({ ...prev, [field]: event.target.value }));
    setMacroWarning(null);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (isSaving) return;
    if (!values.name.trim()) {
      setError(new Error('Give the meal a name.'));
      return;
    }
    const changes = buildMealChanges(entry, values);
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      await onSave(entry.id, macroWarning ? { ...changes, forceOverride: true } : changes);
      onClose();
    } catch (err) {
      if (err.status === 422 && !macroWarning) {
        setMacroWarning(err.message);
      } else {
        setError(err);
      }
    } finally {
      setIsSaving(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 backdrop-blur-sm motion-safe:animate-fade-in sm:items-center sm:p-4"
      onClick={(event) => event.target === event.currentTarget && !isSaving && onClose()}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-slate-800 bg-slate-900 px-5 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl shadow-black/50 motion-safe:animate-pop-in sm:rounded-3xl"
      >
        <header className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-brand-500/15 text-brand-400 ring-1 ring-brand-500/30">
            <PencilIcon className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id={`${id}-title`} className="text-base font-semibold text-slate-100">
              Edit meal
            </h2>
            <p className="mt-0.5 text-sm text-slate-400">Fix the name, portion numbers, meal or time.</p>
          </div>
          <IconButton label="Close" onClick={onClose} disabled={isSaving} className="-mt-1 -mr-2 shrink-0">
            <CloseIcon className="size-5" />
          </IconButton>
        </header>

        <form onSubmit={handleSubmit} className="mt-5 space-y-3">
          <fieldset disabled={isSaving} className="space-y-3">
            <Field label="What you ate" htmlFor={`${id}-name`}>
              <Input ref={nameRef} id={`${id}-name`} value={values.name} onChange={update('name')} maxLength={120} required />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Meal" htmlFor={`${id}-meal`}>
                <Select id={`${id}-meal`} value={values.mealType} onChange={update('mealType')}>
                  {MEAL_TYPES.map((type) => (
                    <option key={type.value} value={type.value}>
                      {type.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Time" htmlFor={`${id}-time`}>
                <Input id={`${id}-time`} type="time" value={values.time} onChange={update('time')} required />
              </Field>
            </div>

            <Field label="Calories" htmlFor={`${id}-calories`} hint="kcal">
              <Input
                id={`${id}-calories`}
                type="number"
                inputMode="numeric"
                min="0"
                max="10000"
                step="1"
                value={values.calories}
                onChange={update('calories')}
                required
              />
            </Field>

            <div className="grid grid-cols-3 gap-3">
              {MACROS.map(({ field, label }) => (
                <Field key={field} label={label} htmlFor={`${id}-${field}`} hint="g">
                  <Input
                    id={`${id}-${field}`}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max="1000"
                    step="0.1"
                    value={values[field]}
                    onChange={update(field)}
                  />
                </Field>
              ))}
            </div>
          </fieldset>

          {macroWarning && (
            <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              {macroWarning} Tap Save again to keep these numbers.
            </p>
          )}
          <ErrorMessage error={error} />

          <div className="flex gap-2 pt-1">
            <Button type="button" variant="ghost" className="flex-1 border border-slate-700" onClick={onClose} disabled={isSaving}>
              Cancel
            </Button>
            <Button type="submit" className="flex-1" disabled={isSaving}>
              {isSaving && <SpinnerIcon className="size-4" />}
              {isSaving ? 'Saving…' : macroWarning ? 'Save anyway' : 'Save'}
            </Button>
          </div>
        </form>
      </section>
    </div>,
    document.body,
  );
}
