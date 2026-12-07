import { isRoomEntryFee, type RoomEntryFee } from '@/game/coin-economy';
import type { GameVariant, TableLength } from '@/game/types';
import { analyticsAttachment } from '@/analytics/analytics';
import { applyEveningStatus } from './evening';
import { supabase } from './supabase';

export type RoomActivity = { entryFee: RoomEntryFee; waitingPlayers: number; closestTablePlayers: number };
/** Players at running paid tables, and the last day's wins at the big tables. */
export type TableHighlights = {
  playing: { entryFee: RoomEntryFee; players: number }[];
  bigWins: { username: string; entryFee: RoomEntryFee; payout: number; wonAt: string }[];
};
type HighlightsRow = {
  playing?: { entryFee: number; players: number }[];
  bigWins?: { username: string; entryFee: number; payout: number; wonAt: string }[];
};

export async function fetchRoomActivity(variant: GameVariant = 'amerikano', length: TableLength = 'full'): Promise<RoomActivity[]> {
  return (await fetchLobby(variant, length)).activity;
}

/** Counts and highlights for one kind of table: short Amerikano tables have their own queue. */
export async function fetchLobby(variant: GameVariant = 'amerikano', length: TableLength = 'full'): Promise<{ activity: RoomActivity[]; highlights: TableHighlights | null }> {
  if (!supabase) return { activity: [], highlights: null };
  // Queued usage events ride along on the lobby refresh.
  const analytics = analyticsAttachment();
  let response;
  try {
    response = await supabase.functions.invoke<{
      activity?: { entry_fee: number; waiting_players: number; closest_table_players: number }[];
      highlights?: HighlightsRow | null;
      evening?: unknown;
      error?: string;
    }>('room', { body: { type: 'activity', variant, length: variant === 'amerikano' ? length : 'full', analytics: analytics.payload } });
  } catch (failure) {
    analytics.settle(false);
    throw failure;
  }
  const { data, error } = response;
  analytics.settle(!error && !data?.error);
  if (error || data?.error) throw error ?? new Error(data?.error);
  applyEveningStatus(data?.evening);
  const activity = (data?.activity ?? []).filter(item => isRoomEntryFee(item.entry_fee)).map(item => ({
    entryFee: item.entry_fee as RoomEntryFee,
    waitingPlayers: Number(item.waiting_players),
    closestTablePlayers: Number(item.closest_table_players),
  }));
  // Servers from before the big-table rewards send no highlights.
  const row = data?.highlights;
  const highlights = row ? {
    playing: (row.playing ?? []).filter(item => isRoomEntryFee(item.entryFee))
      .map(item => ({ entryFee: item.entryFee as RoomEntryFee, players: Number(item.players) })),
    bigWins: (row.bigWins ?? []).filter(item => isRoomEntryFee(item.entryFee))
      .map(item => ({ username: String(item.username), entryFee: item.entryFee as RoomEntryFee, payout: Number(item.payout), wonAt: String(item.wonAt) })),
  } : null;
  return { activity, highlights };
}
