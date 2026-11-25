import { useSyncExternalStore } from 'react';

type PresenceState = { count: number | null; loading: boolean };
let snapshot: PresenceState = { count: null, loading: true };
const listeners = new Set<() => void>();

function update(next: PresenceState) {
  snapshot = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const useOnlinePlayerCount = () => useSyncExternalStore(subscribe, () => snapshot, () => snapshot);

export function resetOnlinePlayerCount() {
  update({ count: null, loading: true });
}

/** The count arrives with the friends refresh (`refreshSocial`); there is no poll of its own. */
export function setOnlinePlayerCount(count: unknown) {
  if (Number.isSafeInteger(count) && (count as number) >= 0) update({ count: count as number, loading: false });
  else markOnlineCountUnavailable();
}

/** A failed refresh keeps the last known count; only a count never received turns into an error. */
export function markOnlineCountUnavailable() {
  if (snapshot.loading) update({ count: snapshot.count, loading: false });
}
