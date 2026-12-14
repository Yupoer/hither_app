import { reportLocationSourceHealth } from './locationSourceHealth';
import { captureBackgroundRefreshFix } from './backgroundLocation';
/** Device positioning boundary; consent is checked before and after asynchronous work. */
import * as Location from 'expo-location';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { AppState } from 'react-native';
import { captureLocationAccess, isLocationAccessCurrent, subscribeLocationAccessChanges, type LocationAccess } from '../state/locationPrivacy';
import type { Coordinates } from '../types';
import { isForegroundLocationState, locationPolicy, type LocationPowerMode } from '../utils/locationPolicy';
import {
  getDebugLocationSample,
  isDebugRouteActive,
  subscribeDebugLocation,
} from './debugLocation';

type MotionTravelMode = 'walk' | 'drive' | 'bicycle';

const motionBridge = requireOptionalNativeModule<{
  supportsMotionActivityReporting?: () => boolean;
  addListener(name: 'onMotionActivity', listener: (event: { mode?: unknown }) => void): { remove(): void };
}>('HitherLocation');

export function observeMotionTravelMode(onChange: (mode: MotionTravelMode | null) => void): () => void {
  if (!motionBridge?.supportsMotionActivityReporting?.()) return () => undefined;
  const subscription = motionBridge.addListener('onMotionActivity', ({ mode }) => {
    onChange(mode === 'walk' || mode === 'drive' || mode === 'bicycle' ? mode : null);
  });
  return () => subscription.remove();
}

/** A single positioning sample. */
export interface LocationSample {
  coordinates: Coordinates;
  /** Horizontal accuracy in metres, when the platform reports it. */
  accuracy?: number | null;
  /** Epoch milliseconds the fix was taken. */
  timestamp: number;
  /** Doppler ground speed in m/s; negative or null when the platform has none. */
  speed?: number | null;
}

export type NavigationStartLocation =
  | { kind: 'available'; fix: LocationSample | null }
  | { kind: 'permissionDenied' | 'servicesDisabled' };

export async function getNavigationStartLocation(
  getLatestFix: () => LocationSample | null,
): Promise<NavigationStartLocation> {
  const [servicesEnabled, permission] = await Promise.all([
    Location.hasServicesEnabledAsync(),
    Location.getForegroundPermissionsAsync(),
  ]);
  if (!servicesEnabled) return { kind: 'servicesDisabled' };
  if (permission.status !== 'granted') return { kind: 'permissionDenied' };
  return { kind: 'available', fix: getLatestFix() };
}

export interface LocationPermissionState {
  foregroundStatus: Location.PermissionStatus;
  foregroundCanAskAgain: boolean;
  backgroundStatus: Location.PermissionStatus | null;
  backgroundCanAskAgain: boolean;
}

/**
 * UI-facing permission class for Android UX copy.
 * Domain logic must not depend on platform-specific branches of this type.
 */
export type LocationPermissionUx =
  | 'granted'
  | 'foreground_denied'
  | 'background_denied'
  | 'approximate_only';

/**
 * Classify permission for user messaging. Approximate-only is inferred when
 * foreground is granted but the latest sample accuracy is very coarse
 * (≥ 500 m); callers pass the latest accuracy when available.
 */
export function classifyLocationPermissionUx(
  state: LocationPermissionState,
  latestAccuracyM?: number | null,
): LocationPermissionUx {
  if (state.foregroundStatus !== 'granted') return 'foreground_denied';
  if (state.backgroundStatus != null && state.backgroundStatus !== 'granted') {
    return 'background_denied';
  }
  if (
    latestAccuracyM != null &&
    Number.isFinite(latestAccuracyM) &&
    latestAccuracyM >= 500
  ) {
    return 'approximate_only';
  }
  return 'granted';
}

function toSample(p: Location.LocationObject): LocationSample {
  return {
    coordinates: {
      latitude: p.coords.latitude,
      longitude: p.coords.longitude,
    },
    accuracy: p.coords.accuracy,
    timestamp: p.timestamp,
    speed: p.coords.speed,
  };
}

/**
 * Ask for foreground location permission. Returns true if granted.
 * Safe to call repeatedly; the OS only prompts once.
 */
export async function requestPermission(): Promise<boolean> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  return status === 'granted';
}

export async function getPermissionState(): Promise<LocationPermissionState> {
  const foreground = await Location.getForegroundPermissionsAsync();
  if (foreground.status !== 'granted') {
    return {
      foregroundStatus: foreground.status,
      foregroundCanAskAgain: foreground.canAskAgain,
      backgroundStatus: null,
      backgroundCanAskAgain: true,
    };
  }

  try {
    const background = await Location.getBackgroundPermissionsAsync();
    return {
      foregroundStatus: foreground.status,
      foregroundCanAskAgain: foreground.canAskAgain,
      backgroundStatus: background.status,
      backgroundCanAskAgain: background.canAskAgain,
    };
  } catch {
    return {
      foregroundStatus: foreground.status,
      foregroundCanAskAgain: foreground.canAskAgain,
      backgroundStatus: null,
      backgroundCanAskAgain: true,
    };
  }
}

/**
 * One-shot current position. Returns null if permission is denied or the
 * fix fails, so callers can fall back gracefully (the Map screen still works
 * without GPS by using a reference member).
 */
function expoLocationOptions(
  highAccuracy: boolean,
  powerMode: LocationPowerMode = 'foreground',
): Location.LocationOptions {
  const policy = locationPolicy(highAccuracy, powerMode);
  const accuracy =
    policy.accuracy === 'high'
      ? Location.Accuracy.High
      : Location.Accuracy.Balanced;
  return {
    accuracy,
    distanceInterval: policy.distanceInterval,
    timeInterval: policy.timeInterval,
  };
}

export async function getBackgroundRefreshLocation(access: LocationAccess): Promise<LocationSample | null> {
  const fix = await captureBackgroundRefreshFix(access);
  return fix && isLocationAccessCurrent(access) ? toSample(fix) : null;
}

const FOREGROUND_FIRST_FIX_MS = 15_000;

export async function getCurrentLocation(
  highAccuracy = false,
  powerMode: LocationPowerMode = 'foreground',
): Promise<LocationSample | null> {
  const access = await captureLocationAccess();
  if (!access || !isForegroundLocationState(AppState.currentState)) return null;
  if (isDebugRouteActive()) {
    const debugSample = getDebugLocationSample();
    if (debugSample) return debugSample;
  }
  const granted = AppState.currentState === 'active'
    ? await requestPermission()
    : (await Location.getForegroundPermissionsAsync()).status === 'granted';
  if (!granted || !isLocationAccessCurrent(access)) {
    if (!granted) reportLocationSourceHealth({ kind: 'permissionDenied' });
    return null;
  }
  if (!isForegroundLocationState(AppState.currentState)) return null;
  return new Promise<LocationSample | null>((resolve) => {
    let sub: Location.LocationSubscription | undefined;
    let settled = false;
    let unsubscribe = () => {};
    let appStateSubscription: { remove(): void } | undefined;
    const finish = (sample: LocationSample | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      unsubscribe();
      appStateSubscription?.remove();
      sub?.remove();
      if (!sample) { if (isLocationAccessCurrent(access)) reportLocationSourceHealth({ kind: 'interrupted', message: 'location_unavailable' }); resolve(null); return; }
      void Location.getForegroundPermissionsAsync().then(permission => {
        const current = isLocationAccessCurrent(access);
        if (current) reportLocationSourceHealth(permission.status === 'granted'
          ? { kind: 'receiving', lastCapturedAt: sample.timestamp } : { kind: 'permissionDenied' });
        resolve(permission.status === 'granted' && current ? sample : null);
      }).catch(() => resolve(null));
    };
    const timeout = setTimeout(() => finish(null), FOREGROUND_FIRST_FIX_MS);
    unsubscribe = subscribeLocationAccessChanges(() => finish(null));
    appStateSubscription = AppState.addEventListener('change', state => {
      if (!isForegroundLocationState(state)) finish(null);
    });
    void Location.watchPositionAsync(expoLocationOptions(highAccuracy, powerMode),
      position => finish(toSample(position)), () => finish(null))
      .then(subscription => {
        sub = subscription;
        if (settled || !isLocationAccessCurrent(access)) { sub.remove(); finish(null); }
      }).catch(() => finish(null));
  });
}

/**
 * Stream foreground position updates until the returned unsubscribe is called.
 * Returns a no-op unsubscribe if permission is denied, so callers can start it
 * unconditionally. High accuracy is opt-in; low power is the default.
 */
export async function watchLocation(
  onSample: (sample: LocationSample) => void,
  highAccuracy = false,
  powerMode: LocationPowerMode = 'foreground',
): Promise<() => void> {
  const access = await captureLocationAccess();
  if (!access || !isForegroundLocationState(AppState.currentState)) return () => {};
  const granted = AppState.currentState === 'active'
    ? await requestPermission()
    : (await Location.getForegroundPermissionsAsync()).status === 'granted';
  if (!granted || !isLocationAccessCurrent(access)) {
    if (!granted) reportLocationSourceHealth({ kind: 'permissionDenied' });
    return () => {};
  }
  const firstFix = setTimeout(() => {
    if (isLocationAccessCurrent(access) && isForegroundLocationState(AppState.currentState)) {
      reportLocationSourceHealth({ kind: 'interrupted', message: 'location_unavailable' });
    }
  }, FOREGROUND_FIRST_FIX_MS);
  let unsubscribeDebug = () => {};
  try {
    const accept = (sample: LocationSample) => {
      if (isLocationAccessCurrent(access) && isForegroundLocationState(AppState.currentState)) {
        clearTimeout(firstFix);
        reportLocationSourceHealth({ kind: 'receiving', lastCapturedAt: sample.timestamp });
        onSample(sample);
      }
    };
    unsubscribeDebug = subscribeDebugLocation(accept);
    const sub = await Location.watchPositionAsync(
      expoLocationOptions(highAccuracy, powerMode),
      (position) => {
        if (!isDebugRouteActive()) accept(toSample(position));
      },
      message => {
        clearTimeout(firstFix);
        if (isLocationAccessCurrent(access)) reportLocationSourceHealth({ kind: 'interrupted', message });
      },
    );
    const stop = () => {
      clearTimeout(firstFix);
      unsubscribeDebug();
      sub.remove();
    };
    if (!isLocationAccessCurrent(access)) { stop(); return () => {}; }
    const unsubscribeAccess = subscribeLocationAccessChanges(stop);
    return () => { unsubscribeAccess(); stop(); };
  } catch (error) {
    clearTimeout(firstFix);
    unsubscribeDebug();
    if (isLocationAccessCurrent(access)) reportLocationSourceHealth({ kind: 'interrupted', message: error instanceof Error ? error.message : String(error) });
    return () => {};
  }
}
