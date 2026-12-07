import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { isEveningLive, nextEvening, type EveningStatus } from '../../../src/game/evening.ts';

/**
 * The next Amerikano Evening with its pledge count, for a reply the app is
 * already waiting on. Best effort: null leaves the feature hidden this time.
 */
export async function eveningStatus(admin: SupabaseClient, userId: string): Promise<EveningStatus | null> {
  const now = Date.now();
  const evening = nextEvening(now);
  const { data, error } = await admin.rpc('evening_status', { p_user_id: userId, p_date: evening.date });
  if (error) {
    console.error('Could not read evening status', error.message);
    return null;
  }
  const row = (data ?? {}) as { going?: number; youGoing?: boolean };
  return { ...evening, live: isEveningLive(now), going: Number(row.going ?? 0), youGoing: row.youGoing === true };
}

/** Pledges to come to the next evening, or takes the pledge back. */
export async function setEveningPledge(admin: SupabaseClient, userId: string, going: boolean) {
  const { date } = nextEvening(Date.now());
  const result = going
    ? await admin.from('evening_rsvps').upsert({ event_date: date, user_id: userId }, { onConflict: 'event_date,user_id', ignoreDuplicates: true })
    : await admin.from('evening_rsvps').delete().eq('event_date', date).eq('user_id', userId);
  if (result.error) throw result.error;
}

/** A pledged player who sits down at an Amerikano quick table during the evening showed up. */
export async function markEveningShowUp(admin: SupabaseClient, userId: string) {
  const now = Date.now();
  if (!isEveningLive(now)) return;
  const { error } = await admin.from('evening_rsvps').update({ showed_up_at: new Date(now).toISOString() })
    .eq('event_date', nextEvening(now).date).eq('user_id', userId).is('showed_up_at', null);
  if (error) console.error('Could not mark evening show-up', error.message);
}
