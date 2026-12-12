import type { Coordinates, DailyAccommodation, Destination } from '../types';
import { distanceMeters } from './geo';
import { dateForTripDay, localDayKey } from './tripDay';

const MINUTE_MS = 60_000;

/** Where the scope gathers before departing toward a stop. */
export interface DepartureOrigin {
  kind: 'gathering' | 'completed' | 'stay';
  id: string;
  title: string;
  coordinates: Coordinates;
}

/** The stop an active session of the same scope is gathering at. */
export interface GatheringStop {
  destinationId: string;
  title: string;
  coordinates: Coordinates;
}

function sameScope(a: Destination, b: Destination): boolean {
  return (a.subgroupId ?? null) === (b.subgroupId ?? null);
}

/** Stops whose departure time can be set: open, scheduled, not a night's stay. */
function isTimedStop(destination: Destination, stayIds: ReadonlySet<string>): boolean {
  return destination.day != null && !destination.closedAt
    && destination.kind !== 'accommodation' && !stayIds.has(destination.id);
}

export function stayDestinationIds(dailyAccommodations: readonly DailyAccommodation[]): ReadonlySet<string> {
  return new Set(dailyAccommodations.flatMap(stay => stay.sourceDestinationId ? [stay.sourceDestinationId] : []));
}

/** The next open stop of the same day and scope after `stop`. */
export function nextStopAfter(
  stop: Destination,
  destinations: readonly Destination[],
  stayIds: ReadonlySet<string>,
): Destination | null {
  let next: Destination | null = null;
  for (const candidate of destinations) {
    if (candidate.id === stop.id || candidate.day !== stop.day || !sameScope(candidate, stop)) continue;
    if (!isTimedStop(candidate, stayIds) || candidate.order <= stop.order) continue;
    if (!next || candidate.order < next.order) next = candidate;
  }
  return next;
}

export interface DepartureOriginInput {
  target: Destination;
  destinations: readonly Destination[];
  gathering: GatheringStop | null;
  dailyAccommodations: readonly DailyAccommodation[];
  departureDate: string | null | undefined;
}

/**
 * The gathering place for a departure toward `target`: the stop an active
 * session is gathering at, else the stop completed last that day, else the
 * previous night's accommodation.
 */
export function departureOrigin({
  target, destinations, gathering, dailyAccommodations, departureDate,
}: DepartureOriginInput): DepartureOrigin | null {
  if (gathering && gathering.destinationId !== target.id) {
    return { kind: 'gathering', id: gathering.destinationId, title: gathering.title, coordinates: gathering.coordinates };
  }
  let completed: Destination | null = null;
  for (const candidate of destinations) {
    if (!candidate.closedAt || candidate.day !== target.day || !sameScope(candidate, target)) continue;
    if (candidate.kind === 'accommodation') continue;
    if (!completed || Date.parse(candidate.closedAt) > Date.parse(completed.closedAt as string)) completed = candidate;
  }
  if (completed) {
    return { kind: 'completed', id: completed.id, title: completed.title, coordinates: completed.coordinates };
  }
  if (target.day == null || target.day < 2) return null;
  const night = dateForTripDay(departureDate, target.day - 1);
  const stay = night && dailyAccommodations.find(item => item.stayDate === localDayKey(night));
  return stay ? { kind: 'stay', id: stay.id, title: stay.title, coordinates: stay.coordinates } : null;
}

function byDayOrder(a: Destination, b: Destination): number {
  return (a.day ?? 0) - (b.day ?? 0) || a.order - b.order;
}

/** The scope's next stop and where it departs from, when it is today's to depart toward. */
export function nextDepartureLeg({
  destinations, dailyAccommodations, departureDate, today,
}: Omit<DepartureOriginInput, 'target' | 'gathering'> & { today: number | null }): { origin: DepartureOrigin; next: Destination } | null {
  const stayIds = stayDestinationIds(dailyAccommodations);
  const next = destinations.filter(destination => isTimedStop(destination, stayIds)).sort(byDayOrder)[0];
  if (!next || (today != null && next.day !== today)) return null;
  const origin = departureOrigin({ target: next, destinations, gathering: null, dailyAccommodations, departureDate });
  return origin ? { origin, next } : null;
}

/** The soonest stop whose departure time is still ahead, with the moment its roll call opens. */
export function upcomingRollCall(
  destinations: readonly Destination[],
  nowMs: number,
  defaultRedMinutes: number,
): { stop: Destination; key: string; warnAtMs: number; meetAtMs: number } | null {
  let soonest: { stop: Destination; meetAtMs: number } | null = null;
  for (const stop of destinations) {
    const meetAtMs = stop.meetAt && !stop.closedAt ? Date.parse(stop.meetAt) : NaN;
    if (!Number.isFinite(meetAtMs) || meetAtMs <= nowMs) continue;
    if (!soonest || meetAtMs < soonest.meetAtMs) soonest = { stop, meetAtMs };
  }
  if (!soonest) return null;
  const redMinutes = soonest.stop.meetRedMinutes ?? defaultRedMinutes;
  return {
    stop: soonest.stop,
    key: `${soonest.stop.id}:${soonest.stop.meetAt}`,
    warnAtMs: soonest.meetAtMs - redMinutes * MINUTE_MS,
    meetAtMs: soonest.meetAtMs,
  };
}

/** meet_at moved later by `minutes`, never left in the past. */
export function postponedMeetAt(meetAtIso: string, nowMs: number, minutes: number): string {
  const meetAtMs = Date.parse(meetAtIso);
  const nextMinute = Math.ceil(nowMs / MINUTE_MS) * MINUTE_MS;
  const base = Number.isFinite(meetAtMs) ? Math.max(meetAtMs, nextMinute) : nextMinute;
  return new Date(base + minutes * MINUTE_MS).toISOString();
}

/** Departure-time offsets offered when the next stop has no time. */
export const NEXT_STOP_TIME_OFFSETS_MIN = [30, 60] as const;

export function departureTimeFromNow(nowMs: number, minutes: number): Date {
  return new Date(Math.ceil(nowMs / MINUTE_MS) * MINUTE_MS + minutes * MINUTE_MS);
}

/** Thresholds for inferring that the group left a stop without starting navigation. */
export const DEPARTURE_DETECTION = {
  maxFixAgeMs: 15 * MINUTE_MS,
  maxAccuracyM: 150,
  minDistanceFromOriginM: 300,
  minApproachM: 150,
  minOriginToNextM: 500,
  minMeetLeadMs: 10 * MINUTE_MS,
  minMovingWithoutLeader: 2,
} as const;

export interface DepartureFix {
  userId: string;
  coordinates: Coordinates | null | undefined;
  capturedAtMs: number | null;
  accuracyM: number | null | undefined;
}

export interface DepartureDetectionInput {
  origin: Coordinates;
  next: { coordinates: Coordinates; meetAt?: string | null };
  hasActiveSession: boolean;
  nowMs: number;
  leaderId: string;
  /** Non-solo members of the scope, the leader included. */
  members: readonly DepartureFix[];
}

export type DepartureDetection =
  | { kind: 'departed'; movingIds: string[] }
  | { kind: 'idle'; reason: 'active_session' | 'meet_soon' | 'short_leg' | 'not_moving' };

type FixReading = 'unusable' | 'staying' | 'moving';

function readFix(fix: DepartureFix, origin: Coordinates, next: Coordinates, legM: number, nowMs: number): FixReading {
  const t = DEPARTURE_DETECTION;
  if (!fix.coordinates || fix.capturedAtMs == null || nowMs - fix.capturedAtMs > t.maxFixAgeMs) return 'unusable';
  if (fix.accuracyM == null || !(fix.accuracyM <= t.maxAccuracyM)) return 'unusable';
  const fromOrigin = distanceMeters(origin, fix.coordinates);
  const toNext = distanceMeters(fix.coordinates, next);
  return fromOrigin >= t.minDistanceFromOriginM && legM - toNext >= t.minApproachM ? 'moving' : 'staying';
}

export function detectDeparture(input: DepartureDetectionInput): DepartureDetection {
  const t = DEPARTURE_DETECTION;
  if (input.hasActiveSession) return { kind: 'idle', reason: 'active_session' };
  const meetAtMs = input.next.meetAt ? Date.parse(input.next.meetAt) : NaN;
  if (Number.isFinite(meetAtMs) && meetAtMs - input.nowMs < t.minMeetLeadMs) return { kind: 'idle', reason: 'meet_soon' };
  const legM = distanceMeters(input.origin, input.next.coordinates);
  if (legM < t.minOriginToNextM) return { kind: 'idle', reason: 'short_leg' };
  const readings = input.members.map(fix => ({
    userId: fix.userId,
    reading: readFix(fix, input.origin, input.next.coordinates, legM, input.nowMs),
  }));
  const movingIds = readings.filter(item => item.reading === 'moving').map(item => item.userId);
  const leader = readings.find(item => item.userId === input.leaderId)?.reading ?? 'unusable';
  const others = movingIds.filter(id => id !== input.leaderId).length;
  const departed = leader === 'unusable'
    ? movingIds.length >= t.minMovingWithoutLeader && movingIds.length * 2 > input.members.length
    : leader === 'moving' && others >= 1;
  return departed ? { kind: 'departed', movingIds } : { kind: 'idle', reason: 'not_moving' };
}
