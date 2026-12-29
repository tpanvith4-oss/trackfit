import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { storage } from './storageService.js';

/**
 * Meal-logging reminders.
 *
 * In the installed iPhone/Android app they are real phone notifications, scheduled on the device
 * with LocalNotifications, so they fire even when TrackFit is closed and the server is asleep.
 * Today's reminder for a meal you already logged is skipped. They are re-armed each time the
 * Food page loads or a meal is logged, a week ahead.
 *
 * In Safari or the home-screen web app there is no way to notify while TrackFit is closed without
 * a push server, so the Food page shows a "not logged yet" banner instead (see getDueMeals).
 */

const SETTINGS_KEY = 'trackfit-meal-reminders-v1';
export const MEAL_ORDER = ['BREAKFAST', 'LUNCH', 'SNACK', 'DINNER'];
const LABELS = { BREAKFAST: 'Breakfast', LUNCH: 'Lunch', SNACK: 'Snack', DINNER: 'Dinner' };

export const DEFAULT_REMINDERS = Object.freeze({
  enabled: false,
  meals: {
    BREAKFAST: { on: true, time: '11:00' },
    LUNCH: { on: true, time: '15:00' },
    SNACK: { on: false, time: '18:00' },
    DINNER: { on: true, time: '21:30' },
  },
});

const DAYS_AHEAD = 7;
const ID_BASE = 8300;
const ALL_IDS = Array.from({ length: DAYS_AHEAD * MEAL_ORDER.length }, (_, i) => ({ id: ID_BASE + i }));
const CHANNEL_ID = 'trackfit-meal-reminders-v1';
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const mealLabel = (mealType) => LABELS[mealType] ?? 'Meal';

export const isNativeReminderSupported = () =>
  Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LocalNotifications');

function normalize(raw) {
  const meals = {};
  for (const mealType of MEAL_ORDER) {
    const saved = raw?.meals?.[mealType] ?? {};
    const fallback = DEFAULT_REMINDERS.meals[mealType];
    meals[mealType] = {
      on: typeof saved.on === 'boolean' ? saved.on : fallback.on,
      time: TIME.test(saved.time ?? '') ? saved.time : fallback.time,
    };
  }
  return { enabled: Boolean(raw?.enabled), meals };
}

export async function loadReminderSettings() {
  return normalize(await storage.get(SETTINGS_KEY, DEFAULT_REMINDERS));
}

export async function saveReminderSettings(settings) {
  const clean = normalize(settings);
  await storage.set(SETTINGS_KEY, clean);
  return clean;
}

/** The moment `time` ("HH:mm") falls on the given local day. */
function atTime(day, time) {
  const [hours, minutes] = time.split(':').map(Number);
  const date = new Date(day);
  date.setHours(hours, minutes, 0, 0);
  return date;
}

/**
 * Meals whose reminder time has passed today and that have no entry yet.
 * @param {ReturnType<typeof normalize>} settings
 * @param {Iterable<string>} loggedToday meal types logged today
 */
export function getDueMeals(settings, loggedToday, now = new Date()) {
  if (!settings?.enabled) return [];
  const logged = new Set(loggedToday);
  return MEAL_ORDER.filter((mealType) => {
    const meal = settings.meals[mealType];
    return meal.on && !logged.has(mealType) && atTime(now, meal.time) <= now;
  });
}

/** The notifications for the next week, leaving out today's meals that are logged or past. */
export function planReminderNotifications(settings, loggedToday, now = new Date()) {
  if (!settings?.enabled) return [];
  const logged = new Set(loggedToday);
  const notifications = [];
  for (let dayOffset = 0; dayOffset < DAYS_AHEAD; dayOffset += 1) {
    const day = new Date(now);
    day.setDate(day.getDate() + dayOffset);
    MEAL_ORDER.forEach((mealType, mealIndex) => {
      const meal = settings.meals[mealType];
      if (!meal.on) return;
      if (dayOffset === 0 && logged.has(mealType)) return;
      const at = atTime(day, meal.time);
      if (at <= now) return;
      notifications.push({
        id: ID_BASE + dayOffset * MEAL_ORDER.length + mealIndex,
        title: `Log your ${mealLabel(mealType).toLowerCase()}`,
        body: `${mealLabel(mealType)} isn't logged yet. Tap to add it in TrackFit.`,
        channelId: CHANNEL_ID,
        autoCancel: true,
        schedule: { at, allowWhileIdle: true },
        extra: { trackfitMealReminder: mealType },
      });
    });
  }
  return notifications;
}

let channelReady = null;
function ensureChannel() {
  // Android only; iOS has no channels and rejects the call.
  channelReady ??= LocalNotifications.createChannel({
    id: CHANNEL_ID,
    name: 'Meal reminders',
    description: 'Reminds you to log a meal when it is not logged yet.',
    importance: 4,
    visibility: 1,
  }).catch(() => {});
  return channelReady;
}

/** 'granted' | 'denied' | 'prompt' | 'unsupported' */
export async function getReminderPermission() {
  if (!isNativeReminderSupported()) return 'unsupported';
  const { display } = await LocalNotifications.checkPermissions();
  return display?.startsWith('prompt') ? 'prompt' : (display ?? 'prompt');
}

export async function requestReminderPermission() {
  if (!isNativeReminderSupported()) return 'unsupported';
  await LocalNotifications.requestPermissions();
  return getReminderPermission();
}

let chain = Promise.resolve();
let lastSignature = null;

/**
 * Replaces the scheduled meal reminders. Safe to call often: calls run one at a time and a call
 * that would schedule the same thing as the last one does nothing.
 */
export function syncMealReminders(settings, loggedToday = []) {
  if (!isNativeReminderSupported()) return Promise.resolve();
  const run = async () => {
    const notifications = planReminderNotifications(settings, loggedToday);
    const signature = JSON.stringify(notifications.map((n) => [n.id, n.schedule.at.getTime()]));
    if (signature === lastSignature) return;
    lastSignature = null;
    await ensureChannel();
    await LocalNotifications.cancel({ notifications: ALL_IDS });
    if (notifications.length > 0) {
      const permission = await getReminderPermission();
      if (permission !== 'granted') return;
      await LocalNotifications.schedule({ notifications });
    }
    lastSignature = signature;
  };
  chain = chain.catch(() => {}).then(run);
  return chain;
}
