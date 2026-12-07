import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { actingPlayerId, applyAction, createGame, lengthForRuleset, RULESET_ID, rulesetForVariant, rulesForTable, SHORT_RULESET_ID, variantForRuleset } from '../src/game/engine.ts';
import { botAction } from '../src/game/bot.ts';
import { ROUND_CONTRACTS } from '../src/game/contracts.ts';
import { HOUSE_CUT_PERCENT, potAfterHouseCut, shortTablePayout } from '../src/game/coin-economy.ts';
import { normalizeGameRules, openingJokerRestricted, roundCountForGame, SHORT_AMERIKANO_DEALS, shortAmerikanoSequence, validTableLength } from '../src/game/game-rules.ts';
import { createSeatedRoomGame } from '../src/game/room-game.ts';
import { parseSingleGameOptions, profileOptions, roundsForLength, rulesFromSingleOptions } from '../src/game/single-game-options.ts';

// mulberry32: unlike a bare LCG, its first draw is well spread even for small seeds.
const seeded = (seed: number) => () => {
  seed = (seed + 0x6D2B79F5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const FINAL = ROUND_CONTRACTS.length - 1;

test('a short match opens with a three-card contract, ends with the final, and climbs in between', () => {
  const openers = new Set<number>();
  const middles = new Set<string>();
  for (let seed = 1; seed <= 400; seed++) {
    const sequence = shortAmerikanoSequence(seeded(seed));
    assert.equal(sequence.length, SHORT_AMERIKANO_DEALS);
    assert.ok(sequence[0] === 0 || sequence[0] === 1, `opener ${sequence[0]}`);
    assert.equal(sequence[5], FINAL);
    assert.equal(ROUND_CONTRACTS[sequence[5]].final, true);
    const middle = sequence.slice(1, 5);
    assert.deepEqual(middle, [...middle].sort((a, b) => a - b), 'easiest to hardest');
    assert.equal(new Set(sequence).size, 6, 'no contract twice');
    // The other three-card contract may still come up in between.
    assert.ok(middle.every(index => index >= 0 && index < FINAL && index !== sequence[0]));
    openers.add(sequence[0]);
    middles.add(middle.join(','));
  }
  assert.deepEqual([...openers].sort(), [0, 1]);
  assert.ok(middles.size > 50, 'the middle deals vary from match to match');
});

test('even an extreme random source stays inside the contracts', () => {
  for (const value of [0, 0.999999999]) {
    const sequence = shortAmerikanoSequence(() => value);
    assert.equal(new Set(sequence).size, 6);
    assert.ok(sequence.every(index => index >= 0 && index <= FINAL));
  }
});

test('short tables have their own ruleset and only Amerikano has one', () => {
  assert.equal(rulesetForVariant('amerikano', 'short'), SHORT_RULESET_ID);
  assert.equal(rulesetForVariant('amerikano'), RULESET_ID);
  assert.equal(rulesetForVariant('rummy', 'short'), 'rummy-v1');
  assert.equal(variantForRuleset(SHORT_RULESET_ID), 'amerikano');
  assert.equal(lengthForRuleset(SHORT_RULESET_ID), 'short');
  assert.equal(lengthForRuleset(RULESET_ID), 'full');
  assert.equal(validTableLength('short'), 'short');
  assert.equal(validTableLength('anything'), 'full');
  assert.deepEqual(rulesForTable('amerikano', 'full', Math.random), { variant: 'amerikano' });
  assert.deepEqual(rulesForTable('contract', 'short', Math.random), { variant: 'contract' });
});

test('a short table deals six rounds and bars the Joker from the opening only in the first two', () => {
  const rules = rulesForTable('amerikano', 'short', seeded(7));
  assert.equal(normalizeGameRules(rules).jokerOpeningRestrictionRounds, 2);
  const game = createSeatedRoomGame([{ id: 'a', name: 'A', isBot: false }, { id: 'b', name: 'B', isBot: true }, { id: 'c', name: 'C', isBot: true }], seeded(3), rules);
  assert.equal(roundCountForGame(game), 6);
  assert.deepEqual([0, 1, 2, 5].map(roundIndex => openingJokerRestricted({ ...game, roundIndex })), [true, true, false, false]);
});

test('bots play a short table through all six rounds', { timeout: 60000 }, () => {
  const random = seeded(29);
  let state = createGame(['a', 'b', 'c', 'd'], random, rulesForTable('amerikano', 'short', random));
  let actions = 0;
  let rounds = 1;
  while (state.phase !== 'game-over' && actions++ < 6000) {
    const action = state.phase === 'round-over' ? { type: 'next' as const } : botAction(state);
    assert.ok(action, 'Bot must always have a legal action');
    const next = applyAction(state, actingPlayerId(state), action, random);
    assert.notEqual(next, state, 'Bot action must be legal');
    if (next.roundIndex !== state.roundIndex) rounds++;
    state = next;
  }
  assert.equal(state.phase, 'game-over');
  assert.equal(rounds, 6);
});

test('a short table halves wins and losses and still keeps the house cut', () => {
  // Four players at a 1,000 table: the full-table awards of a 4,000 pot.
  const fee = 1000;
  const awards = [2700, 540, 270, 90];
  const payouts = awards.map(award => shortTablePayout(award, fee));
  assert.deepEqual(payouts, [1800, 720, 585, 495]);
  assert.deepEqual(payouts.map(payout => payout - fee), [800, -280, -415, -505]);
  assert.equal(payouts.reduce((a, b) => a + b, 0), potAfterHouseCut(4 * fee));
  // Nobody wins more or loses more than at a full table.
  awards.forEach((award, index) => assert.ok(Math.abs(payouts[index] - fee) <= Math.abs(award - fee)));
  // A player who left gets nothing at a full table and loses a little over half here.
  assert.equal(shortTablePayout(0, fee), 450);
  // Rounding never pays out more than the pot after the cut.
  for (const fee of [100, 250, 500, 1000, 2500, 5000]) {
    for (const award of [0, 1, 7, fee, Math.floor(fee * 1.35), fee * 5]) {
      assert.ok(shortTablePayout(award, fee) * 2 <= award + fee * (100 - HOUSE_CUT_PERCENT) / 100);
    }
  }
});

test('the settlement SQL halves short tables the same way', () => {
  const sql = readFileSync(new URL('../supabase/migrations/202612080001_short_amerikano_tables.sql', import.meta.url), 'utf8');
  assert.equal(Number(/house_cut_percent constant integer := (\d+);/.exec(sql)?.[1]), HOUSE_CUT_PERCENT);
  assert.ok(sql.includes(`short_table := selected_room.ruleset = '${SHORT_RULESET_ID}';`));
  assert.ok(sql.includes('share := (share + coin_entry.entry_fee - coin_entry.entry_fee * house_cut_percent / 100) / 2;'));
});

test('the quick single-player game deals like a short online table', () => {
  const quick = { ...profileOptions('classic', 'amerikano'), profile: 'custom' as const, length: 'quick' as const };
  const rules = rulesFromSingleOptions(quick, seeded(11));
  assert.equal(roundsForLength('amerikano', 'quick'), 6);
  assert.equal(rules.contractSequence.length, 6);
  assert.ok(rules.contractSequence[0] === 0 || rules.contractSequence[0] === 1);
  assert.equal(rules.contractSequence[5], FINAL);
  assert.equal(rules.jokerOpeningRestrictionRounds, 2);
  // A new game draws new middle deals.
  const draws = new Set(Array.from({ length: 30 }, (_, seed) => rulesFromSingleOptions(quick, seeded(seed)).contractSequence.join(',')));
  assert.ok(draws.size > 10);
  // A saved "first 4 deals" choice still means the first two in a quick game.
  assert.equal(rulesFromSingleOptions(parseSingleGameOptions(JSON.stringify({ ...quick, jokerOpeningRestrictionRounds: 4 })), seeded(1)).jokerOpeningRestrictionRounds, 2);
});

test('the other single-player games keep their deals and Joker ban', () => {
  assert.equal(rulesFromSingleOptions(profileOptions('relaxed', 'amerikano'), seeded(1)).jokerOpeningRestrictionRounds, 0, 'relaxed keeps the ban off');
  const classic = rulesFromSingleOptions(profileOptions('classic', 'amerikano'), seeded(1));
  assert.deepEqual(classic.contractSequence, ROUND_CONTRACTS.map((_, index) => index));
  assert.equal(classic.jokerOpeningRestrictionRounds, 5);
  const fast = rulesFromSingleOptions(profileOptions('fast', 'amerikano'), seeded(1));
  assert.deepEqual(fast.contractSequence, [0, 4, 11]);
  assert.equal(fast.jokerOpeningRestrictionRounds, 5);
  const rummy = normalizeGameRules(rulesFromSingleOptions({ ...profileOptions('relaxed', 'rummy') }, seeded(1)));
  assert.equal(rummy.rummyRounds, 5);
  assert.equal(rummy.jokerOpeningRestrictionRounds, 0);
});
