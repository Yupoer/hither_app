import AsyncStorage from '@react-native-async-storage/async-storage';
import type { LocationSample } from '../native/location';
import type { MotionMode } from '../utils/travelModeClassifier';
import { parseStoredJson } from '../utils/storedJson';
import {
  clampWalkingSpeed, createDefaultWalkPaceProfile, DEFAULT_WALKING_SPEED_MPS,
  extractWalkingObservation, observeWalkingSpeed, type WalkFix, type WalkPaceProfile,
} from '../utils/walkingPace';

/**
 * Device-local adaptive walking pace per user. Learns exclusively from fixes
 * classified as walking and never uploads or shares personal pace data.
 */
const KEY_PREFIX = 'hither.walkPace.v1:';
const INDEX_KEY = 'hither.walkPace.index.v1';
const FLUSH_INTERVAL_S = 15;
const FLUSH_SPEED_DELTA_MPS = 0.02;
/** Require at least 30 s of real walking before overriding the 1.4 m/s default. */
const MIN_LEARNED_SECONDS = 30;

const profiles = new Map<string, WalkPaceProfile>();
const lastFixes = new Map<string, WalkFix>();
const lastFlushed = new Map<string, { walkingSeconds: number; speedMps: number }>();
const loading = new Map<string, Promise<WalkPaceProfile>>();
const listeners = new Set<() => void>();

const ignore = () => undefined;

function storageKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`;
}

function isStoredProfile(value: unknown): value is WalkPaceProfile {
  const item = value as WalkPaceProfile;
  return typeof item === 'object' && item !== null
    && Number.isFinite(item.speedMps)
    && Number.isFinite(item.walkingSeconds) && item.walkingSeconds >= 0
    && Number.isFinite(item.updatedAt);
}

function notify(): void {
  for (const listener of listeners) listener();
}

async function readStored(key: string): Promise<unknown> {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw == null ? undefined : parseStoredJson(raw);
  } catch {
    return undefined;
  }
}

async function persistProfile(userId: string, profile: WalkPaceProfile): Promise<void> {
  try {
    await AsyncStorage.setItem(storageKey(userId), JSON.stringify(profile));
    const storedIndex = await readStored(INDEX_KEY);
    const ids = Array.isArray(storedIndex)
      ? storedIndex.filter((id): id is string => typeof id === 'string' && id !== userId)
      : [];
    ids.push(userId);
    await AsyncStorage.setItem(INDEX_KEY, JSON.stringify(ids));
  } catch {
    // Best-effort local persistence; never blocks tracking.
  }
}

/** Loads the persisted walking pace profile for `userId` into memory. */
export function primeWalkingPace(userId: string): Promise<WalkPaceProfile> {
  const cached = profiles.get(userId);
  if (cached) return Promise.resolve(cached);
  const inflight = loading.get(userId);
  if (inflight) return inflight;
  const request = (async () => {
    const parsed = await readStored(storageKey(userId));
    const current = profiles.get(userId);
    if (current) return current;
    const loaded: WalkPaceProfile = isStoredProfile(parsed)
      ? {
          speedMps: clampWalkingSpeed(parsed.speedMps),
          walkingSeconds: parsed.walkingSeconds,
          updatedAt: parsed.updatedAt,
        }
      : createDefaultWalkPaceProfile();
    profiles.set(userId, loaded);
    lastFlushed.set(userId, { walkingSeconds: loaded.walkingSeconds, speedMps: loaded.speedMps });
    if (loaded.walkingSeconds > 0) notify();
    return loaded;
  })().finally(() => { loading.delete(userId); });
  loading.set(userId, request);
  return request;
}

/**
 * Feeds one accepted location fix. Only updates the user's walking pace when
 * the current travel mode is `'walk'` and the fix is an accurate walking step.
 */
export function recordWalkingSample(userId: string, sample: LocationSample, mode: MotionMode | null): void {
  const fix: WalkFix = {
    coordinates: sample.coordinates,
    timestamp: sample.timestamp,
    accuracy: sample.accuracy,
    speed: sample.speed,
  };
  const prev = lastFixes.get(userId) ?? null;
  lastFixes.set(userId, fix);
  if (mode !== 'walk') return;

  const observation = extractWalkingObservation(prev, fix);
  if (!observation) return;

  const current = profiles.get(userId) ?? createDefaultWalkPaceProfile(sample.timestamp);
  const next = observeWalkingSpeed(current, observation.speedMps, observation.dtSeconds, sample.timestamp);
  if (next === current) return;

  profiles.set(userId, next);
  if (Math.abs(next.speedMps - current.speedMps) >= 0.005 || current.walkingSeconds === 0) {
    notify();
  }

  const flushed = lastFlushed.get(userId);
  const shouldFlush = !flushed
    || next.walkingSeconds - flushed.walkingSeconds >= FLUSH_INTERVAL_S
    || Math.abs(next.speedMps - flushed.speedMps) >= FLUSH_SPEED_DELTA_MPS;
  if (shouldFlush) {
    lastFlushed.set(userId, { walkingSeconds: next.walkingSeconds, speedMps: next.speedMps });
    void persistProfile(userId, next).catch(ignore);
  }
}

export function getLearnedWalkingSpeedMps(userId: string | null | undefined): number {
  if (!userId) return DEFAULT_WALKING_SPEED_MPS;
  const profile = profiles.get(userId);
  if (!profile || profile.walkingSeconds < MIN_LEARNED_SECONDS) return DEFAULT_WALKING_SPEED_MPS;
  return profile.speedMps;
}

export function getWalkingPaceProfile(userId: string | null | undefined): WalkPaceProfile | null {
  if (!userId) return null;
  return profiles.get(userId) ?? null;
}

export function subscribeWalkingPace(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Clears all learned walking pace data from memory and device storage (sign-out / account delete). */
export async function purgeWalkingPace(): Promise<void> {
  const keys = new Set<string>([INDEX_KEY]);
  for (const userId of profiles.keys()) keys.add(storageKey(userId));
  profiles.clear();
  lastFixes.clear();
  lastFlushed.clear();
  loading.clear();
  notify();
  try {
    const storedIndex = await readStored(INDEX_KEY);
    if (Array.isArray(storedIndex)) {
      for (const id of storedIndex) {
        if (typeof id === 'string') keys.add(storageKey(id));
      }
    }
    await AsyncStorage.multiRemove(Array.from(keys));
  } catch {
    // Best-effort cleanup.
  }
}
