import { Platform } from 'react-native';
import type { Destination, Coordinates } from '../types';
import type { TravelMode } from '../utils/geo';
import {
  locationPolicy,
  resolveTrackingMode,
  type LocationPowerMode,
  type TrackingMode,
} from '../utils/locationPolicy';
import type { ArrivalState } from '../utils/navigationArrival';
import { getActiveLanguage, translate } from '../i18n';
import { isPlainRecord, parseStoredJson, parseStoredJsonWith } from '../utils/storedJson';

function isBackgroundJourneyConfig(value: unknown): value is BackgroundJourneyConfig {
  if (!isPlainRecord(value)) return false;
  return (
    typeof value.groupId === 'string' &&
    (value.navigationSessionId === null || typeof value.navigationSessionId === 'string') &&
    typeof value.destinationId === 'string' &&
    isPlainRecord(value.destination) &&
    typeof value.destination.latitude === 'number' &&
    typeof value.destination.longitude === 'number' &&
    typeof value.arrivalRadiusMeters === 'number' &&
    typeof value.initialDistanceM === 'number' &&
    typeof value.sequence === 'number' &&
    typeof value.travelMode === 'string' &&
    typeof value.sharingEnabled === 'boolean'
  );
}

function parseBackgroundJourneyConfig(value: unknown): BackgroundJourneyConfig | null {
  return isBackgroundJourneyConfig(value) ? value : null;
}

export const BACKGROUND_JOURNEY_TASK = 'hither-background-journey-location';
export const BACKGROUND_JOURNEY_KEY = '@hither/background-journey';

export interface BackgroundJourneyConfig {
  sessionExpiresAt?: string;
  journeyEntityVersion?: number;
  journeyPhaseChangedAtMs?: number;
  trackingEpoch?: number;
  actorId?: string;
  /** Main team is null; subgroup sessions use this lane id. */
  scopeSubgroupId?: string | null;
  target?: Destination;
  completeSolo?: boolean;
  requiresLeaderCompletion?: boolean;
  memberIds?: string[];
  /** Full scoped roster, independent of the Live Activity avatar limit. */
  navigationMemberIds?: string[];
  arrivedMemberIds?: string[];
  arrivalCorrections?: import('./arrivalSync').EffectiveArrival[];
  leaderId?: string;
  /** Last accepted native timestamp, retained across a background relaunch. */
  lastProcessedLocationAt?: number;
  groupId: string;
  navigationSessionId: string | null;
  destinationId: string;
  destination: Coordinates;
  arrivalRadiusMeters: number;
  initialDistanceM: number;
  distanceSource?: 'route' | 'fallback';
  routeAnchorGps?: Coordinates;
  routeAnchorRemainingM?: number;
  accentHex?: string;
  sequence: number;
  travelMode: TravelMode;
  sharingEnabled: boolean;
  hasMembership?: boolean;
  arrivalState?: ArrivalState;
  /** A manual undo suppresses background auto-arrival until the user leaves. */
  manualUndoOperationId?: string | null;
  manualUndoOccurredAt?: string | null;
  manualUndoSuppressed?: boolean;
  gatheringTitle?: string;
  groupName?: string;
  memberEmojis?: string[];
  memberColors?: string[];
  language?: 'en' | 'zh';
  memberArrived?: boolean[];
  startCoords?: Coordinates;
  hasDepartedStart?: boolean;
  previousProgressMax?: number;
  etaSeconds?: number;
  /** Anchor ETA to the pin at routeAnchorGps, before removing the configured radius segment. */
  etaToPinSeconds?: number;
  /** Sample time of a background MapKit etaToPinSeconds; unset after a foreground handoff. */
  etaAnchorAtMs?: number;
  etaTargetAtMs?: number;
  etaSampledAtMs?: number;
  lastEtaDistanceM?: number;
  personalArrived?: boolean;
  personalArrivalAtMs?: number;
  personalArrivalSequence?: number;
  personalArrivalCorrectionAtMs?: number;
  /**
   * Only meaningful for `powerMode: 'journey'`.
   * All-day presence always uses the ordinary Balanced profile.
   */
  highAccuracy?: boolean;
  /**
   * `allDay` — low-frequency group presence.
   * `journey` — denser nav tracking while going to a point.
   */
  powerMode?: 'allDay' | 'journey';
  /** True when the group has an active leader navigation session. */
  teamNavigationActive?: boolean;
  /** App state at the time the background task was configured. */
  appState?: 'active' | 'background' | 'inactive';
  /**
   * MapScreen prepares both permission prompts while active.  Background
   * transitions pass this flag so starting the native task never prompts.
   */
  permissionsPrepared?: boolean;
}

/** Navigation acquisition requires both a live intent and its actual target. */
export function hasActiveBackgroundJourney(config: BackgroundJourneyConfig): boolean {
  return config.powerMode !== 'allDay' && config.teamNavigationActive === true
    && Boolean(config.navigationSessionId && config.destinationId && config.target
      && config.target.id === config.destinationId && !config.target.closedAt
      && Number.isFinite(config.target.coordinates.latitude)
      && Number.isFinite(config.target.coordinates.longitude));
}

/** Keep scope and the user precision preference for the next journey.
 * Presence resolution ignores precision, so retaining intent does not promote GPS. */
export function backgroundPresenceConfig(config: BackgroundJourneyConfig): BackgroundJourneyConfig {
  return { ...config, navigationSessionId: null, sessionExpiresAt: undefined, journeyEntityVersion: undefined, journeyPhaseChangedAtMs: undefined, destinationId: 'group-presence',
    target: undefined, requiresLeaderCompletion: undefined, powerMode: 'allDay', teamNavigationActive: false,
    arrivalState: undefined, completeSolo: false, initialDistanceM: 0, sequence: 0,
    navigationMemberIds: undefined, arrivedMemberIds: undefined, arrivalCorrections: undefined, leaderId: undefined,
    lastProcessedLocationAt: undefined, personalArrived: undefined, personalArrivalAtMs: undefined,
    personalArrivalSequence: undefined, personalArrivalCorrectionAtMs: undefined,
    manualUndoOperationId: undefined, manualUndoOccurredAt: undefined,
    manualUndoSuppressed: undefined,
    previousProgressMax: undefined, routeAnchorGps: undefined, routeAnchorRemainingM: undefined,
    startCoords: undefined, hasDepartedStart: false, etaSeconds: undefined,
    etaToPinSeconds: undefined, etaAnchorAtMs: undefined };
}

interface PermissionResult {
  status: string;
}

export interface BackgroundLocationAdapter {
  requestForegroundPermissionsAsync(): Promise<PermissionResult>;
  requestBackgroundPermissionsAsync(): Promise<PermissionResult>;
  hasStartedLocationUpdatesAsync(taskName: string): Promise<boolean>;
  hasMatchingLocationOwnerAsync?(taskName: string, profile: BackgroundLocationProfile): Promise<boolean>;
  startLocationUpdatesAsync(taskName: string, options: object, profile: BackgroundLocationProfile): Promise<void>;
  stopLocationUpdatesAsync(taskName: string): Promise<void>;
}

export type BackgroundLocationProfile = NonNullable<BackgroundJourneyConfig['powerMode']>;

export interface BackgroundStorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

export function resolveBackgroundTrackingMode(
  config: BackgroundJourneyConfig,
): TrackingMode {
  return resolveTrackingMode({
    sharingEnabled: config.sharingEnabled ?? true,
    hasMembership: config.hasMembership ?? true,
    teamNavigationActive: hasActiveBackgroundJourney(config),
    manualHighAccuracy: hasActiveBackgroundJourney(config) && config.highAccuracy === true,
    appState: config.appState ?? 'background',
  });
}

/**
 * expo-location Accuracy: Lowest=1 Low=2 Balanced=3 High=4 Highest=5 BestForNavigation=6
 * Options tuned for the power budget — see locationPolicy POWER_BUDGET_NOTE.
 */
export function backgroundLocationOptions(
  powerMode: 'allDay' | 'journey',
  highAccuracy: boolean,
  trackingMode?: TrackingMode,
): object {
  const mode: TrackingMode = trackingMode ?? (
    powerMode === 'allDay'
      ? 'passiveBackground'
      : highAccuracy
        ? 'manualHighAccuracy'
        : 'foreground'
  );
  const powerProfile: LocationPowerMode =
    mode === 'passiveBackground' ? 'allDay' : 'journey';
  // Never allow highAccuracy to override allDay (budget).
  const precise = mode === 'navigationMax' || mode === 'manualHighAccuracy';
  const policy = locationPolicy(precise, powerProfile, true);

  const accuracyCode = policy.accuracy === 'high' ? 4 : 3;
  const deferredInterval = powerProfile === 'journey' ? 0 : 600_000;
  const deferredDistance = powerProfile === 'journey' ? 0 : 300;

  return {
    accuracy: accuracyCode,
    activityType: 1,
    // iOS applies a native distance filter before JS can evaluate a heartbeat.
    distanceInterval: Platform.OS === 'ios' && powerProfile === 'journey' ? 10 : policy.distanceInterval,
    timeInterval: policy.timeInterval,
    deferredUpdatesDistance: deferredDistance,
    deferredUpdatesInterval: deferredInterval,
    // Passive presence has only a declared heartbeat; do not let Core Location
    // pause it indefinitely after a stationary interval. Distance, accuracy and
    // deferred delivery retain the passive budget without disabling updates.
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: false,
    foregroundService: {
      notificationTitle:
        powerProfile === 'allDay'
          ? translate(getActiveLanguage(), 'fgs.groupTitle')
          : translate(getActiveLanguage(), 'fgs.navTitle'),
      notificationBody:
        powerProfile === 'allDay'
          ? translate(getActiveLanguage(), 'fgs.groupBody')
          : translate(getActiveLanguage(), 'fgs.navBody'),
    },
  };
}

function powerProfileKey(config: BackgroundJourneyConfig): string {
  if (
    config.sharingEnabled !== false &&
    config.teamNavigationActive == null &&
    config.appState == null
  ) {
    const legacyMode = config.powerMode ?? 'journey';
    return `${legacyMode}:${legacyMode === 'allDay' ? 'n' : config.highAccuracy ? 'h' : 'n'}`;
  }
  const mode = resolveBackgroundTrackingMode(config);
  return mode;
}

export function createBackgroundJourneyController(
  location: BackgroundLocationAdapter,
  storage: BackgroundStorageAdapter,
) {
  let serial = Promise.resolve();
  let epoch = 0;
  const runSerial = <T>(work: () => Promise<T>): Promise<T> => {
    const next = serial.then(work, work);
    serial = next.then(() => undefined, () => undefined);
    return next;
  };
  const isCurrent = (config: BackgroundJourneyConfig) => (config.trackingEpoch ?? 0) === epoch;
  const preparePermissions = async (): Promise<'ready' | 'permission_denied'> => {
    const foreground = await location.requestForegroundPermissionsAsync();
    if (foreground.status !== 'granted') return 'permission_denied';

    const background = await location.requestBackgroundPermissionsAsync();
    if (background.status !== 'granted') return 'permission_denied';
    return 'ready';
  };

  return {
    preparePermissions,
    isCurrent,
    update(config: BackgroundJourneyConfig, next: BackgroundJourneyConfig): Promise<boolean> {
      return runSerial(async () => {
        if (!isCurrent(config)) return false;
        const raw = await storage.getItem(BACKGROUND_JOURNEY_KEY);
        const current = raw ? parseStoredJson(raw) as BackgroundJourneyConfig | undefined : null;
        if (!isCurrent(config) || !current || current.sequence !== config.sequence || current.sequence > next.sequence) return false;
        await storage.setItem(BACKGROUND_JOURNEY_KEY, JSON.stringify(next));
        return true;
      });
    },

    start(
      config: BackgroundJourneyConfig,
    ): Promise<'started' | 'permission_denied' | 'hidden' | 'cancelled'> {
      const requestedEpoch = epoch = Math.max(Date.now(), epoch + 1);
      return runSerial(async () => {
        if (requestedEpoch !== epoch) return 'cancelled';
        config = { ...(hasActiveBackgroundJourney(config) ? config : backgroundPresenceConfig(config)), trackingEpoch: requestedEpoch };
        const nextMode = resolveBackgroundTrackingMode(config);
        const alreadyStarted = await location.hasStartedLocationUpdatesAsync(
          BACKGROUND_JOURNEY_TASK,
        );

        if (nextMode === 'hidden') {
          if (alreadyStarted) {
            await location.stopLocationUpdatesAsync(BACKGROUND_JOURNEY_TASK);
          }
          await storage.removeItem(BACKGROUND_JOURNEY_KEY);
          return 'hidden';
        }

        if (config.permissionsPrepared !== true) {
          // An explicit false from MapScreen means this is a background
          // transition without an active-state permission preparation.  Do not
          // open a permission prompt from the background task.
          if (config.permissionsPrepared === false && config.appState != null) {
            return 'permission_denied';
          }
          if (await preparePermissions() !== 'ready') return 'permission_denied';
        }

        const rawPrevious = await storage.getItem(BACKGROUND_JOURNEY_KEY);
        const previous = parseStoredJsonWith(rawPrevious, parseBackgroundJourneyConfig);

        if (requestedEpoch !== epoch) return 'cancelled';
        const persistedConfig = previous &&
          previous.actorId === config.actorId &&
          previous.groupId === config.groupId &&
          (previous.scopeSubgroupId ?? null) === (config.scopeSubgroupId ?? null) &&
          previous.destinationId === config.destinationId &&
          previous.navigationSessionId === config.navigationSessionId
          ? {
              ...config,
              ...(previous.personalArrivalCorrectionAtMs != null && typeof previous.personalArrived === 'boolean'
                && (config.personalArrivalCorrectionAtMs == null
                  || previous.personalArrivalCorrectionAtMs >= config.personalArrivalCorrectionAtMs)
                ? { personalArrived: previous.personalArrived,
                  personalArrivalCorrectionAtMs: previous.personalArrivalCorrectionAtMs,
                  personalArrivalAtMs: previous.personalArrivalAtMs,
                  personalArrivalSequence: previous.personalArrivalSequence } : {}),
              sequence: Math.max(config.sequence, previous.sequence),
              arrivalState: config.arrivalState ?? previous.arrivalState,
              lastProcessedLocationAt: previous.lastProcessedLocationAt,
              manualUndoOperationId: config.manualUndoOperationId
                ?? previous.manualUndoOperationId,
              manualUndoOccurredAt: config.manualUndoOccurredAt
                ?? previous.manualUndoOccurredAt,
              manualUndoSuppressed: config.manualUndoSuppressed
                ?? previous.manualUndoSuppressed,
            }
          : config;
        await storage.setItem(
          BACKGROUND_JOURNEY_KEY,
          JSON.stringify(persistedConfig),
        );
        const profile = hasActiveBackgroundJourney(config) ? 'journey' : 'allDay';
        const desiredOptions = backgroundLocationOptions(profile, Boolean(config.highAccuracy), nextMode);
        const profileChanged = alreadyStarted && (
          (previous != null && powerProfileKey(previous) !== powerProfileKey(config))
          || await location.hasMatchingLocationOwnerAsync?.(BACKGROUND_JOURNEY_TASK, profile) === false
        );

        if (alreadyStarted && profileChanged) {
          await location.stopLocationUpdatesAsync(BACKGROUND_JOURNEY_TASK);
        }
        if (requestedEpoch !== epoch) return 'cancelled';
        if (!alreadyStarted || profileChanged) {
          try {
            await location.startLocationUpdatesAsync(BACKGROUND_JOURNEY_TASK, desiredOptions, profile);
          } catch (error) {
            if (requestedEpoch === epoch) {
              const sameOwner = previous && previous.actorId === config.actorId && previous.groupId === config.groupId
                && (previous.scopeSubgroupId ?? null) === (config.scopeSubgroupId ?? null);
              if (previous && sameOwner) {
                const restored = { ...previous, trackingEpoch: requestedEpoch };
                await storage.setItem(BACKGROUND_JOURNEY_KEY, JSON.stringify(restored));
                if (profileChanged && requestedEpoch === epoch) {
                  const restoredProfile = hasActiveBackgroundJourney(restored) ? 'journey' : 'allDay';
                  await location.startLocationUpdatesAsync(BACKGROUND_JOURNEY_TASK, backgroundLocationOptions(
                    restoredProfile, Boolean(restored.highAccuracy), resolveBackgroundTrackingMode(restored),
                  ), restoredProfile).catch(() => undefined);
                }
              } else {
                await location.stopLocationUpdatesAsync(BACKGROUND_JOURNEY_TASK).catch(() => undefined);
                await storage.removeItem(BACKGROUND_JOURNEY_KEY);
              }
            }
            throw error;
          }
        }
        return 'started';
      });
    },

    stop(expected?: BackgroundJourneyConfig): Promise<void> {
      if (expected && !isCurrent(expected)) return Promise.resolve();
      epoch = Math.max(Date.now(), epoch + 1);
      return runSerial(async () => {
        const started = await location.hasStartedLocationUpdatesAsync(
          BACKGROUND_JOURNEY_TASK,
        );
        if (started) {
          await location.stopLocationUpdatesAsync(BACKGROUND_JOURNEY_TASK);
        }
        await storage.removeItem(BACKGROUND_JOURNEY_KEY);
      });
    },

    async load(): Promise<BackgroundJourneyConfig | null> {
      const raw = await storage.getItem(BACKGROUND_JOURNEY_KEY);
      const config = parseStoredJsonWith(raw, parseBackgroundJourneyConfig);
      if (!config) return null;
      if (epoch === 0) epoch = config.trackingEpoch ?? 0;
      return config;
    },
  };
}
