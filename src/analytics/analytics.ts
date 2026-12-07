import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { cleanProps, MAX_EVENTS_PER_BATCH, type AnalyticsBatch, type AnalyticsEntry, type AnalyticsEvent, type AnalyticsValue } from './events';

/**
 * The local event queue. Events wait here (and in storage, across restarts)
 * until a request the app makes anyway carries them to the server; see
 * `analyticsAttachment`. Nothing is sent before the settings say the player
 * allows it, and turning it off drops whatever is queued.
 */
const STORAGE_KEY = 'amerikano:analytics-queue:v1';
const MAX_QUEUE = 200;

type Queued = AnalyticsEntry & { id: number };
let queue: Queued[] = [];
let nextId = 1;
/** null until the saved settings have loaded. */
let enabled: boolean | null = null;
let restored = false;
/** The queue was emptied before the saved copy finished loading: ignore that copy. */
let cleared = false;
const inFlight = new Set<number>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

const withId = (entry: AnalyticsEntry): Queued => ({ ...entry, id: nextId++ });

void AsyncStorage.getItem(STORAGE_KEY).then(raw => {
  if (!raw || enabled === false || cleared) return;
  const saved = JSON.parse(raw) as AnalyticsEntry[];
  if (Array.isArray(saved)) queue = [...saved.map(withId), ...queue].slice(-MAX_QUEUE);
}).catch(() => undefined).finally(() => { restored = true; });

function persist() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const entries = queue.map(({ event, props, at }) => ({ event, props, at }));
    void (entries.length ? AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(entries)) : AsyncStorage.removeItem(STORAGE_KEY)).catch(() => undefined);
  }, 1_000);
}

export function track(event: AnalyticsEvent, props: Record<string, AnalyticsValue | undefined> = {}) {
  if (enabled === false) return;
  queue.push(withId({ event, props: cleanProps(event, props), at: new Date().toISOString() }));
  if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
  persist();
}

/** Follows the "share usage data" setting; off clears the queue on this phone. */
export function setAnalyticsEnabled(value: boolean) {
  enabled = value;
  if (!value) clearAnalyticsQueue();
}

/**
 * Drops every event still waiting on this phone. Used when the account is
 * deleted: the server attaches events to whoever sends them, so leftovers
 * would otherwise land on the next account signed in here.
 */
export function clearAnalyticsQueue() {
  cleared = true;
  queue = [];
  inFlight.clear();
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  void AsyncStorage.removeItem(STORAGE_KEY).catch(() => undefined);
}

/**
 * Hands queued events to a request that is about to go out anyway. Call
 * `settle(true)` once it succeeded (the events are then dropped here) or
 * `settle(false)` so they ride on a later request.
 */
export function analyticsAttachment(): { payload?: AnalyticsBatch; settle: (ok: boolean) => void } {
  if (enabled !== true || !restored) return { settle: () => undefined };
  const batch = queue.filter(entry => !inFlight.has(entry.id)).slice(0, MAX_EVENTS_PER_BATCH);
  if (!batch.length) return { settle: () => undefined };
  const ids = new Set(batch.map(entry => entry.id));
  ids.forEach(id => inFlight.add(id));
  return {
    payload: {
      appVersion: Constants.expoConfig?.version ?? '',
      platform: Platform.OS,
      events: batch.map(({ event, props, at }) => ({ event, props, at })),
    },
    settle: ok => {
      ids.forEach(id => inFlight.delete(id));
      if (!ok) return;
      queue = queue.filter(entry => !ids.has(entry.id));
      persist();
    },
  };
}
