import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Coordinates } from '../types';
import { detectFootprintStays, filterFootprintTrail } from '../utils/footprintFilter';
import { distanceMeters } from '../utils/geo';
import { simplifyRoutePointsForDisplay } from '../utils/routeLod';
import { parseStoredJson } from '../utils/storedJson';

/**
 * This traveller's own trail to one stop, kept only on this device. It reuses
 * fixes the journey already collects; nothing here is uploaded or shared.
 */
export interface FootprintPoint {
  latitude: number;
  longitude: number;
  /** Epoch ms the fix was taken. */
  t: number;
}

export interface FootprintOwner {
  userId: string;
  groupId: string;
  destinationId: string;
}

interface FootprintFix {
  coordinates: Coordinates;
  timestamp: number;
  accuracy?: number | null;
}

const KEY_PREFIX = 'hither.footprint.v1:';
const ROUTE_KEY_PREFIX = 'hither.footprint.route.v1:';
const INDEX_KEY_PREFIX = 'hither.footprint.index.v1:';
const MAX_ACCURACY_M = 50;
const MIN_STEP_M = 25;
const CORNER_STEP_M = 15;
const CORNER_TURN_DEG = 55;
const CORNER_MAX_ACCURACY_M = 20;
const SLOW_STEP_M = 8;
const SLOW_STEP_MS = 90_000;
const MAX_FOOTPRINT_SPEED_MPS = 105;
const MAX_POINTS = 1_500;
const MAX_STORED_TRAILS = 80;
const MAX_ROUTE_POINTS = 400;
const MAX_ROUTE_LEGS = 4;
const ROUTE_SIMPLIFY_M = 5;
const ROUTE_SPLICE_MAX_M = 80;
const ROUTE_POINT_DEDUP_M = 1;
const METERS_PER_DEGREE_LATITUDE = 110_540;
const METERS_PER_DEGREE_LONGITUDE = 111_320;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function segmentTurnDegrees(a: Coordinates, b: Coordinates, c: Coordinates): number {
  const cosIn = Math.cos(((a.latitude + b.latitude) * 0.5) * DEG_TO_RAD);
  const inX = (b.longitude - a.longitude) * METERS_PER_DEGREE_LONGITUDE * Math.max(0.15, cosIn);
  const inY = (b.latitude - a.latitude) * METERS_PER_DEGREE_LATITUDE;
  const cosOut = Math.cos(((b.latitude + c.latitude) * 0.5) * DEG_TO_RAD);
  const outX = (c.longitude - b.longitude) * METERS_PER_DEGREE_LONGITUDE * Math.max(0.15, cosOut);
  const outY = (c.latitude - b.latitude) * METERS_PER_DEGREE_LATITUDE;
  const inLen = Math.hypot(inX, inY);
  const outLen = Math.hypot(outX, outY);
  if (inLen === 0 || outLen === 0) return 0;
  const cosine = Math.max(-1, Math.min(1, (inX * outX + inY * outY) / (inLen * outLen)));
  return Math.acos(cosine) * RAD_TO_DEG;
}

export function nextFootprint(points: readonly FootprintPoint[], fix: FootprintFix): FootprintPoint | null {
  const { coordinates, timestamp, accuracy } = fix;
  if (!Number.isFinite(timestamp) || (accuracy != null && accuracy > MAX_ACCURACY_M)
    || Math.abs(coordinates.latitude) > 90 || Math.abs(coordinates.longitude) > 180) return null;
  const point = { latitude: coordinates.latitude, longitude: coordinates.longitude, t: timestamp };
  const last = points[points.length - 1];
  if (!last) return point;
  const dtMs = timestamp - last.t;
  if (dtMs <= 0) return null;
  const moved = distanceMeters(last, coordinates);
  if (moved / (dtMs / 1_000) > MAX_FOOTPRINT_SPEED_MPS) return null;
  if (moved >= MIN_STEP_M || (moved >= SLOW_STEP_M && dtMs >= SLOW_STEP_MS)) return point;
  const prev = points.length >= 2 ? points[points.length - 2] : null;
  if (
    prev
    && moved >= CORNER_STEP_M
    && (accuracy == null || accuracy <= CORNER_MAX_ACCURACY_M)
    && segmentTurnDegrees(prev, last, coordinates) >= CORNER_TURN_DEG
  ) {
    return point;
  }
  return null;
}

export function thinFootprints(points: readonly FootprintPoint[]): FootprintPoint[] {
  if (points.length < MAX_POINTS) return [...points];
  const targetCount = Math.floor((points.length - 1) / 2) + 1;
  const stayMask = detectFootprintStays(points);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const scores: { index: number; priority: number }[] = [];
  for (let index = 1; index < points.length - 1; index += 1) {
    const turn = segmentTurnDegrees(points[index - 1]!, points[index]!, points[index + 1]!);
    const stayBonus = stayMask[index] === 1 ? 360 : 0;
    const cornerBonus = turn >= CORNER_TURN_DEG ? 180 + turn : turn;
    const parityBonus = index % 2 === 0 ? 1 : 0;
    scores.push({ index, priority: stayBonus + cornerBonus + parityBonus });
  }
  scores.sort((a, b) => b.priority - a.priority || a.index - b.index);
  const interiorBudget = Math.max(0, targetCount - 2);
  for (let i = 0; i < Math.min(interiorBudget, scores.length); i += 1) {
    keep[scores[i]!.index] = 1;
  }
  const thinned: FootprintPoint[] = [];
  for (let index = 0; index < points.length; index += 1) {
    if (keep[index] === 1) thinned.push(points[index]!);
  }
  return thinned;
}

function storageKey({ userId, groupId, destinationId }: FootprintOwner): string {
  return `${KEY_PREFIX}${userId}:${groupId}:${destinationId}`;
}

function routeStorageKey(trailKey: string): string {
  return `${ROUTE_KEY_PREFIX}${trailKey.slice(KEY_PREFIX.length)}`;
}

function isCoordinate(value: unknown): value is Coordinates {
  const coord = value as Coordinates;
  return typeof coord === 'object' && coord !== null
    && Number.isFinite(coord.latitude) && Number.isFinite(coord.longitude);
}

function isPoint(value: unknown): value is FootprintPoint {
  const point = value as FootprintPoint;
  return typeof point === 'object' && point !== null && Number.isFinite(point.latitude)
    && Number.isFinite(point.longitude) && Number.isFinite(point.t);
}

const ignore = () => undefined;

/** Storage is best effort: a failed read is an empty trail and never blocks the journey. */
async function readStored(key: string): Promise<unknown> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw == null ? undefined : parseStoredJson(raw);
  } catch {
    return undefined;
  }
}

const cache = new Map<string, FootprintPoint[]>();
const routeCache = new Map<string, Coordinates[][]>();
const pending = new Map<string, Promise<unknown>>();
const listeners = new Set<() => void>();

function boundRoutePoints(routePoints: readonly Coordinates[]): Coordinates[] {
  const simplified = simplifyRoutePointsForDisplay(routePoints, ROUTE_SIMPLIFY_M);
  return simplified.length <= MAX_ROUTE_POINTS
    ? simplified
    : simplified.filter((_, index) => index === 0 || index === simplified.length - 1
        || index % Math.ceil(simplified.length / MAX_ROUTE_POINTS) === 0);
}

function projectCoordOntoLeg(
  coord: Coordinates,
  leg: readonly Coordinates[],
): { distanceM: number; segmentIndex: number; point: Coordinates } | null {
  if (leg.length < 2) return null;
  let bestDist = Number.POSITIVE_INFINITY;
  let bestIndex = 0;
  let bestPoint: Coordinates = leg[0]!;
  for (let index = 0; index < leg.length - 1; index += 1) {
    const start = leg[index]!;
    const end = leg[index + 1]!;
    const cosLat = Math.cos(((start.latitude + end.latitude) * 0.5) * DEG_TO_RAD);
    const scale = METERS_PER_DEGREE_LONGITUDE * Math.max(0.15, cosLat);
    const sx = (end.longitude - start.longitude) * scale;
    const sy = (end.latitude - start.latitude) * METERS_PER_DEGREE_LATITUDE;
    const px = (coord.longitude - start.longitude) * scale;
    const py = (coord.latitude - start.latitude) * METERS_PER_DEGREE_LATITUDE;
    const lenSq = sx * sx + sy * sy;
    const ratio = lenSq === 0 ? 0 : Math.max(0, Math.min(1, (px * sx + py * sy) / lenSq));
    const dist = Math.hypot(px - ratio * sx, py - ratio * sy);
    if (dist < bestDist) {
      bestDist = dist;
      bestIndex = index;
      bestPoint = ratio === 0
        ? start
        : ratio === 1
          ? end
          : {
              latitude: start.latitude + (end.latitude - start.latitude) * ratio,
              longitude: start.longitude + (end.longitude - start.longitude) * ratio,
            };
    }
  }
  return { distanceM: bestDist, segmentIndex: bestIndex, point: bestPoint };
}

export function mergeFootprintRouteLegs(
  existingLegs: readonly (readonly Coordinates[])[],
  incoming: readonly Coordinates[],
): Coordinates[][] {
  const bounded = boundRoutePoints(incoming);
  if (bounded.length < 2) return existingLegs.map(leg => leg.slice());
  if (existingLegs.length === 0) return [bounded];

  let bestLegIndex = -1;
  let bestProj: { distanceM: number; segmentIndex: number; point: Coordinates } | null = null;
  for (let i = existingLegs.length - 1; i >= 0; i -= 1) {
    const proj = projectCoordOntoLeg(bounded[0]!, existingLegs[i]!);
    if (proj && proj.distanceM <= ROUTE_SPLICE_MAX_M && (!bestProj || proj.distanceM < bestProj.distanceM)) {
      bestProj = proj;
      bestLegIndex = i;
    }
  }

  const nextLegs = existingLegs.map(leg => leg.slice());
  if (bestLegIndex >= 0 && bestProj) {
    const existing = existingLegs[bestLegIndex]!;
    const merged: Coordinates[] = [];
    const pushUnique = (coord: Coordinates) => {
      const last = merged[merged.length - 1];
      if (!last || distanceMeters(last, coord) >= ROUTE_POINT_DEDUP_M) {
        merged.push(coord);
      }
    };
    for (let i = 0; i <= bestProj.segmentIndex; i += 1) pushUnique(existing[i]!);
    pushUnique(bestProj.point);
    for (const coord of bounded) pushUnique(coord);
    nextLegs[bestLegIndex] = boundRoutePoints(merged);
    return nextLegs;
  }

  nextLegs.push(bounded);
  return nextLegs.slice(-MAX_ROUTE_LEGS);
}

function sameRouteLegs(a: readonly (readonly Coordinates[])[], b: readonly (readonly Coordinates[])[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const legA = a[i]!;
    const legB = b[i]!;
    if (legA.length !== legB.length) return false;
    if (
      legA[0]?.latitude !== legB[0]?.latitude
      || legA[0]?.longitude !== legB[0]?.longitude
      || legA[legA.length - 1]?.latitude !== legB[legB.length - 1]?.latitude
      || legA[legA.length - 1]?.longitude !== legB[legB.length - 1]?.longitude
    ) {
      return false;
    }
  }
  return true;
}

function parseStoredRouteLegs(parsed: unknown): Coordinates[][] {
  if (!Array.isArray(parsed) || parsed.length === 0) return [];
  if (isCoordinate(parsed[0])) {
    const single = parsed.filter(isCoordinate);
    return single.length >= 2 ? [single] : [];
  }
  const legs: Coordinates[][] = [];
  for (const item of parsed) {
    if (!Array.isArray(item)) continue;
    const leg = item.filter(isCoordinate);
    if (leg.length >= 2) legs.push(leg);
  }
  return legs.slice(-MAX_ROUTE_LEGS);
}

async function load(key: string): Promise<FootprintPoint[]> {
  const cached = cache.get(key);
  if (cached) return cached;
  const parsed = await readStored(key);
  const points = Array.isArray(parsed) ? parsed.filter(isPoint) : [];
  if (cache.has(key)) return cache.get(key)!;
  cache.set(key, points);
  if (points.length) for (const listener of listeners) listener();
  return points;
}

async function loadRoutes(key: string): Promise<Coordinates[][]> {
  const cached = routeCache.get(key);
  if (cached) return cached;
  const parsed = await readStored(routeStorageKey(key));
  const legs = parseStoredRouteLegs(parsed);
  if (routeCache.has(key)) return routeCache.get(key)!;
  routeCache.set(key, legs);
  return legs;
}

function serial<T>(key: string, work: () => Promise<T>): Promise<T> {
  const next = (pending.get(key) ?? Promise.resolve()).then(work, work);
  pending.set(key, next.catch(ignore));
  return next;
}

async function rememberTrail(owner: FootprintOwner, key: string): Promise<void> {
  const indexKey = `${INDEX_KEY_PREFIX}${owner.userId}`;
  const parsed = await readStored(indexKey);
  const keys = (Array.isArray(parsed) ? parsed : []).filter((item): item is string => typeof item === 'string' && item !== key);
  keys.push(key);
  const evicted = keys.splice(0, Math.max(0, keys.length - MAX_STORED_TRAILS));
  const removeKeys: string[] = [];
  for (const old of evicted) {
    cache.delete(old);
    routeCache.delete(old);
    removeKeys.push(old, routeStorageKey(old));
  }
  await AsyncStorage.multiRemove(removeKeys).catch(ignore);
  await AsyncStorage.setItem(indexKey, JSON.stringify(keys)).catch(ignore);
}

export function recordFootprintRoute(owner: FootprintOwner, routePoints: readonly Coordinates[]): Promise<void> {
  if (routePoints.length < 2) return Promise.resolve();
  const key = storageKey(owner);
  return serial(key, async () => {
    const existing = await loadRoutes(key);
    const merged = mergeFootprintRouteLegs(existing, routePoints);
    if (sameRouteLegs(existing, merged)) return;
    routeCache.set(key, merged);
    for (const listener of listeners) listener();
    await AsyncStorage.setItem(routeStorageKey(key), JSON.stringify(merged)).catch(ignore);
  });
}

export function recordFootprint(owner: FootprintOwner, fix: FootprintFix): Promise<void> {
  const key = storageKey(owner);
  return serial(key, async () => {
    const points = await load(key);
    const point = nextFootprint(points, fix);
    if (!point) return;
    const next = thinFootprints([...points, point]);
    cache.set(key, next);
    for (const listener of listeners) listener();
    if (points.length === 0) await rememberTrail(owner, key);
    await AsyncStorage.setItem(key, JSON.stringify(next)).catch(ignore);
  });
}

export function readFootprints(owner: FootprintOwner): Promise<FootprintPoint[]> {
  const key = storageKey(owner);
  return serial(key, async () => {
    const [points, referenceRoutes] = await Promise.all([load(key), loadRoutes(key)]);
    return filterFootprintTrail(points, { referenceRoutes });
  });
}

export function liveFootprints(owner: FootprintOwner | null): readonly FootprintPoint[] {
  return owner ? cache.get(storageKey(owner)) ?? EMPTY : EMPTY;
}

export function liveFootprintRoutes(owner: FootprintOwner | null): readonly (readonly Coordinates[])[] {
  return owner ? routeCache.get(storageKey(owner)) ?? EMPTY_ROUTE_LEGS : EMPTY_ROUTE_LEGS;
}

export function liveFootprintRoute(owner: FootprintOwner | null): readonly Coordinates[] {
  const legs = liveFootprintRoutes(owner);
  return legs.length > 0 ? legs[legs.length - 1]! : EMPTY_COORDS;
}

export function subscribeFootprints(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function purgeFootprints(): Promise<void> {
  cache.clear();
  routeCache.clear();
  const keys = await AsyncStorage.getAllKeys().catch((): readonly string[] => []);
  await AsyncStorage.multiRemove(
    keys.filter(key => key.startsWith(KEY_PREFIX) || key.startsWith(ROUTE_KEY_PREFIX) || key.startsWith(INDEX_KEY_PREFIX)),
  ).catch(ignore);
  for (const listener of listeners) listener();
}

const EMPTY: readonly FootprintPoint[] = [];
const EMPTY_COORDS: readonly Coordinates[] = [];
const EMPTY_ROUTE_LEGS: readonly (readonly Coordinates[])[] = [];

export interface FootprintSummary {
  startedAt: number;
  endedAt: number;
  durationMs: number;
  distanceM: number;
}

/**
 * Start is the first dot; end is the first dot inside the arrival radius, or the
 * team's closing time, or the last dot.
 */
export function summarizeFootprints(points: readonly FootprintPoint[], target: Coordinates, arrivalRadiusM: number,
  closedAt?: string | null): FootprintSummary | null {
  if (points.length === 0) return null;
  const startedAt = points[0].t;
  const arrivalIndex = points.findIndex(point => distanceMeters(point, target) <= arrivalRadiusM);
  const closed = closedAt ? Date.parse(closedAt) : NaN;
  const endedAt = arrivalIndex >= 0 ? points[arrivalIndex].t
    : Number.isFinite(closed) && closed >= startedAt ? closed : points[points.length - 1].t;
  const last = arrivalIndex >= 0 ? arrivalIndex : points.length - 1;
  let distanceM = 0;
  for (let index = 1; index <= last; index += 1) distanceM += distanceMeters(points[index - 1], points[index]);
  return { startedAt, endedAt, durationMs: Math.max(0, endedAt - startedAt), distanceM };
}
