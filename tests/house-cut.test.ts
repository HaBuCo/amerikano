import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { HOUSE_CUT_PERCENT, potAfterHouseCut, RESCUE_COINS, RESCUE_FREE_COINS, WIN_AD_BONUS_CAP, winAdBonus } from '../src/game/coin-economy.ts';

test('the table keeps a whole-coin share of the pot, rounded in the players\' favour', () => {
  assert.equal(potAfterHouseCut(2000), 1800);
  assert.equal(potAfterHouseCut(300), 270);
  assert.equal(potAfterHouseCut(105), 95);
  assert.equal(potAfterHouseCut(0), 0);
});

test('the settlement SQL keeps the same house cut as the app shows', () => {
  const sql = readFileSync(new URL('../supabase/migrations/202611300002_house_cut_ad_bonuses.sql', import.meta.url), 'utf8');
  const percent = Number(/house_cut_percent constant integer := (\d+);/.exec(sql)?.[1]);
  assert.equal(percent, HOUSE_CUT_PERCENT);
});

test('a video doubles only a net win, up to the cap', () => {
  assert.equal(winAdBonus(1000, 1350), 350);
  assert.equal(winAdBonus(5000, 6750), WIN_AD_BONUS_CAP);
  assert.equal(winAdBonus(1000, 450), 0);
  assert.equal(winAdBonus(1000, 1000), 0);
});

test('free plus video rescue adds up to what older clients get for free', () => {
  assert.equal(RESCUE_FREE_COINS * 2, RESCUE_COINS);
});
