import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { sanitizeBatch } from '../../../src/analytics/events.ts';

/**
 * Stores the analytics events a request carried. Best effort: the request
 * that carried them succeeds either way, so the app drops them from its queue.
 */
export async function recordAnalytics(admin: SupabaseClient, userId: string, raw: unknown) {
  try {
    const batch = sanitizeBatch(raw, Date.now());
    if (!batch) return;
    const { error } = await admin.from('analytics_events').insert(batch.events.map(entry => ({
      user_id: userId, event: entry.event, props: entry.props, client_at: entry.at,
      app_version: batch.appVersion, platform: batch.platform,
    })));
    if (error) console.error('Could not record analytics', error.message);
  } catch (error) {
    console.error('Could not record analytics', error instanceof Error ? error.message : String(error));
  }
}
