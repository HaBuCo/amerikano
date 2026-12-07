import type { GameVariant } from './types.ts';

/**
 * Amerikano Evening: every day 21:30–23:30 Istanbul time, Turkish players
 * gather at the Amerikano quick tables. Turkey stays on UTC+3 all year (no
 * daylight saving since 2016), so the window is fixed in UTC: 18:30–20:30.
 *
 * Shared by the app and the Edge Functions; changing these constants and
 * redeploying the functions moves the server side without an app release.
 */
const ISTANBUL_OFFSET_MS = 3 * 3600_000;
const DAY_MS = 24 * 3600_000;
export const EVENING_START_MINUTES = 21 * 60 + 30;
export const EVENING_END_MINUTES = 23 * 60 + 30;
/** The local reminder fires this long before the evening starts. */
export const EVENING_REMINDER_LEAD_MS = 5 * 60_000;
/** During the evening, Amerikano quick tables wait this long for people before bots sit down. */
export const EVENING_BOT_WAIT_MS = 30_000;
/** Below this many pledges the count is not shown: "0 kişi geliyor" scares people off. */
export const EVENING_VISIBLE_GOING = 3;

export type EveningWindow = { date: string; startsAt: number; endsAt: number };

/** The Istanbul calendar date (YYYY-MM-DD) at `now`. */
export function istanbulDate(now: number) {
  return new Date(now + ISTANBUL_OFFSET_MS).toISOString().slice(0, 10);
}

/** The evening on the given Istanbul date. */
export function eveningOn(date: string): EveningWindow {
  const midnight = Date.parse(`${date}T00:00:00.000Z`) - ISTANBUL_OFFSET_MS;
  return { date, startsAt: midnight + EVENING_START_MINUTES * 60_000, endsAt: midnight + EVENING_END_MINUTES * 60_000 };
}

/** Tonight's evening until it ends, then tomorrow's: the one a pledge is for. */
export function nextEvening(now: number): EveningWindow {
  const today = eveningOn(istanbulDate(now));
  return now < today.endsAt ? today : eveningOn(istanbulDate(now + DAY_MS));
}

export function isEveningLive(now: number) {
  const evening = eveningOn(istanbulDate(now));
  return now >= evening.startsAt && now < evening.endsAt;
}

/** Bots join a quick table this long after the player sat down. */
export function quickRoomBotWaitMs(variant: GameVariant, now: number, normalWaitMs: number) {
  return variant === 'amerikano' && isEveningLive(now) ? Math.max(normalWaitMs, EVENING_BOT_WAIT_MS) : normalWaitMs;
}

/** The evening `days` from now, minus the reminder lead: when a comeback reminder should point at it. */
export function eveningReminderAt(now: number, days = 0) {
  return eveningOn(istanbulDate(now + days * DAY_MS)).startsAt - EVENING_REMINDER_LEAD_MS;
}

/** What the server sends about the next evening. */
export type EveningStatus = EveningWindow & { live: boolean; going: number; youGoing: boolean };

/** Reads a server payload defensively: old servers send nothing, so the feature stays hidden. */
export function parseEveningStatus(raw: unknown): EveningStatus | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const startsAt = Number(value.startsAt);
  const endsAt = Number(value.endsAt);
  if (typeof value.date !== 'string' || !Number.isFinite(startsAt) || !Number.isFinite(endsAt)) return null;
  return {
    date: value.date, startsAt, endsAt,
    live: value.live === true,
    going: Math.max(0, Math.floor(Number(value.going) || 0)),
    youGoing: value.youGoing === true,
  };
}
