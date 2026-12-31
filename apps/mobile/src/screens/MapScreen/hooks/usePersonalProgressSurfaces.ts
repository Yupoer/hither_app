import { useRef } from 'react';
import type { Coordinates } from '../../../types';
import { arrivalCountdownSeconds, smoothArrivalEstimate, type ArrivalEstimate } from '../../../utils/etaSmoothing';
import { distanceMeters } from '../../../utils/geo';
import { ARRIVAL_RADIUS_M } from '../../../utils/journeyProgress';
import { resolveEtaSnapshot, type EtaSnapshot } from '../../../utils/liveActivityEta';
import {
  derivePersonalProgress,
  nextRouteAnchorFromResult,
  type PersonalProgressInput,
  type PersonalProgressModel,
  type RouteAnchorState,
} from '../../../utils/personalProgress';

const POSITION_JUMP_RESET_M = 200;

export interface PersonalProgressSurfaceValues {
  distanceMeters: number | null;
  etaSeconds: number | null;
  progress: number | null;
  etaTargetAtMs?: number;
  etaSampledAtMs?: number;
}

export type PersonalProgressSurfaces = {
  personalProgress: PersonalProgressModel;
  gatheringCard: PersonalProgressSurfaceValues;
  liveActivityPayload: PersonalProgressSurfaceValues;
  routeAnchor: RouteAnchorState | null;
  isNewRouteResult: boolean;
};

export type PersonalProgressSurfaceInput = Omit<
  PersonalProgressInput,
  'routeAnchorGps'
  | 'routeAnchorRemainingM'
  | 'routeResultGeneration'
  | 'routeAnchorGeneration'
> & {
  resetKey?: string | null;
  routeResultGeneration?: number | null;
  sampledAtMs?: number;
  foregroundActive?: boolean;
  fallbackDistanceM?: number | null;
  fallbackEtaSeconds?: number | null;
  fallbackProgress?: number | null;
};

export function usePersonalProgressSurfaces(
  input: PersonalProgressSurfaceInput,
): PersonalProgressSurfaces {
  const foregroundActive = input.foregroundActive ?? true;
  const anchorRef = useRef<RouteAnchorState | null>(null);
  const resetKeyRef = useRef(input.resetKey);
  const travelModeRef = useRef(input.travelMode);
  const foregroundRef = useRef(foregroundActive);
  const prevDeviceCoordsRef = useRef<Coordinates | null | undefined>(input.deviceCoords);
  const prevFreshnessRef = useRef<PersonalProgressModel['freshness'] | null>(null);
  const modeChanged = travelModeRef.current !== input.travelMode;
  travelModeRef.current = input.travelMode;
  const resumedFromBackground = !foregroundRef.current && foregroundActive;
  foregroundRef.current = foregroundActive;
  const etaSnapshotRef = useRef<EtaSnapshot | null>(null);
  const arrivalRef = useRef<ArrivalEstimate | null>(null);
  const resetChanged = resetKeyRef.current !== input.resetKey;
  if (resetChanged) {
    resetKeyRef.current = input.resetKey;
    anchorRef.current = null;
    etaSnapshotRef.current = null;
    arrivalRef.current = null;
    prevFreshnessRef.current = null;
  }

  const prevCoords = prevDeviceCoordsRef.current;
  const positionJumped = Boolean(
    !resetChanged
    && prevCoords
    && input.deviceCoords
    && distanceMeters(prevCoords, input.deviceCoords) >= POSITION_JUMP_RESET_M,
  );
  prevDeviceCoordsRef.current = input.deviceCoords;

  const resetEta = resumedFromBackground || positionJumped;
  if (modeChanged || resetEta) etaSnapshotRef.current = null;
  if (resumedFromBackground) arrivalRef.current = null;

  const routeGeneration = input.routeResultGeneration ?? 0;
  let isNewRouteResult = false;
  if (
    input.deviceCoords != null
    && input.routeDistanceM != null
    && Number.isFinite(input.routeDistanceM)
    && input.routeDistanceM >= 0
  ) {
    const next = nextRouteAnchorFromResult(anchorRef.current, {
      deviceCoords: input.deviceCoords,
      routeDistanceM: input.routeDistanceM,
      selfRouteGeneration: routeGeneration,
    });
    if (next.isNew) {
      anchorRef.current = next.anchor;
      isNewRouteResult = true;
    }
  }

  const anchor = anchorRef.current;
  const personalProgress = derivePersonalProgress({
    ...input,
    previousProgressMax: resetChanged ? null : input.previousProgressMax,
    lastValidDistanceM: resetChanged ? null : input.lastValidDistanceM,
    lastValidEtaSeconds: resetChanged || modeChanged || resetEta ? null : input.lastValidEtaSeconds,
    lastValidProgress: resetChanged ? null : input.lastValidProgress,
    routeAnchorGps: anchor?.gps,
    routeAnchorRemainingM: anchor?.remainingM,
    routeResultGeneration: routeGeneration,
    routeAnchorGeneration: anchor?.generation,
  });
  const recoveredFromStale = prevFreshnessRef.current === 'stale' && personalProgress.freshness === 'live';
  prevFreshnessRef.current = personalProgress.freshness;
  const resetEtaNow = resetEta || recoveredFromStale;
  if (recoveredFromStale) etaSnapshotRef.current = null;
  const sharedDistanceM = personalProgress.distanceMeters ?? input.fallbackDistanceM ?? null;
  const rawEtaSeconds = personalProgress.etaSeconds ?? input.fallbackEtaSeconds ?? null;
  const nowMs = Date.now();
  arrivalRef.current = input.resetKey == null ? null
    : smoothArrivalEstimate(arrivalRef.current, {
        etaSeconds: rawEtaSeconds,
        nowMs,
        modeChanged,
        reset: resetEtaNow,
        remainingDistanceM: sharedDistanceM,
        arrivalRadiusM: input.arrivalRadiusM ?? ARRIVAL_RADIUS_M,
      });
  const sharedValues: PersonalProgressSurfaceValues = {
    distanceMeters: sharedDistanceM,
    etaSeconds: rawEtaSeconds == null || personalProgress.arrived || arrivalRef.current == null
      ? rawEtaSeconds : arrivalCountdownSeconds(arrivalRef.current, nowMs),
    progress: personalProgress.progress ?? input.fallbackProgress ?? null,
  };
  etaSnapshotRef.current = resolveEtaSnapshot(etaSnapshotRef.current, {
    key: JSON.stringify([input.resetKey, input.travelMode, routeGeneration, sharedValues.distanceMeters, sharedValues.etaSeconds, input.arrivalRadiusM]),
    etaSeconds: sharedValues.etaSeconds,
    sampledAtMs: isNewRouteResult || modeChanged || resetEtaNow ? undefined : input.sampledAtMs,
    nowMs,
    fresh: modeChanged || resetEtaNow || personalProgress.arrived || personalProgress.freshness === 'live',
  });
  sharedValues.etaTargetAtMs = etaSnapshotRef.current?.etaTargetAtMs;
  sharedValues.etaSampledAtMs = etaSnapshotRef.current?.sampledAtMs;

  return {
    personalProgress,
    gatheringCard: sharedValues,
    liveActivityPayload: sharedValues,
    routeAnchor: anchor,
    isNewRouteResult,
  };
}
