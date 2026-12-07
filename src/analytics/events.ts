/**
 * Product analytics: which events exist and which fields each may carry.
 * The app queues events locally and sends them along with requests it makes
 * anyway (friends list, lobby activity), so measuring costs no extra Edge
 * Function calls. Shared with the Edge Functions, which accept only these.
 */
export const ANALYTICS_EVENTS = {
  session_start: ['language', 'variant'],
  notification_open: ['kind'],
  lesson_progress: ['lesson', 'step'],
  single_game_start: ['variant', 'players', 'resumed'],
  single_game_end: ['variant', 'outcome', 'round', 'rounds', 'seconds'],
  matchmake_start: ['variant', 'length', 'fee'],
  matchmake_result: ['variant', 'length', 'fee', 'outcome', 'seconds', 'humans', 'bots'],
  online_game_end: ['variant', 'length', 'fee', 'quick', 'outcome', 'round', 'rounds', 'humans', 'seconds'],
  evening_card: ['action', 'screen'],
  store_open: [],
  purchase: ['product', 'result'],
  rewarded_ad: ['placement', 'result'],
} as const satisfies Record<string, readonly string[]>;

export type AnalyticsEvent = keyof typeof ANALYTICS_EVENTS;
export type AnalyticsValue = string | number | boolean;
export type AnalyticsProps = Record<string, AnalyticsValue>;
export type AnalyticsEntry = { event: AnalyticsEvent; props: AnalyticsProps; at: string };
export type AnalyticsBatch = { appVersion: string; platform: string; events: AnalyticsEntry[] };

export const MAX_EVENTS_PER_BATCH = 50;
const MAX_TEXT = 40;
/** Events queued offline for longer than this are dated when they arrive instead. */
const MAX_AGE_MS = 30 * 24 * 3600_000;
const MAX_CLOCK_AHEAD_MS = 10 * 60_000;

export const isAnalyticsEvent = (value: unknown): value is AnalyticsEvent =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(ANALYTICS_EVENTS, value);

/** Keeps only the event's own fields, as short text, finite numbers or booleans. */
export function cleanProps(event: AnalyticsEvent, raw: unknown): AnalyticsProps {
  const props: AnalyticsProps = {};
  if (!raw || typeof raw !== 'object') return props;
  const source = raw as Record<string, unknown>;
  for (const key of ANALYTICS_EVENTS[event] as readonly string[]) {
    const value = source[key];
    if (typeof value === 'boolean') props[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) props[key] = Math.round(value * 100) / 100;
    else if (typeof value === 'string' && value) props[key] = value.slice(0, MAX_TEXT);
  }
  return props;
}

/**
 * Reads a batch from an untrusted client. Unknown events are dropped, at most
 * MAX_EVENTS_PER_BATCH are kept, and an implausible device clock is replaced
 * by the arrival time. Returns null when there is nothing to record.
 */
export function sanitizeBatch(raw: unknown, now: number): AnalyticsBatch | null {
  if (!raw || typeof raw !== 'object') return null;
  const source = raw as Record<string, unknown>;
  if (!Array.isArray(source.events)) return null;
  const events: AnalyticsEntry[] = [];
  for (const item of source.events.slice(0, MAX_EVENTS_PER_BATCH)) {
    if (!item || typeof item !== 'object') continue;
    const { event, props, at } = item as Record<string, unknown>;
    if (!isAnalyticsEvent(event)) continue;
    const time = typeof at === 'string' ? Date.parse(at) : NaN;
    const plausible = Number.isFinite(time) && time <= now + MAX_CLOCK_AHEAD_MS && time >= now - MAX_AGE_MS;
    events.push({ event, props: cleanProps(event, props), at: new Date(plausible ? time : now).toISOString() });
  }
  if (!events.length) return null;
  const appVersion = typeof source.appVersion === 'string' && /^[\w.-]{1,20}$/.test(source.appVersion) ? source.appVersion : '';
  const platform = source.platform === 'ios' || source.platform === 'android' || source.platform === 'web' ? source.platform : 'unknown';
  return { appVersion, platform, events };
}
