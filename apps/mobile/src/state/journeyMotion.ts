import type { LocationSample } from '../native/location';
import { TravelModeClassifier, type MotionMode } from '../utils/travelModeClassifier';
import { primeWalkingPace, recordWalkingSample } from './walkingPace';

/**
 * Device-local travel mode detected from this phone's own fixes. Travel mode is
 * user-scoped, so nothing here is shared with the team.
 */
const classifier = new TravelModeClassifier();
const listeners = new Set<() => void>();
let ownerId: string | null = null;
let activity: MotionMode | null = null;
let detected: MotionMode | null = null;

function publish(next: MotionMode | null): void {
  if (next === detected) return;
  detected = next;
  for (const listener of listeners) listener();
}

export function recordMotionSample(userId: string, sample: LocationSample): void {
  if (userId !== ownerId) {
    classifier.reset();
    ownerId = userId;
    void primeWalkingPace(userId);
  }
  const next = classifier.push({ ...sample, activity });
  publish(next);
  recordWalkingSample(userId, sample, next);
}

/** Medium/high-confidence Core Motion reading, or null when it has none. */
export function recordMotionActivity(mode: MotionMode | null): void {
  activity = mode;
  if (mode && ownerId) publish(classifier.noteActivity(Date.now(), mode));
}

export function detectedTravelMode(userId: string | null | undefined): MotionMode | null {
  return userId && userId === ownerId ? detected : null;
}

export function subscribeDetectedTravelMode(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

