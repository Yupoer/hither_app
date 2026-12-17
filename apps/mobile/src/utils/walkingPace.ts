import type { Coordinates } from '../types';
import { distanceMeters } from './geo';

/** Baseline average human walking speed (~5 km/h). */
export const DEFAULT_WALKING_SPEED_MPS = 1.4;
/** Lowest sustained speed accepted as normal walking (~2.7 km/h). */
export const MIN_WALKING_SPEED_MPS = 0.75;
/** Highest sustained speed accepted as normal walking (~8.3 km/h). */
export const MAX_WALKING_SPEED_MPS = 2.3;

/** Prior pseudo-duration (2 min) so brief sprints or noise never hijack the pace. */
const PRIOR_SECONDS = 120;
/** Rolling memory cap (1 hour) so the learned pace keeps adapting over months. */
const MAX_EFFECTIVE_SECONDS = 3_600;
const MAX_ACCURACY_M = 35;
const MIN_DT_S = 0.5;
const MAX_DT_S = 15;
const MAX_SAMPLE_DT_S = 10;

export interface WalkPaceProfile {
  /** Learned personal walking speed in m/s. */
  speedMps: number;
  /** Total valid walking seconds accumulated across sessions. */
  walkingSeconds: number;
  /** Epoch ms of the most recent update. */
  updatedAt: number;
}

export interface WalkFix {
  coordinates: Coordinates;
  timestamp: number;
  accuracy?: number | null;
  speed?: number | null;
}

export function clampWalkingSpeed(speedMps: number): number {
  if (!Number.isFinite(speedMps)) return DEFAULT_WALKING_SPEED_MPS;
  return Math.max(MIN_WALKING_SPEED_MPS, Math.min(MAX_WALKING_SPEED_MPS, speedMps));
}

export function createDefaultWalkPaceProfile(now = 0): WalkPaceProfile {
  return { speedMps: DEFAULT_WALKING_SPEED_MPS, walkingSeconds: 0, updatedAt: now };
}

/**
 * Extracts a clean walking speed observation from two consecutive fixes.
 * Returns null for poor GPS accuracy, stationary/waiting moments, or non-walking speeds.
 */
export function extractWalkingObservation(
  prev: WalkFix | null,
  next: WalkFix,
): { speedMps: number; dtSeconds: number } | null {
  if (!next?.coordinates || !Number.isFinite(next.coordinates.latitude) || !Number.isFinite(next.coordinates.longitude)) return null;
  if (!Number.isFinite(next.timestamp)) return null;
  if (next.accuracy != null && (!Number.isFinite(next.accuracy) || next.accuracy > MAX_ACCURACY_M)) return null;
  if (!prev?.coordinates || !Number.isFinite(prev.coordinates.latitude) || !Number.isFinite(prev.coordinates.longitude)) return null;
  if (!Number.isFinite(prev.timestamp)) return null;
  const dtSeconds = (next.timestamp - prev.timestamp) / 1_000;
  if (dtSeconds < MIN_DT_S || dtSeconds > MAX_DT_S) return null;

  const hasDoppler = next.speed != null && Number.isFinite(next.speed) && next.speed >= 0;
  const derived = distanceMeters(prev.coordinates, next.coordinates) / dtSeconds;
  const speedMps = hasDoppler ? next.speed! : derived;
  if (!Number.isFinite(speedMps) || speedMps < MIN_WALKING_SPEED_MPS || speedMps > MAX_WALKING_SPEED_MPS) {
    return null;
  }
  return { speedMps, dtSeconds: Math.min(MAX_SAMPLE_DT_S, dtSeconds) };
}

/**
 * Updates the user's local walking pace using a Bayesian prior + damped EMA.
 * Early walks gently pull away from 1.4 m/s; long-term history stabilizes while
 * keeping a 1-hour rolling floor so pace can still evolve over time.
 */
export function observeWalkingSpeed(
  profile: WalkPaceProfile,
  speedMps: number,
  dtSeconds: number,
  now = profile.updatedAt,
): WalkPaceProfile {
  if (!Number.isFinite(speedMps) || !Number.isFinite(dtSeconds) || dtSeconds <= 0) return profile;
  if (speedMps < MIN_WALKING_SPEED_MPS || speedMps > MAX_WALKING_SPEED_MPS) return profile;
  const dt = Math.min(MAX_SAMPLE_DT_S, dtSeconds);
  const effectiveWeight = Math.min(MAX_EFFECTIVE_SECONDS, PRIOR_SECONDS + Math.max(0, profile.walkingSeconds));
  const alpha = dt / (effectiveWeight + dt);
  const nextSpeed = clampWalkingSpeed(profile.speedMps + alpha * (speedMps - profile.speedMps));
  return {
    speedMps: nextSpeed,
    walkingSeconds: Math.max(0, profile.walkingSeconds) + dt,
    updatedAt: Number.isFinite(now) ? now : profile.updatedAt,
  };
}

/** Scales a generic walking route ETA (assumed ~1.4 m/s) to the user's learned walking pace. */
export function scaleWalkRouteEta(routeEtaSeconds: number, walkingSpeedMps?: number | null): number {
  if (!Number.isFinite(routeEtaSeconds) || routeEtaSeconds < 0) return 0;
  if (walkingSpeedMps == null || !Number.isFinite(walkingSpeedMps) || walkingSpeedMps <= 0) {
    return routeEtaSeconds;
  }
  return routeEtaSeconds * (DEFAULT_WALKING_SPEED_MPS / clampWalkingSpeed(walkingSpeedMps));
}
