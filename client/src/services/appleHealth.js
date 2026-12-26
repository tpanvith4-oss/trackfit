import { Capacitor } from '@capacitor/core';
import { Health } from 'capacitor-health';
import { apiClient } from '../api/apiClient.js';
import { dayKey } from '../utils/date.js';
import { storage } from './storageService.js';

/**
 * Apple Health → TrackFit, in the installed iPhone app only (HealthKit has no web API, so Safari
 * and the home-screen web app can't read it; they keep the Shortcuts route in "Connect").
 *
 * Reads daily steps and active calories (Apple Health merges iPhone and Watch, so a day is not
 * counted twice) and posts each day to the same /api/sync/health endpoint the Shortcut uses.
 * The server keeps the larger value per day, so syncing a day again is safe.
 */

const PERMISSIONS = ['READ_STEPS', 'READ_ACTIVE_CALORIES'];
const CONNECTED_KEY = 'trackfit-apple-health-connected-v1';
const LAST_SYNC_KEY = 'trackfit-apple-health-last-sync-v1';
const SYNC_DAYS = 7;
const AUTO_SYNC_EVERY_MS = 60 * 60_000;

export const isAppleHealthSupported = () =>
  Capacitor.getPlatform() === 'ios' && Capacitor.isPluginAvailable('HealthPlugin');

export async function isAppleHealthConnected() {
  return Boolean(await storage.get(CONNECTED_KEY, false));
}

export const getLastAppleHealthSync = () => storage.get(LAST_SYNC_KEY, null);

/** Shows Apple's permission sheet the first time. iOS never says what was allowed, only that it asked. */
export async function connectAppleHealth() {
  if (!isAppleHealthSupported()) throw new Error('Apple Health works in the TrackFit iPhone app.');
  const { available } = await Health.isHealthAvailable();
  if (!available) throw new Error('Apple Health is not available on this device.');
  await Health.requestHealthPermissions({ permissions: PERMISSIONS });
  await storage.set(CONNECTED_KEY, true);
}

export async function disconnectAppleHealth() {
  await storage.remove(CONNECTED_KEY);
}

export const openAppleHealthSettings = () => Health.openAppleHealthSettings();

async function dailyTotals(dataType, startDate, endDate) {
  const { aggregatedData } = await Health.queryAggregated({
    dataType,
    bucket: 'day',
    startDate: startDate.toISOString(),
    endDate: endDate.toISOString(),
  });
  const byDay = new Map();
  for (const sample of aggregatedData ?? []) {
    if (!(sample.value >= 0)) continue;
    byDay.set(dayKey(Number(sample.startDate)), sample.value);
  }
  return byDay;
}

/**
 * Reads the last week from Apple Health and sends each day to TrackFit.
 * @returns {Promise<{ days: number, at: string }>}
 */
export async function syncAppleHealth({ days = SYNC_DAYS } = {}) {
  if (!isAppleHealthSupported()) throw new Error('Apple Health works in the TrackFit iPhone app.');
  const end = new Date();
  const start = new Date(end);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (days - 1));

  const [steps, calories] = await Promise.all([
    dailyTotals('steps', start, end),
    dailyTotals('active-calories', start, end),
  ]);

  const keys = [...new Set([...steps.keys(), ...calories.keys()])].sort();
  for (const key of keys) {
    const body = { date: key, source: 'apple_health' };
    if (steps.has(key)) body.steps = Math.round(steps.get(key));
    if (calories.has(key)) body.activeCalories = Math.round(calories.get(key));
    await apiClient.post('/api/sync/health', body);
  }

  const at = new Date().toISOString();
  await storage.set(LAST_SYNC_KEY, at);
  return { days: keys.length, at };
}

/** Syncs on app open when connected and the last sync is over an hour old. Never throws. */
export async function autoSyncAppleHealth() {
  try {
    if (!isAppleHealthSupported() || !(await isAppleHealthConnected())) return null;
    const last = await getLastAppleHealthSync();
    if (last && Date.now() - new Date(last).getTime() < AUTO_SYNC_EVERY_MS) return null;
    return await syncAppleHealth();
  } catch (error) {
    console.warn('[health] Apple Health sync failed:', error);
    return null;
  }
}
