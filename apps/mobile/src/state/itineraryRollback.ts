import type { Destination, Group, GroupState } from '../types';
import type { ActiveGatheringState } from '../types/coreData';
import type { Json } from '../types/database.types';
import { toJsonRecord } from '../utils/storedJson';

export interface ItineraryRollback {
  before: Destination[];
  after: Destination[];
  beforeActiveGathering?: ActiveGatheringState;
  afterActiveGathering?: ActiveGatheringState;
  beforeGroup?: Group;
  afterGroup?: Group;
  beforeDailyAccommodations?: GroupState['dailyAccommodations'];
  afterDailyAccommodations?: GroupState['dailyAccommodations'];
}

export function operationWirePayload(payload: Record<string, unknown>): { [key: string]: Json | undefined } {
  const { _localRollback, _localBeforeSolo, ...wire } = payload;
  return toJsonRecord(wire) ?? {};
}

const DESTINATION_FIELDS: readonly (keyof Destination)[] = [
  'id',
  'title',
  'order',
  'day',
  'address',
  'coordinates',
  'meetAt',
  'meetRedMinutes',
  'subgroupId',
  'closedAt',
  'closedBySessionId',
  'emoji',
  'markerColor',
  'kind',
  'stayAnchor',
  'providerPlaceId',
];

function restoreDestinationField<K extends keyof Destination>(
  target: Destination,
  field: K,
  value: Destination[K],
): void {
  if (value === undefined) {
    delete target[field];
  } else {
    target[field] = value;
  }
}

/** Undo only this operation's changed fields, preserving unrelated newer work. */
export function rollbackItinerary(current: Destination[], rollback: ItineraryRollback): Destination[] {
  const before = new Map(rollback.before.map(item => [item.id, item]));
  const after = new Map(rollback.after.map(item => [item.id, item]));
  const result = current.filter(item => before.has(item.id) || !after.has(item.id)).map(item => {
    const old = before.get(item.id);
    const applied = after.get(item.id);
    if (!old || !applied) return item;
    const next: Destination = { ...item };
    for (const field of DESTINATION_FIELDS) {
      const a = old[field];
      const b = applied[field];
      if (JSON.stringify(a) !== JSON.stringify(b) && JSON.stringify(next[field]) === JSON.stringify(b)) {
        restoreDestinationField(next, field, a);
      }
    }
    return next;
  });
  for (const item of rollback.before) {
    if (!after.has(item.id) && !result.some(next => next.id === item.id)) result.push(item);
  }
  return result.sort((a, b) => (a.day ?? 0) - (b.day ?? 0) || a.order - b.order);
}

/** Restore the rejected fields only while they still match its local result. */
export function rollbackTripAndStays(
  state: Pick<GroupState, 'group' | 'dailyAccommodations'>,
  rollback: ItineraryRollback,
): Pick<GroupState, 'group' | 'dailyAccommodations'> {
  const group = { ...state.group };
  for (const field of ['tripDays', 'departureDate', 'accommodationAutoAdd'] as const) {
    if (rollback.beforeGroup && rollback.afterGroup && group[field] === rollback.afterGroup[field]) {
      Object.assign(group, { [field]: rollback.beforeGroup[field] });
    }
  }
  if (!rollback.beforeDailyAccommodations || !rollback.afterDailyAccommodations) return { ...state, group };
  const before = new Map(rollback.beforeDailyAccommodations.map(stay => [stay.stayDate, stay]));
  const after = new Map(rollback.afterDailyAccommodations.map(stay => [stay.stayDate, stay]));
  const current = new Map((state.dailyAccommodations ?? []).map(stay => [stay.stayDate, stay]));
  for (const date of new Set([...before.keys(), ...after.keys()])) {
    if (JSON.stringify(current.get(date)) !== JSON.stringify(after.get(date))) continue;
    const old = before.get(date);
    if (old) current.set(date, old); else current.delete(date);
  }
  return { group, dailyAccommodations: [...current.values()].sort((a, b) => a.stayDate.localeCompare(b.stayDate)) };
}
