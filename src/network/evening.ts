import { useSyncExternalStore } from 'react';

import { istanbulDate, parseEveningStatus, type EveningStatus } from '@/game/evening';
import { supabase } from './supabase';

/**
 * The next Amerikano Evening. It arrives with the lobby activity and the
 * friends refresh; only pledging makes a request of its own. `receivedAt` is
 * when it arrived, so screens tell tonight from tomorrow without reading the
 * clock while rendering.
 */
type State = { status: EveningStatus | null; receivedAt: number; busy: boolean; error: string };

let snapshot: State = { status: null, receivedAt: 0, busy: false, error: '' };
const listeners = new Set<() => void>();
const update = (patch: Partial<State>) => {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach(listener => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export const useEvening = () => useSyncExternalStore(subscribe, () => snapshot, () => snapshot);

/** Old servers send nothing; then the last known status stays, or the feature stays hidden. */
export function applyEveningStatus(raw: unknown) {
  const status = parseEveningStatus(raw);
  if (!status) return;
  const previous = snapshot.status;
  const now = Date.now();
  // An unchanged status still moves on at midnight, when "tomorrow" becomes "tonight".
  if (previous && previous.date === status.date && previous.going === status.going
    && previous.youGoing === status.youGoing && previous.live === status.live
    && istanbulDate(now) === istanbulDate(snapshot.receivedAt)) return;
  update({ status, receivedAt: now });
}

/** Pledges to come to the next evening, or takes the pledge back. Resolves to whether it worked. */
export async function setEveningGoing(going: boolean) {
  if (!supabase || snapshot.busy) return false;
  update({ busy: true, error: '' });
  try {
    const { data, error } = await supabase.functions.invoke<{ evening?: unknown; error?: string }>('social', { body: { type: 'evening-rsvp', going } });
    if (error || data?.error) throw new Error(data?.error || 'Katılım kaydedilemedi.');
    applyEveningStatus(data?.evening);
    update({ busy: false });
    return true;
  } catch (failure) {
    update({ busy: false, error: failure instanceof Error ? failure.message : 'Katılım kaydedilemedi.' });
    return false;
  }
}
