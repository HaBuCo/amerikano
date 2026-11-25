import assert from 'node:assert/strict';
import test from 'node:test';

import { REVIEW_INTERVAL_MS, REVIEW_MIN_ROUNDS, REVIEW_MIN_ROUNDS_ON_LEAVE, shouldRequestReview } from '../src/review/review-policy.ts';

const now = Date.UTC(2026, 9, 8);

test('asks only after a good moment once a few rounds are finished', () => {
  assert.equal(shouldRequestReview({ moment: 'won', roundsPlayed: REVIEW_MIN_ROUNDS, lastAskedAt: null, now }), true);
  assert.equal(shouldRequestReview({ moment: null, roundsPlayed: 40, lastAskedAt: null, now }), false);
  assert.equal(shouldRequestReview({ moment: 'won', roundsPlayed: REVIEW_MIN_ROUNDS - 1, lastAskedAt: null, now }), false);
});

test('leaving a match part-way asks after a single finished round', () => {
  assert.equal(shouldRequestReview({ moment: 'left', roundsPlayed: REVIEW_MIN_ROUNDS_ON_LEAVE, lastAskedAt: null, now }), true);
  assert.equal(shouldRequestReview({ moment: 'left', roundsPlayed: 0, lastAskedAt: null, now }), false);
  assert.ok(REVIEW_MIN_ROUNDS_ON_LEAVE < REVIEW_MIN_ROUNDS);
});

test('waits a full interval after the last request or store visit', () => {
  for (const moment of ['won', 'left'] as const) {
    assert.equal(shouldRequestReview({ moment, roundsPlayed: 9, lastAskedAt: now - REVIEW_INTERVAL_MS + 1, now }), false);
    assert.equal(shouldRequestReview({ moment, roundsPlayed: 9, lastAskedAt: now - REVIEW_INTERVAL_MS, now }), true);
  }
});
