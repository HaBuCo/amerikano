import { roundCountForGame } from '../game/game-rules.ts';
import type { RoomView } from '../network/types.ts';
import type { AnalyticsEvent, AnalyticsProps } from './events.ts';

/**
 * Turns the online room's state changes into analytics events: how long a
 * quick-table wait lasted and how it ended, and how far a match got. Pure, so
 * the rules can be tested; the room client feeds it every room update.
 */
type Waiting = { code: string; since: number; fee: number; variant: string; length: string };
type Playing = { code: string; since: number; fee: number; variant: string; length: string; quick: boolean; humans: number; ended: boolean };
export type OnlineTracking = { waiting: Waiting | null; playing: Playing | null };
export type TrackedEvent = { event: AnalyticsEvent; props: AnalyticsProps };
export type ExitOutcome = 'exited' | 'forfeited';

export const initialOnlineTracking: OnlineTracking = { waiting: null, playing: null };

const seconds = (since: number, now: number) => Math.max(0, Math.round((now - since) / 1000));
const humansOf = (room: RoomView) => room.members.filter(member => !member.isBot).length;

function gameEnd(playing: Playing, room: RoomView | null, outcome: string, now: number): TrackedEvent {
  const game = room?.code === playing.code ? room.game : null;
  return {
    event: 'online_game_end',
    props: {
      variant: playing.variant, length: playing.length, fee: playing.fee, quick: playing.quick, outcome, humans: playing.humans,
      seconds: seconds(playing.since, now),
      ...(game ? { round: game.roundIndex + 1, rounds: roundCountForGame(game) } : {}),
    },
  };
}

export function observeRoomChange(state: OnlineTracking, before: RoomView | null, after: RoomView | null, now: number) {
  const events: TrackedEvent[] = [];
  let { waiting, playing } = state;

  // A quick-table wait ends when the game starts, or when the player is no longer at that table.
  const waitingNow = after && after.visibility === 'public' && after.status === 'waiting' && !after.game;
  if (waiting && !(waitingNow && after.code === waiting.code)) {
    const started = Boolean(after && after.code === waiting.code && after.game);
    events.push({
      event: 'matchmake_result',
      props: {
        variant: waiting.variant, length: waiting.length, fee: waiting.fee, outcome: started ? 'started' : 'cancelled', seconds: seconds(waiting.since, now),
        ...(started && after ? { humans: humansOf(after), bots: after.members.length - humansOf(after) } : {}),
      },
    });
    waiting = null;
  }
  if (waitingNow && !waiting) {
    waiting = { code: after.code, since: now, fee: after.entryFee, variant: after.variant ?? 'amerikano', length: after.length ?? 'full' };
  }

  // A running match left behind (the room went away) counts as left.
  if (playing && !playing.ended && (!after || after.code !== playing.code)) {
    events.push(gameEnd(playing, before, 'left', now));
    playing = { ...playing, ended: true };
  }
  const running = after?.game && after.game.phase !== 'game-over';
  // A new match: another table, or a rematch after the last one ended.
  const rematch = playing?.ended && playing.code === after?.code && before?.game?.phase === 'game-over';
  if (after && running && (!playing || playing.code !== after.code || rematch)) {
    playing = {
      code: after.code, since: now, fee: after.entryFee, variant: after.variant ?? 'amerikano', length: after.length ?? 'full',
      quick: after.visibility === 'public', humans: humansOf(after), ended: false,
    };
  }
  if (playing && !playing.ended && after?.code === playing.code && after.game?.phase === 'game-over') {
    events.push(gameEnd(playing, after, 'finished', now));
    playing = { ...playing, ended: true };
  }
  return { state: { waiting, playing }, events };
}

/** The player walked away from a running match (to the menu) or gave it up. */
export function observeOnlineExit(state: OnlineTracking, room: RoomView | null, outcome: ExitOutcome, now: number) {
  const { playing } = state;
  if (!playing || playing.ended || room?.code !== playing.code || !room.game || room.game.phase === 'game-over') {
    return { state, events: [] as TrackedEvent[] };
  }
  return { state: { ...state, playing: { ...playing, ended: true } }, events: [gameEnd(playing, room, outcome, now)] };
}
