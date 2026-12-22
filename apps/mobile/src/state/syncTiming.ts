import { syncTimingScale, type LocationPowerMode } from '../utils/locationPolicy';
let current = syncTimingScale(false, 'allDay');
export function setSyncTimingProfile(highAccuracy: boolean, powerMode: LocationPowerMode): void {
  current = syncTimingScale(highAccuracy, powerMode);
}
export function currentSyncTimingScale(): number { return current; }

const healthyRealtime = new Map<string, number>();

/** Marks the group's realtime channel SUBSCRIBED until the returned release runs. */
export function holdGroupRealtimeHealthy(groupId: string): () => void {
  healthyRealtime.set(groupId, (healthyRealtime.get(groupId) ?? 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const count = (healthyRealtime.get(groupId) ?? 1) - 1;
    if (count > 0) healthyRealtime.set(groupId, count);
    else healthyRealtime.delete(groupId);
  };
}

const hydrateDueUntil = new Map<string, number>();

export function promiseGroupHydrate(groupId: string, withinMs: number): void {
  hydrateDueUntil.set(groupId, Date.now() + withinMs);
}

export function repairSnapshotRequest(groupId: string): false | undefined {
  return healthyRealtime.has(groupId) || Date.now() < (hydrateDueUntil.get(groupId) ?? 0) ? false : undefined;
}
