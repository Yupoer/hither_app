import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Coordinates } from '../types';
import { distanceMeters } from '../utils/geo';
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
const INDEX_KEY_PREFIX = 'hither.footprint.index.v1:';
const MAX_ACCURACY_M = 50;
const MIN_STEP_M = 25;
const SLOW_STEP_M = 8;
const SLOW_STEP_MS = 90_000;
const MAX_POINTS = 1_500;
const MAX_STORED_TRAILS = 80;

/** A dot every 25 m, or every 90 s when crawling; nothing while standing still or on a poor fix. */
export function nextFootprint(points: readonly FootprintPoint[], fix: FootprintFix): FootprintPoint | null {
  const { coordinates, timestamp, accuracy } = fix;
  if (!Number.isFinite(timestamp) || (accuracy != null && accuracy > MAX_ACCURACY_M)
    || Math.abs(coordinates.latitude) > 90 || Math.abs(coordinates.longitude) > 180) return null;
  const point = { latitude: coordinates.latitude, longitude: coordinates.longitude, t: timestamp };
  const last = points[points.length - 1];
  if (!last) return point;
  if (timestamp <= last.t) return null;
  const moved = distanceMeters(last, coordinates);
  return moved >= MIN_STEP_M || (moved >= SLOW_STEP_M && timestamp - last.t >= SLOW_STEP_MS) ? point : null;
}

/** Halves a full trail by dropping every other dot, keeping both ends. */
export function thinFootprints(points: readonly FootprintPoint[]): FootprintPoint[] {
  if (points.length < MAX_POINTS) return [...points];
  return points.filter((_, index) => index % 2 === 0 || index === points.length - 1);
}

function storageKey({ userId, groupId, destinationId }: FootprintOwner): string {
  return `${KEY_PREFIX}${userId}:${groupId}:${destinationId}`;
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
const pending = new Map<string, Promise<unknown>>();
const listeners = new Set<() => void>();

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

/** Serializes work per trail so foreground and background fixes never interleave writes. */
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
  for (const old of evicted) cache.delete(old);
  await AsyncStorage.multiRemove(evicted).catch(ignore);
  await AsyncStorage.setItem(indexKey, JSON.stringify(keys)).catch(ignore);
}

/** Adds a fix to the trail when it lands far enough from the last dot. */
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
  return serial(key, () => load(key));
}

/** Dots already in memory for a live trail; empty until the first fix of this launch. */
export function liveFootprints(owner: FootprintOwner | null): readonly FootprintPoint[] {
  return owner ? cache.get(storageKey(owner)) ?? EMPTY : EMPTY;
}

export function subscribeFootprints(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Erases every stored trail on this device, e.g. when the account signs out. */
export async function purgeFootprints(): Promise<void> {
  cache.clear();
  const keys = await AsyncStorage.getAllKeys().catch((): readonly string[] => []);
  await AsyncStorage.multiRemove(keys.filter(key => key.startsWith(KEY_PREFIX) || key.startsWith(INDEX_KEY_PREFIX)))
    .catch(ignore);
  for (const listener of listeners) listener();
}

const EMPTY: readonly FootprintPoint[] = [];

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
