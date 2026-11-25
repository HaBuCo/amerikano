/** Rounds a player finishes before the first ask: enough to know the game, early enough to still be here. */
export const REVIEW_MIN_ROUNDS = 4;
/** Leaving a match part-way asks sooner: one finished round is enough to have an opinion. */
export const REVIEW_MIN_ROUNDS_ON_LEAVE = 1;
export const REVIEW_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000;

/** `won`: going out in a round or winning a match. `left`: leaving a match before it ends. */
export type ReviewMoment = 'won' | 'left';

/**
 * The store review sheet appears after a good moment (going out in a round, or
 * winning a match) once the player has finished a few rounds, or when they
 * leave a match part-way after at least one round, since a whole match can be
 * a long wait. At most once per interval; Apple and Google apply their own
 * quotas on top of this (Apple: three times a year), so asking more often here
 * costs nothing.
 */
export function shouldRequestReview({ moment, roundsPlayed, lastAskedAt, now }: {
  moment: ReviewMoment | null;
  roundsPlayed: number;
  lastAskedAt: number | null;
  now: number;
}) {
  if (moment === null) return false;
  if (roundsPlayed < (moment === 'left' ? REVIEW_MIN_ROUNDS_ON_LEAVE : REVIEW_MIN_ROUNDS)) return false;
  return lastAskedAt === null || now - lastAskedAt >= REVIEW_INTERVAL_MS;
}
