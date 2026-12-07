import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EVENING_BOT_WAIT_MS, EVENING_REMINDER_LEAD_MS, eveningOn, eveningReminderAt, isEveningLive, istanbulDate,
  nextEvening, parseEveningStatus, quickRoomBotWaitMs,
} from '../src/game/evening.ts';

const at = (iso: string) => Date.parse(iso);

test('the evening is 21:30–23:30 in Istanbul, which is 18:30–20:30 UTC all year', () => {
  for (const date of ['2026-01-15', '2026-07-15', '2026-12-07']) {
    const evening = eveningOn(date);
    assert.equal(new Date(evening.startsAt).toISOString(), `${date}T18:30:00.000Z`);
    assert.equal(new Date(evening.endsAt).toISOString(), `${date}T20:30:00.000Z`);
  }
});

test('the Istanbul date turns over at 21:00 UTC', () => {
  assert.equal(istanbulDate(at('2026-12-07T20:59:59Z')), '2026-12-07');
  assert.equal(istanbulDate(at('2026-12-07T21:00:00Z')), '2026-12-08');
});

test('live exactly inside the window', () => {
  assert.equal(isEveningLive(at('2026-12-07T18:29:59Z')), false);
  assert.equal(isEveningLive(at('2026-12-07T18:30:00Z')), true);
  assert.equal(isEveningLive(at('2026-12-07T20:29:59Z')), true);
  assert.equal(isEveningLive(at('2026-12-07T20:30:00Z')), false);
});

test('a pledge is for tonight until the evening ends, then for tomorrow', () => {
  assert.equal(nextEvening(at('2026-12-07T09:00:00Z')).date, '2026-12-07');
  assert.equal(nextEvening(at('2026-12-07T19:00:00Z')).date, '2026-12-07');
  assert.equal(nextEvening(at('2026-12-07T20:30:00Z')).date, '2026-12-08');
  // 00:30 Istanbul belongs to the new day, whose evening is still ahead.
  assert.equal(nextEvening(at('2026-12-07T21:30:00Z')).date, '2026-12-08');
});

test('only Amerikano tables wait longer for people, and only during the evening', () => {
  const live = at('2026-12-07T19:00:00Z');
  const afternoon = at('2026-12-07T12:00:00Z');
  assert.equal(quickRoomBotWaitMs('amerikano', live, 12_000), EVENING_BOT_WAIT_MS);
  assert.equal(quickRoomBotWaitMs('rummy', live, 12_000), 12_000);
  assert.equal(quickRoomBotWaitMs('contract', live, 12_000), 12_000);
  assert.equal(quickRoomBotWaitMs('amerikano', afternoon, 12_000), 12_000);
});

test('the comeback reminder lands five minutes before the evening n days later', () => {
  const now = at('2026-12-07T10:00:00Z');
  assert.equal(eveningReminderAt(now, 2), eveningOn('2026-12-09').startsAt - EVENING_REMINDER_LEAD_MS);
  assert.equal(new Date(eveningReminderAt(now, 2)).toISOString(), '2026-12-09T18:25:00.000Z');
});

test('a missing or malformed server payload hides the feature', () => {
  assert.equal(parseEveningStatus(undefined), null);
  assert.equal(parseEveningStatus({ date: 1 }), null);
  const evening = eveningOn('2026-12-07');
  assert.deepEqual(parseEveningStatus({ ...evening, live: true, going: '4', youGoing: true }),
    { ...evening, live: true, going: 4, youGoing: true });
  assert.equal(parseEveningStatus({ ...evening, going: -2 })?.going, 0);
});
