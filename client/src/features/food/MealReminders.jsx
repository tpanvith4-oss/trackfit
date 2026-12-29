import { useCallback, useEffect, useId, useState } from 'react';
import { BellIcon } from '../../components/icons.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Switch } from '../../components/ui/Switch.jsx';
import {
  DEFAULT_REMINDERS,
  MEAL_ORDER,
  getDueMeals,
  getReminderPermission,
  isNativeReminderSupported,
  loadReminderSettings,
  mealLabel,
  requestReminderPermission,
  saveReminderSettings,
  syncMealReminders,
} from '../../services/mealReminders.js';

const MINUTE_MS = 60_000;

/**
 * Loads the reminder settings and keeps the phone's scheduled reminders in step with them and
 * with what's logged today. `loggedToday` is null while today's meals are unknown.
 */
export function useMealReminders(loggedToday) {
  const [settings, setSettings] = useState(DEFAULT_REMINDERS);
  const [loaded, setLoaded] = useState(false);
  const [permission, setPermission] = useState('unsupported');
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let active = true;
    Promise.all([loadReminderSettings(), getReminderPermission().catch(() => 'unsupported')]).then(([saved, state]) => {
      if (!active) return;
      setSettings(saved);
      setPermission(state);
      setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Re-check once a minute so the "not logged yet" note appears on time while the page is open.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), MINUTE_MS);
    return () => clearInterval(timer);
  }, []);

  const loggedKey = loggedToday ? [...loggedToday].sort().join(',') : null;
  useEffect(() => {
    if (!loaded || loggedKey === null) return;
    syncMealReminders(settings, loggedKey ? loggedKey.split(',') : []).catch(() => {});
  }, [loaded, settings, loggedKey]);

  const updateSettings = useCallback(async (next) => {
    let state = await getReminderPermission().catch(() => 'unsupported');
    if (next.enabled && state === 'prompt') state = await requestReminderPermission().catch(() => 'denied');
    setPermission(state);
    setSettings(await saveReminderSettings(next));
  }, []);

  const askPermission = useCallback(async () => {
    setPermission(await requestReminderPermission().catch(() => 'denied'));
  }, []);

  const dueMeals = loaded && loggedToday ? getDueMeals(settings, loggedToday, now) : [];
  return { settings, loaded, permission, updateSettings, askPermission, dueMeals };
}

export function MissedMealNote({ dueMeals }) {
  if (dueMeals.length === 0) return null;
  const names = dueMeals.map((mealType) => mealLabel(mealType).toLowerCase());
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return (
    <p
      role="status"
      className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-100"
    >
      <BellIcon className="size-4 shrink-0 text-amber-300" />
      <span>
        Your {list} {names.length === 1 ? "isn't" : "aren't"} logged yet today.
      </span>
    </p>
  );
}

export function MealRemindersSettings({ reminders }) {
  const id = useId();
  const { settings, loaded, permission, updateSettings, askPermission } = reminders;
  const native = isNativeReminderSupported();

  const setMeal = (mealType, patch) =>
    updateSettings({ ...settings, meals: { ...settings.meals, [mealType]: { ...settings.meals[mealType], ...patch } } });

  return (
    <div className="space-y-3">
      <Switch
        checked={settings.enabled}
        disabled={!loaded}
        onChange={(enabled) => updateSettings({ ...settings, enabled })}
        label="Remind me to log meals"
        description={
          native
            ? "A phone notification at each time below, skipped when that meal is already logged."
            : "In Safari and the home-screen app, a note appears here when a meal isn't logged by its time."
        }
      />

      {settings.enabled && (
        <ul className="divide-y divide-slate-800/70 rounded-xl border border-slate-800 bg-slate-950/40">
          {MEAL_ORDER.map((mealType) => {
            const meal = settings.meals[mealType];
            return (
              <li key={mealType} className="flex items-center gap-3 px-3 py-2">
                <label htmlFor={`${id}-${mealType}-on`} className="flex flex-1 items-center gap-2 text-sm text-slate-200">
                  <input
                    id={`${id}-${mealType}-on`}
                    type="checkbox"
                    checked={meal.on}
                    onChange={(event) => setMeal(mealType, { on: event.target.checked })}
                    className="size-4 accent-emerald-500"
                  />
                  {mealLabel(mealType)}
                </label>
                <input
                  type="time"
                  aria-label={`${mealLabel(mealType)} reminder time`}
                  value={meal.time}
                  disabled={!meal.on}
                  onChange={(event) => event.target.value && setMeal(mealType, { time: event.target.value })}
                  className="rounded-lg border border-slate-700 bg-slate-950/60 px-2 py-1 text-sm text-slate-100 disabled:opacity-40"
                />
              </li>
            );
          })}
        </ul>
      )}

      {settings.enabled && native && permission === 'denied' && (
        <p className="text-xs text-rose-300">
          Notifications are off for TrackFit. Turn them on in Settings › Notifications › TrackFit.
        </p>
      )}
      {settings.enabled && native && permission === 'prompt' && (
        <Button variant="ghost" className="border border-slate-700" onClick={askPermission}>
          Allow notifications
        </Button>
      )}
      {settings.enabled && !native && (
        <p className="text-xs text-slate-500">
          Phone notifications while TrackFit is closed need the TrackFit iPhone app.
        </p>
      )}
    </div>
  );
}
