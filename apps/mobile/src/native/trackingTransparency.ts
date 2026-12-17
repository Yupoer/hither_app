import { Platform } from 'react-native';

type TrackingModule = Pick<
  typeof import('expo-tracking-transparency'),
  'requestTrackingPermissionsAsync' | 'isAvailable'
>;

let trackingModule: TrackingModule | null | undefined;
let pending: Promise<boolean> | null = null;

function loadTrackingModule(): TrackingModule | null {
  if (trackingModule !== undefined) return trackingModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    trackingModule = require('expo-tracking-transparency') as TrackingModule;
  } catch {
    trackingModule = null;
  }
  return trackingModule;
}

/**
 * Shows the system App Tracking Transparency prompt once (iOS only) and
 * resolves whether tracking is authorized. iOS remembers the answer; later
 * calls reuse the in-flight or settled result. Never throws.
 */
export function ensureTrackingAuthorization(): Promise<boolean> {
  if (Platform.OS !== 'ios') return Promise.resolve(false);
  if (pending) return pending;
  const mod = loadTrackingModule();
  if (!mod?.isAvailable()) return Promise.resolve(false);
  pending = mod
    .requestTrackingPermissionsAsync()
    .then((response) => response.status === 'granted')
    .catch(() => {
      pending = null;
      return false;
    });
  return pending;
}

export function __resetTrackingAuthorizationForTests(): void {
  pending = null;
  trackingModule = undefined;
}
