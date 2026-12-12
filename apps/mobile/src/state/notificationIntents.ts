import type { MapIntent } from '../utils/notificationActions';

let queued: MapIntent[] = [];
const listeners = new Set<() => void>();

/** Holds a notification intent until the map of its group is on screen to act on it. */
export function queueMapIntent(intent: MapIntent): void {
  queued = [...queued.filter(item => !(item.groupId === intent.groupId && item.kind === intent.kind)), intent];
  for (const listener of listeners) listener();
}

export function takeMapIntents(groupId: string): MapIntent[] {
  const taken = queued.filter(item => item.groupId === groupId);
  if (taken.length > 0) queued = queued.filter(item => item.groupId !== groupId);
  return taken;
}

export function subscribeMapIntents(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
