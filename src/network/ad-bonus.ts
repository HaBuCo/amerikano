import { useSyncExternalStore } from 'react';
import { showRewarded } from '@/ads/rewarded';
import type { AdBonusKind } from '@/game/coin-economy';
import { supabase } from './supabase';
import { refreshWallet } from './wallet';
import { track } from '@/analytics/analytics';

// "Watch a video, double it" for the daily gift, the rescue and a paid win.
// The server decides the amount and allows each moment once.
// `kind` is the offer the last error or notice belongs to, so each screen shows only its own.
type AdBonusState = { busy: AdBonusKind | null; kind: AdBonusKind | null; error: string; notice: string; claimedWinFor: string | null };
let snapshot: AdBonusState = { busy: null, kind: null, error: '', notice: '', claimedWinFor: null };
const listeners = new Set<() => void>();
function update(patch: Partial<AdBonusState>) {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach(listener => listener());
}
export const useAdBonus = () => useSyncExternalStore(
  listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  () => snapshot, () => snapshot,
);

async function claimFromServer(kind: AdBonusKind) {
  if (!supabase) throw new Error('Supabase bağlantısı yapılandırılmadı.');
  const { data, error } = await supabase.functions.invoke<{ coins?: number; bonus?: number; error?: string }>('store', {
    body: { type: 'claim-ad-bonus', kind },
  });
  if (error) {
    let message = 'Video ödülü alınamadı.';
    if (typeof error === 'object' && 'context' in error) {
      try {
        const body = await (error as { context: Response }).context.clone().json() as { error?: string };
        if (body.error) message = body.error;
      } catch { /* Keep the generic message. */ }
    }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return Number(data?.bonus ?? 0);
}

/**
 * Shows a rewarded video and, once it is earned, asks the server for the bonus.
 * `winKey` names the paid match a win bonus belongs to, so its button hides
 * after one claim. A missing video never strands a player who is out of coins:
 * the second half of the rescue is paid anyway.
 */
export async function claimAdBonus(kind: AdBonusKind, winKey?: string) {
  if (snapshot.busy) return false;
  update({ busy: kind, kind, error: '', notice: '' });
  try {
    const video = await showRewarded();
    track('rewarded_ad', { placement: kind, result: video === 'dismissed' ? 'dismissed' : video === 'unavailable' ? 'unavailable' : 'watched' });
    if (video === 'dismissed') return false;
    if (video === 'unavailable' && kind !== 'rescue') {
      update({ error: 'Şu anda video yok. Biraz sonra tekrar dene.' });
      return false;
    }
    const bonus = await claimFromServer(kind);
    if (kind === 'win' && winKey) update({ claimedWinFor: winKey });
    update({ notice: bonus > 0 ? `+${bonus.toLocaleString()} ✦` : '' });
    await refreshWallet();
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Video ödülü alınamadı.';
    // A win that can no longer be doubled should not keep offering it.
    if (kind === 'win' && winKey && /zaten aldın|alınamıyor|hakların bitti/.test(message)) update({ claimedWinFor: winKey });
    update({ error: message });
    return false;
  } finally {
    update({ busy: null });
  }
}

export function clearAdBonusMessages() { update({ error: '', notice: '' }); }
