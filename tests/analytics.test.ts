import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanProps, MAX_EVENTS_PER_BATCH, sanitizeBatch } from '../src/analytics/events.ts';
import { initialOnlineTracking, observeOnlineExit, observeRoomChange, type OnlineTracking } from '../src/analytics/online-transitions.ts';
import type { RoomView } from '../src/network/types.ts';

const now = Date.parse('2026-12-07T19:00:00Z');

test('only the fields an event declares are kept, as short plain values', () => {
  assert.deepEqual(cleanProps('matchmake_start', { variant: 'amerikano', fee: 100, secret: 'x', nested: { a: 1 } }), { variant: 'amerikano', fee: 100 });
  assert.deepEqual(cleanProps('single_game_end', { outcome: 'x'.repeat(100), seconds: Number.NaN, round: 3.14159 }), { outcome: 'x'.repeat(40), round: 3.14 });
  assert.deepEqual(cleanProps('store_open', { anything: 1 }), {});
});

test('a batch drops unknown events, caps its size and fixes implausible clocks', () => {
  const at = new Date(now - 60_000).toISOString();
  const batch = sanitizeBatch({
    appVersion: '1.2.5', platform: 'ios',
    events: [
      { event: 'store_open', at },
      { event: 'drop_table', at },
      { event: 'notification_open', props: { kind: 'daily-gift' }, at: '2030-01-01T00:00:00Z' },
      { event: 'session_start', props: { language: 'tr' }, at: 'not a date' },
      null,
    ],
  }, now);
  assert.ok(batch);
  assert.equal(batch.appVersion, '1.2.5');
  assert.equal(batch.platform, 'ios');
  assert.deepEqual(batch.events.map(item => item.event), ['store_open', 'notification_open', 'session_start']);
  assert.equal(batch.events[0].at, at);
  assert.equal(batch.events[1].at, new Date(now).toISOString());
  assert.equal(batch.events[2].at, new Date(now).toISOString());

  const many = sanitizeBatch({ events: Array.from({ length: 80 }, () => ({ event: 'store_open', at })) }, now);
  assert.equal(many?.events.length, MAX_EVENTS_PER_BATCH);
  assert.equal(many?.platform, 'unknown');
  assert.equal(sanitizeBatch({ appVersion: '1.0; drop', events: [{ event: 'store_open', at }] }, now)?.appVersion, '');
});

test('nothing to record gives null', () => {
  for (const raw of [undefined, null, 'x', {}, { events: 'x' }, { events: [{ event: 'nope' }] }]) assert.equal(sanitizeBatch(raw, now), null);
});

type Member = RoomView['members'][number];
const member = (id: string, isBot = false): Member => ({
  id, name: id, connected: true, ready: true, avatarKey: 'gold', level: 1, gamesPlayed: 0, wins: 0, missedTurns: 0, botControlled: isBot, isBot,
});
const game = (roundIndex: number, phase = 'play') => ({ roundIndex, phase, rules: { variant: 'amerikano' } }) as unknown as RoomView['game'];
const room = (patch: Partial<RoomView>): RoomView => ({
  code: 'ABC123', hostId: 'a', status: 'waiting', visibility: 'public', variant: 'amerikano', you: 'a', revision: 1,
  entryFee: 100, coinPot: 0, myPrize: 0, coinSettled: false, members: [member('a')], game: null, ...patch,
});

function run(steps: [RoomView | null, number][]) {
  let state: OnlineTracking = initialOnlineTracking;
  let before: RoomView | null = null;
  const events = [];
  for (const [after, at] of steps) {
    const result = observeRoomChange(state, before, after, at);
    state = result.state;
    events.push(...result.events);
    before = after;
  }
  return { state, events, before };
}

test('a quick-table wait that turns into a match reports the wait, then the finished match', () => {
  const seated = room({ members: [member('a'), member('b'), member('bot', true), member('bot2', true)] });
  const { events } = run([
    [room({}), now],
    [room({ revision: 2 }), now + 5_000],
    [{ ...seated, status: 'playing', game: game(0) }, now + 31_000],
    [{ ...seated, status: 'playing', game: game(11) }, now + 1_800_000],
    [{ ...seated, status: 'finished', game: game(11, 'game-over') }, now + 1_900_000],
    [{ ...seated, status: 'finished', game: game(11, 'game-over'), revision: 9 }, now + 1_905_000],
  ]);
  assert.deepEqual(events, [
    { event: 'matchmake_result', props: { variant: 'amerikano', length: 'full', fee: 100, outcome: 'started', seconds: 31, humans: 2, bots: 2 } },
    { event: 'online_game_end', props: { variant: 'amerikano', length: 'full', fee: 100, quick: true, outcome: 'finished', humans: 2, seconds: 1869, round: 12, rounds: 12 } },
  ]);
});

test('leaving the waiting table reports a cancelled wait', () => {
  const { events } = run([[room({}), now], [null, now + 40_000]]);
  assert.deepEqual(events, [{ event: 'matchmake_result', props: { variant: 'amerikano', length: 'full', fee: 100, outcome: 'cancelled', seconds: 40 } }]);
});

test('walking away from a running match reports the round once, and a later room loss adds nothing', () => {
  const playing = room({ status: 'playing', members: [member('a'), member('b'), member('c')], game: game(3) });
  const started = run([[playing, now]]);
  const exit = observeOnlineExit(started.state, playing, 'exited', now + 600_000);
  assert.deepEqual(exit.events, [{ event: 'online_game_end', props: { variant: 'amerikano', length: 'full', fee: 100, quick: true, outcome: 'exited', humans: 3, seconds: 600, round: 4, rounds: 12 } }]);
  assert.equal(observeOnlineExit(exit.state, playing, 'forfeited', now + 601_000).events.length, 0);
  assert.equal(observeRoomChange(exit.state, playing, null, now + 700_000).events.length, 0);
});

test('a room that disappears mid-match counts as left; a private rematch is a new match', () => {
  const playing = room({ visibility: 'private', status: 'playing', game: game(2) });
  assert.equal(run([[playing, now], [null, now + 1_000]]).events[0].props.outcome, 'left');
  const { events } = run([
    [playing, now],
    [{ ...playing, game: game(5, 'game-over') }, now + 1_000],
    [{ ...playing, game: game(0) }, now + 2_000],
    [{ ...playing, game: game(1, 'game-over') }, now + 3_000],
  ]);
  assert.deepEqual(events.map(item => [item.props.outcome, item.props.quick]), [['finished', false], ['finished', false]]);
});

test('a short table reports its length with the wait and the match', () => {
  const shortGame = { roundIndex: 5, phase: 'game-over', rules: { variant: 'amerikano', contractSequence: [0, 2, 5, 7, 10, 11] } } as unknown as RoomView['game'];
  const seated = room({ length: 'short', members: [member('a'), member('b'), member('c')] });
  const { events } = run([
    [room({ length: 'short' }), now],
    [{ ...seated, status: 'playing', game: { ...shortGame!, roundIndex: 0, phase: 'play' } }, now + 10_000],
    [{ ...seated, status: 'finished', game: shortGame }, now + 910_000],
  ]);
  assert.deepEqual(events.map(item => [item.event, item.props.length, item.props.rounds]), [
    ['matchmake_result', 'short', undefined],
    ['online_game_end', 'short', 6],
  ]);
});
