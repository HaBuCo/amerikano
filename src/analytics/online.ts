import type { GameVariant, TableLength } from '@/game/types';
import type { RoomView } from '@/network/types';
import { track } from './analytics';
import { initialOnlineTracking, observeOnlineExit, observeRoomChange, type ExitOutcome, type TrackedEvent } from './online-transitions';

/** Wires the room client's updates to the online analytics rules. */
let tracking = initialOnlineTracking;

const emit = (events: TrackedEvent[]) => events.forEach(({ event, props }) => track(event, props));

export function trackRoomChange(before: RoomView | null, after: RoomView | null) {
  if (before === after) return;
  const result = observeRoomChange(tracking, before, after, Date.now());
  tracking = result.state;
  emit(result.events);
}

export function trackOnlineExit(room: RoomView | null, outcome: ExitOutcome) {
  const result = observeOnlineExit(tracking, room, outcome, Date.now());
  tracking = result.state;
  emit(result.events);
}

export function trackMatchmakeStart(variant: GameVariant, fee: number, length: TableLength) {
  track('matchmake_start', { variant, length, fee });
}
