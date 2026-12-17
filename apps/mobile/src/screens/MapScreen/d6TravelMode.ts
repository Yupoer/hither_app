import type { LocationSample } from '../../native/location';
import { walkingEtaSeconds, type TravelMode } from '../../utils/geo';
import type { MotionMode } from '../../utils/travelModeClassifier';

export function needsTransitETA({ distanceM, walkETA, remainingSeconds }: {
  distanceM: number;
  walkETA?: number | null;
  remainingSeconds?: number;
}): boolean {
  const missesMeeting = remainingSeconds != null && (walkETA ?? walkingEtaSeconds(distanceM)) > remainingSeconds;
  return missesMeeting || (distanceM > 1_000 && distanceM <= 15_000);
}

export function resolveAutomaticTravelMode({ override, detected, distanceM, walkETA, remainingSeconds, transitAvailable }: {
  override: TravelMode | null;
  /** This traveller's own movement, from GPS speed and Core Motion. */
  detected: MotionMode | null;
  distanceM: number | null;
  walkETA?: number | null;
  remainingSeconds?: number;
  transitAvailable: boolean;
}): TravelMode {
  if (override) return override;
  if (detected) return detected;
  if (distanceM == null) return 'walk';
  if (needsTransitETA({ distanceM, walkETA, remainingSeconds })) return transitAvailable ? 'transit' : 'drive';
  return distanceM <= 1_000 ? 'walk' : 'drive';
}

export interface TravelOverride {
  lane: string;
  sessionId: string | null;
  mode: TravelMode;
}

export function reconcileTravelOverride(
  override: TravelOverride | null,
  { lane, activeJourneyId }: { lane: string | null; activeJourneyId: string | null | undefined },
): TravelOverride | null {
  if (!override || override.lane !== lane) return null;
  if (activeJourneyId === undefined || override.sessionId === activeJourneyId) return override;
  return !override.sessionId && activeJourneyId ? { ...override, sessionId: activeJourneyId } : null;
}

export function d6TravelOrigin(sample: Pick<LocationSample, 'coordinates' | 'timestamp'> | null, now: number) {
  if (!sample || !Number.isFinite(sample.timestamp)) return undefined;
  const age = now - sample.timestamp;
  return age >= -2000 && age < 60_000 ? sample.coordinates : undefined;
}
