import { reportLocationSourceHealth } from '../native/locationSourceHealth';
import { notifyJourneyApproach } from './journeyNotifications';
import { resolveEtaSnapshot } from '../utils/liveActivityEta';
import { AppState } from 'react-native';
import type { LocationAccess } from './locationPrivacy';
import { captureLocationAccess, isLocationAccessCurrent, subscribeLocationAccessChanges, isLocationAccessEnabled, isLocationAccessPending, setLocationSharingConsent, LOCATION_SHARING_KEY } from './locationPrivacy';
import { backgroundLocationAdapter, observeNativeJourneyLocation } from '../native/backgroundLocation';
import { recordFootprint } from './journeyFootprints';
import { enqueueAutomaticArrival, effectiveArrivalForOperation, personalArrivalEvent, projectPersonalArrivals, projectArrivals, serverTimestampMs, type EffectiveArrival } from './arrivalSync';
import { enqueueJourneyCompletion } from './journeyCompletion';
import { getCoreOperationOutbox, flushCoreOperationOutbox, readLocalJourneyProjection } from './coreDataSync';
import type { CoreOperation } from '../types/coreData';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { liveActivityBeatRow, liveActivityProgressRow, updateLiveActivityProgress } from '../api/services/LiveActivityService';
import { getBackgroundNavigationContext, getNavigationSessionById, type BackgroundNavigationControl } from '../api/services/NavigationService';
import { isBackgroundBeatAvailable, type BackgroundBeat } from '../api/services/GroupSyncService';
import { syncGroup } from './groupSync';
import { liveActivity } from '../native';
import { getTravelETA } from '../native/maps';
import type { Coordinates } from '../types';
import { distanceMeters } from '../utils/geo';
import { scaleWalkRouteEta } from '../utils/walkingPace';
import { getLearnedWalkingSpeedMps } from './walkingPace';
import { canEvaluateSynchronizedArrival } from '../utils/synchronizedArrival';
import {
  compactBackgroundTimeline,
  exceedsWatchdogBudget,
  nextBackgroundCallbackId,
  timeBackgroundStage,
  type BackgroundOpTimingEntry,
  type BackgroundOpTimeline,
} from '../utils/backgroundOpTiming';
import {
  createMotionState,
  locationPolicy,
  syncTimingScale,
  reduceMotionState,
  shouldUploadSample,
  uploadHeartbeatForCadence,
  type LocationGateState,
  type MotionState,
} from '../utils/locationPolicy';
import {
  createArrivalState,
  reduceArrival,
} from '../utils/navigationArrival';
import { derivePersonalProgress } from '../utils/personalProgress';
import {
  backgroundPresenceConfig,
  hasActiveBackgroundJourney,
  BACKGROUND_JOURNEY_TASK,
  createBackgroundJourneyController,
  resolveBackgroundTrackingMode,
  type BackgroundJourneyConfig,
} from './backgroundJourneyController';
import { diagnostics } from './diagnostics';
import { flushDueLogBatch } from './logBatchScheduler';
import {
  enqueueLocationOutbox,
  flushLocationOutbox,
  purgeLocationOutbox,
} from './locationOutbox';

interface BackgroundLocationTaskData {
  locations: Location.LocationObject[];
}

const controller = createBackgroundJourneyController(backgroundLocationAdapter, AsyncStorage);

/**
 * Foreground manual-undo tombstones survive the background task being
 * stopped while the app is active.  The marker is scoped to one destination
 * and navigation session; a released marker remains until that session is
 * replaced so a cold background launch cannot resurrect an old undo.
 */
export const BACKGROUND_MANUAL_UNDO_KEY = '@hither/background-manual-undo';
export interface BackgroundManualUndoMarker {
  actorId: string;
  groupId: string;
  destinationId: string;
  navigationSessionId: string;
  operationId?: string | null;
  occurredAt: string;
  suppressed: boolean;
}

function manualUndoMarkerKey(marker: Pick<BackgroundManualUndoMarker, 'actorId' | 'groupId' | 'destinationId' | 'navigationSessionId'>): string {
  return `${marker.actorId}:${marker.groupId}:${marker.destinationId}:${marker.navigationSessionId}`;
}

function isManualUndoMarker(value: unknown): value is BackgroundManualUndoMarker {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.actorId === 'string' &&
    typeof candidate.groupId === 'string' &&
    typeof candidate.destinationId === 'string' &&
    typeof candidate.navigationSessionId === 'string' &&
    typeof candidate.occurredAt === 'string' &&
    typeof candidate.suppressed === 'boolean' &&
    (candidate.operationId === undefined || candidate.operationId === null || typeof candidate.operationId === 'string')
  );
}

async function readManualUndoMarkers(): Promise<Record<string, BackgroundManualUndoMarker>> {
  try {
    const raw = await AsyncStorage.getItem(BACKGROUND_MANUAL_UNDO_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const valid: Record<string, BackgroundManualUndoMarker> = {};
    for (const [key, entry] of Object.entries(parsed)) {
      if (isManualUndoMarker(entry)) valid[key] = entry;
    }
    return valid;
  } catch {
    return {};
  }
}

async function writeManualUndoMarker(marker: BackgroundManualUndoMarker): Promise<void> {
  try {
    const markers = await readManualUndoMarkers();
    markers[manualUndoMarkerKey(marker)] = marker;
    await AsyncStorage.setItem(BACKGROUND_MANUAL_UNDO_KEY, JSON.stringify(markers));
  } catch {
    // The durable arrival operation remains the source of truth if storage is
    // temporarily unavailable; background will still read its outbox marker.
  }
}

export function rememberBackgroundManualUndo(marker: BackgroundManualUndoMarker): Promise<void> {
  return writeManualUndoMarker({ ...marker, suppressed: true });
}

export function releaseBackgroundManualUndo(marker: BackgroundManualUndoMarker): Promise<void> {
  return writeManualUndoMarker({ ...marker, suppressed: false });
}

/**
 * Read the same account/session-scoped marker used by the native background
 * task. Foreground screens use this on mount/remount so a manual undo remains
 * effective even when the in-memory MapScreen refs were recreated.
 */
export async function loadBackgroundManualUndo(
  actorId: string,
  groupId: string,
  destinationId: string,
  navigationSessionId: string,
): Promise<BackgroundManualUndoMarker | null> {
  const markers = await readManualUndoMarkers();
  return markers[manualUndoMarkerKey({ actorId, groupId, destinationId, navigationSessionId })] ?? null;
}

/** Process-local gate so background batches don't spam upserts. */
let uploadGate: LocationGateState = { lastCoords: null, lastAtMs: 0 };
/** Motion cadence for dynamic background upload heartbeat. */
let motionState: MotionState = createMotionState();
let lastLocalProgressAt = 0;
let lastLocalProgressSignature = '';
let lastLocalProgressValue = -1;
let lastControlSyncAt = 0;
let controlSync: Promise<void> | null = null;
let latestSample: { epoch: number; timestamp: number } | null = null;
let trackingGeneration = 0;
let etaRefresh: AbortController | null = null;
let lastEtaRefreshAt = 0;
const ETA_REFRESH_INTERVAL_MS = 60_000;
const ETA_REFRESH_MAX_AGE_MS = 180_000;
const ETA_REFRESH_MOVED_M = 150;

function cancelEtaRefresh(): void {
  etaRefresh?.abort();
  etaRefresh = null;
}

/**
 * Re-anchors the stored provider ETA from MapKit while the screen is locked,
 * so later samples scale a fresh estimate instead of the departure one. The
 * request never blocks the location callback; a late or failed answer is dropped.
 * It shares the radio window of a beat and goes out alone only once the anchor is too old.
 */
function refreshJourneyEta(config: BackgroundJourneyConfig, from: Coordinates, remainingM: number, sampledAtMs: number, now: number, ridesBeat: boolean): void {
  if (etaRefresh || now - lastEtaRefreshAt < (ridesBeat ? ETA_REFRESH_INTERVAL_MS : ETA_REFRESH_MAX_AGE_MS)) return;
  const anchorAgeMs = config.etaAnchorAtMs == null ? Infinity : sampledAtMs - config.etaAnchorAtMs;
  const movedM = config.routeAnchorGps ? distanceMeters(config.routeAnchorGps, from) : Infinity;
  if (anchorAgeMs < ETA_REFRESH_INTERVAL_MS || (anchorAgeMs < ETA_REFRESH_MAX_AGE_MS && movedM < ETA_REFRESH_MOVED_M)) return;
  const request = new AbortController();
  etaRefresh = request;
  lastEtaRefreshAt = now;
  void getTravelETA({ from, to: config.destination, travelMode: config.travelMode, signal: request.signal })
    .then(seconds => seconds == null || request.signal.aborted ? undefined : withLocalState(async () => {
      const current = await controller.load();
      if (!current || !controller.isCurrent(current) || current.trackingEpoch !== config.trackingEpoch
        || current.navigationSessionId !== config.navigationSessionId || current.destinationId !== config.destinationId
        || current.travelMode !== config.travelMode) return;
      await controller.update(current, { ...current,
        etaToPinSeconds: config.travelMode === 'walk'
          ? scaleWalkRouteEta(seconds, getLearnedWalkingSpeedMps(config.actorId)) : seconds,
        routeAnchorGps: from, routeAnchorRemainingM: remainingM, etaAnchorAtMs: sampledAtMs });
    }))
    .catch(() => undefined)
    .finally(() => { if (etaRefresh === request) etaRefresh = null; });
}

/**
 * Fire-and-forget timeline write. `totalMs` is wall clock for callback work only
 * (stages + untimed side paths timed into stages); the telemetry write itself
 * is intentionally not awaited so it cannot push the critical path over budget.
 * Completed callbacks keep success=true; budget headroom uses event + errorCode.
 */
function writeTimeline(
  timeline: BackgroundOpTimeline,
  navigationSessionId: string | null | undefined,
): void {
  const overBudget = exceedsWatchdogBudget(timeline.totalMs);
  void diagnostics
    .write({
      event: overBudget ? 'background_op_near_watchdog' : 'background_op_timeline',
      navigationSessionId: navigationSessionId ?? null,
      durationMs: timeline.totalMs,
      count: timeline.stages.length,
      // Slow-but-healthy is not a failure; event name + errorCode flag budget.
      success: true,
      errorCode: overBudget ? 'watchdog_budget' : undefined,
      source: 'background_task',
      // Allow-listed string only — stage names + ms, no coords/tokens.
      reason: compactBackgroundTimeline(timeline),
    })
    .catch(() => undefined);
}

/** Re-read mutable owners after an awaited navigation/Live Activity teardown. */
function canContinueBackgroundSharing(config: BackgroundJourneyConfig, access: LocationAccess): boolean {
  return controller.isCurrent(config) && isLocationAccessCurrent(access)
    && AppState.currentState === 'background';
}

async function processBackgroundLocations({ data, error }: { data?: BackgroundLocationTaskData; error?: unknown }, generation: number, capturedClock: boolean): Promise<void> {
      const callbackStarted = Date.now();
      const stages: BackgroundOpTimingEntry[] = [];
      const callbackId = nextBackgroundCallbackId();
      let navigationSessionId: string | null | undefined;

      const finish = () => {
        if (stages.length === 0) return;
        // Measure wall clock after all callback work; do not await telemetry I/O.
        const timeline: BackgroundOpTimeline = {
          callbackId,
          startedAt: callbackStarted,
          stages,
          totalMs: Math.max(0, Date.now() - callbackStarted),
        };
        writeTimeline(timeline, navigationSessionId);
      };

      try {
        if (error) {
          reportLocationSourceHealth({ kind: 'interrupted', message: error instanceof Error ? error.message : String(error) });
          await diagnostics.write({
            event: 'location_callback',
            success: false,
            errorCode: 'background_task_error',
            count: data?.locations?.length ?? 0,
            source: 'background_task',
          });
          return;
        }
        if (!data?.locations?.length) return;

        let config = await timeBackgroundStage(stages, 'config_load', () =>
          controller.load(),
        );
        if (!config || generation !== trackingGeneration || !controller.isCurrent(config)) return;
        const access = await captureLocationAccess(config.groupId, true);
        if (generation !== trackingGeneration || !controller.isCurrent(config)) return;
        if (access === undefined && config.sharingEnabled && config.hasMembership !== false) return;
        if (!access || !config.sharingEnabled || config.hasMembership === false) {
          await stopBackgroundJourney(config);
          if (!isLocationAccessPending() || !config.sharingEnabled || config.hasMembership === false) {
            await purgeLocationOutbox();
          }
          return;
        }
        if (AppState.currentState !== 'background' || generation !== trackingGeneration || !controller.isCurrent(config)) return;
        navigationSessionId = config.navigationSessionId;

        const trackingMode = resolveBackgroundTrackingMode(config);
        const latest = data.locations[data.locations.length - 1];
        const coords = {
          latitude: latest.coords.latitude,
          longitude: latest.coords.longitude,
        };
        if (!Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude)
          || Math.abs(coords.latitude) > 90 || Math.abs(coords.longitude) > 180) return;
        if (!Number.isFinite(latest.timestamp) || latest.timestamp > Date.now() + 120_000
          || latest.timestamp <= (config.lastProcessedLocationAt ?? -Infinity)
          || (latestSample && latestSample.epoch === config.trackingEpoch
            && latest.timestamp <= latestSample.timestamp)) return;
        reportLocationSourceHealth({ kind: 'receiving', lastCapturedAt: latest.timestamp });
        if (config.actorId) {
          await recordFootprint({ userId: config.actorId, groupId: config.groupId, destinationId: config.destinationId },
            { coordinates: coords, timestamp: latest.timestamp, accuracy: latest.coords.accuracy }).catch(() => undefined);
        }
        const now = Date.now();
        const accuracyM = latest.coords.accuracy ?? undefined;
        const freshArrivalFix = canEvaluateSynchronizedArrival({ sampledAt: latest.timestamp,
          now, accuracyM, radiusM: config.arrivalRadiusMeters });
        const distanceM = distanceMeters(coords, config.destination);
        // A foreground undo is a durable record_arrival(false). Background
        // callbacks can run after the tap (or on another process), so read
        // the same outbox and carry a per-operation suppression marker. The
        // marker is cleared only after a fix leaves the geofence; otherwise
        // the next callback would immediately re-create the arrival.
        // The background task may already be running when the foreground
        // records an undo. Read the account/session-scoped tombstone on every
        // callback so an ACK/compaction or a cold callback cannot resurrect
        // the old arrival from stale controller state.
        const persistedManualUndo = config.actorId && config.navigationSessionId && config.target
          ? await loadBackgroundManualUndo(
            config.actorId,
            config.groupId,
            config.destinationId,
            config.navigationSessionId,
          )
          : null;
        let manualUndoOperationId = persistedManualUndo?.operationId ?? config.manualUndoOperationId ?? null;
        let manualUndoOccurredAt = persistedManualUndo?.occurredAt ?? config.manualUndoOccurredAt ?? null;
        let manualUndoSuppressed = persistedManualUndo?.suppressed ?? config.manualUndoSuppressed === true;
        let arrivalRows: CoreOperation[] = [];
        if (config.actorId && config.target && config.navigationSessionId && config.powerMode === 'journey') {
          arrivalRows = await getCoreOperationOutbox().listByGroup(config.groupId);
          if (!controller.isCurrent(config) || !isLocationAccessCurrent(access)) return;
          const latestArrival = arrivalRows
            .filter(op => op.operationType === 'record_arrival'
              && op.entityId === config.destinationId
              && op.payload.actorId === config.actorId
              && (op.actorId == null || op.actorId === config.actorId)
              && op.payload.userId === config.actorId
              && (op.payload.navigationSessionId ?? null) === (config.navigationSessionId ?? null))
            .sort((a, b) => (a.sequence ?? a.createdAt) - (b.sequence ?? b.createdAt))
            .at(-1);
          if (latestArrival?.payload.arrived === false
            && latestArrival.id !== manualUndoOperationId) {
            manualUndoOperationId = latestArrival.id;
            manualUndoOccurredAt = typeof latestArrival.payload.occurredAt === 'string'
              ? latestArrival.payload.occurredAt
              : new Date(latestArrival.createdAt).toISOString();
            manualUndoSuppressed = true;
          }
          const undoTime = Date.parse(manualUndoOccurredAt ?? '');
          if (manualUndoSuppressed && freshArrivalFix && distanceM > config.arrivalRadiusMeters
            && (!Number.isFinite(undoTime) || latest.timestamp > undoTime)) {
            manualUndoSuppressed = false;
            await releaseBackgroundManualUndo({
              actorId: config.actorId,
              groupId: config.groupId,
              destinationId: config.destinationId,
              navigationSessionId: config.navigationSessionId,
              operationId: manualUndoOperationId,
              occurredAt: manualUndoOccurredAt ?? new Date().toISOString(),
              suppressed: false,
            });
          }
        }
        const previousArrival = config.arrivalState ??
          createArrivalState(config.initialDistanceM);
        const arrival = manualUndoSuppressed
          ? createArrivalState(distanceM)
          : freshArrivalFix && config.powerMode === 'journey' ? reduceArrival(
            previousArrival,
            { distanceM, accuracyM },
            { radiusM: config.arrivalRadiusMeters },
          ) : previousArrival;
        const latestPersonalArrival = arrivalRows.filter(op => op.operationType === 'record_arrival'
          && op.entityId === config.destinationId && op.payload.actorId === config.actorId
          && op.payload.userId === config.actorId && (op.actorId == null || op.actorId === config.actorId)
          && op.payload.navigationSessionId === config.navigationSessionId)
          .sort((a, b) => (a.sequence ?? a.createdAt) - (b.sequence ?? b.createdAt)).at(-1);
        const undoTime = Date.parse(manualUndoOccurredAt ?? '');
        let personalArrivalConfirmed = !manualUndoSuppressed && (latestPersonalArrival
          ? latestPersonalArrival.payload.arrived !== false && (!Number.isFinite(undoTime)
            || (typeof latestPersonalArrival.payload.occurredAt === 'string'
              && Date.parse(latestPersonalArrival.payload.occurredAt) > undoTime))
          : config.arrivedMemberIds?.includes(config.actorId ?? '') === true);
        let personalArrivalAtMs = latestPersonalArrival
          ? typeof latestPersonalArrival.payload.occurredAt === 'string'
            ? Date.parse(latestPersonalArrival.payload.occurredAt) : latestPersonalArrival.createdAt
          : config.personalArrivalAtMs;
        let personalArrivalSequence = latestPersonalArrival?.sequence ?? config.personalArrivalSequence;
        let personalArrivalCorrectionAtMs: number | undefined;
        if (manualUndoSuppressed && Number.isFinite(undoTime)) personalArrivalAtMs = undoTime;
        // Personal receipts survive terminal rejection; team counts never do.
        let teamArrivalConfirmed = personalArrivalConfirmed && latestPersonalArrival?.status !== 'conflict';
        if (!personalArrivalConfirmed && config.personalArrivalCorrectionAtMs == null && !manualUndoSuppressed && freshArrivalFix && arrival.status === 'arrived' && config.actorId && config.target && config.navigationSessionId && config.powerMode === 'journey') {
          const undoTime = manualUndoOccurredAt ? Date.parse(manualUndoOccurredAt) : Number.NaN;
          const operation = arrivalRows.find(op => op.operationType === 'record_arrival'
            && op.entityId === config.destinationId && op.payload.actorId === config.actorId && op.payload.userId === config.actorId
            && (op.payload.navigationSessionId ?? null) === (config.navigationSessionId ?? null)
            && op.payload.arrived !== false && (op.actorId == null || op.actorId === config.actorId)
            && (!Number.isFinite(undoTime)
              || (typeof op.payload.occurredAt === 'string'
                && Date.parse(op.payload.occurredAt) > undoTime)))
            ?? await enqueueAutomaticArrival({ groupId: config.groupId, actorId: config.actorId,
              navigationSessionId: config.navigationSessionId, destination: config.target, sampledAtMs: latest.timestamp });
          // A saved personal event remains local success after transport is settled.
          personalArrivalConfirmed = effectiveArrivalForOperation(operation)?.arrived ?? true;
          personalArrivalAtMs = typeof operation.payload.occurredAt === 'string'
            ? Date.parse(operation.payload.occurredAt) : operation.createdAt;
          personalArrivalSequence = operation.sequence;
          teamArrivalConfirmed = operation.status !== 'conflict';
        }
        const personalEvent = config.actorId && config.navigationSessionId
          ? personalArrivalEvent([], arrivalRows, config.actorId, config.destinationId, config.navigationSessionId, config.arrivalCorrections)
          : undefined;
        if (personalEvent?.correctionAtMs != null || config.arrivalCorrections?.some(row => row.userId === config.actorId
          && row.destinationId === config.destinationId && row.sessionId === config.navigationSessionId)
          || (latestPersonalArrival && effectiveArrivalForOperation(latestPersonalArrival))) {
          personalArrivalConfirmed = projectPersonalArrivals([], arrivalRows, config.actorId!, config.navigationSessionId!, config.arrivalCorrections)
            .some(row => row.destinationId === config.destinationId && row.userId === config.actorId);
          personalArrivalAtMs = personalEvent?.atMs;
          personalArrivalSequence = personalEvent?.sequence;
          personalArrivalCorrectionAtMs = personalEvent?.correctionAtMs;
          teamArrivalConfirmed = personalArrivalConfirmed;
        }
        if (config.personalArrivalCorrectionAtMs != null && typeof config.personalArrived === 'boolean'
          && (personalArrivalCorrectionAtMs == null || config.personalArrivalCorrectionAtMs >= personalArrivalCorrectionAtMs)) {
          personalArrivalConfirmed = config.personalArrived;
          teamArrivalConfirmed = config.personalArrived;
          personalArrivalAtMs = config.personalArrivalAtMs;
          personalArrivalSequence = config.personalArrivalSequence;
          personalArrivalCorrectionAtMs = config.personalArrivalCorrectionAtMs;
        }
        const sequence = config.sequence + 1;
        // Local Live Activity always updates from device GPS — works offline and
        // when cloud sharing is off. Upload is gated separately below.
        const progress = derivePersonalProgress({
          deviceCoords: coords,
          targetCoords: config.destination,
          initialDistanceM: config.initialDistanceM,
          distanceSource: config.distanceSource ?? 'fallback',
          startCoords: config.startCoords,
          hasDepartedStart: config.hasDepartedStart,
          previousProgressMax: config.previousProgressMax,
          travelMode: config.travelMode,
          routeAnchorGps: config.routeAnchorGps,
          routeAnchorRemainingM: config.routeAnchorRemainingM,
          routeEtaSeconds: config.etaToPinSeconds ?? config.etaSeconds,
          arrivalRadiusM: config.arrivalRadiusMeters,
          arrived: personalArrivalConfirmed,
        });
        const previousEta = config.etaTargetAtMs != null && config.etaSeconds != null
          ? { key: JSON.stringify([config.travelMode, config.lastEtaDistanceM ?? config.routeAnchorRemainingM, config.etaSeconds, config.arrivalRadiusMeters]),
            etaSeconds: config.etaSeconds, sampledAtMs: config.etaSampledAtMs ?? config.etaTargetAtMs - config.etaSeconds * 1000,
            etaTargetAtMs: config.etaTargetAtMs } : null;
        const etaSnapshot = resolveEtaSnapshot(previousEta, {
          key: JSON.stringify([config.travelMode, progress.distanceMeters, progress.etaSeconds, config.arrivalRadiusMeters]),
          etaSeconds: progress.etaSeconds, sampledAtMs: latest.timestamp, nowMs: now,
        });
        const displayProgress = progress.progress ?? 0;
        const memberArrived = config.memberIds?.map((id, index) => id === config.actorId
          ? teamArrivalConfirmed : config.memberArrived?.[index] ?? false) ?? config.memberArrived;
        const arrivedMemberIds = (config.arrivedMemberIds ?? []).filter(id => id !== config.actorId);
        if (teamArrivalConfirmed && config.actorId) arrivedMemberIds.push(config.actorId);
        const stored = await timeBackgroundStage(stages, 'async_storage_write', () =>
          controller.update(config, {
            ...config, sequence, arrivalState: arrival, previousProgressMax: displayProgress, memberArrived,
            arrivedMemberIds, personalArrived: personalArrivalConfirmed, lastProcessedLocationAt: latest.timestamp,
            etaToPinSeconds: config.etaToPinSeconds ?? config.etaSeconds,
            etaSeconds: progress.etaSeconds ?? undefined,
            etaTargetAtMs: etaSnapshot?.etaTargetAtMs,
            etaSampledAtMs: etaSnapshot?.sampledAtMs,
            lastEtaDistanceM: progress.distanceMeters ?? undefined,
            personalArrivalAtMs: Number.isFinite(personalArrivalAtMs) ? personalArrivalAtMs : undefined,
            personalArrivalSequence,
            personalArrivalCorrectionAtMs,
            manualUndoOperationId,
            manualUndoOccurredAt,
            manualUndoSuppressed,
          }),
        );
        if (!stored || !controller.isCurrent(config) || !isLocationAccessCurrent(access)) return;
        latestSample = { epoch: config.trackingEpoch ?? 0, timestamp: latest.timestamp };
        const meetTimeMs = config.target?.meetAt ? Date.parse(config.target.meetAt) : null;
        const displaySignature = JSON.stringify([config.navigationSessionId, config.destinationId,
          arrival.status, personalArrivalConfirmed, personalArrivalAtMs, personalArrivalSequence, personalArrivalCorrectionAtMs,
          memberArrived, config.accentHex, config.groupName, config.gatheringTitle,
          config.travelMode, config.memberEmojis, config.memberColors, meetTimeMs, config.language, config.target?.emoji]);
        const quantizedProgress = Math.round(displayProgress * 200) / 200;
        const progressMoved = Math.abs(quantizedProgress - lastLocalProgressValue) >= 0.005;
        if (config.powerMode === 'journey' && (displaySignature !== lastLocalProgressSignature || progressMoved || now - lastLocalProgressAt >= 5_000)) {
          lastLocalProgressSignature = displaySignature;
          lastLocalProgressValue = quantizedProgress;
          lastLocalProgressAt = now;
          await timeBackgroundStage(stages, 'live_activity_update', () =>
          liveActivity.updateAllGroupActivities({
            groupName: config.groupName ?? '',
            gatheringTitle: config.gatheringTitle ?? config.groupName,
            navigationSessionId: config.navigationSessionId ?? undefined,
            destinationId: config.destinationId,
            personalArrived: personalArrivalConfirmed,
            personalArrivalAtMs: Number.isFinite(personalArrivalAtMs) ? personalArrivalAtMs : undefined,
            personalArrivalSequence,
            personalArrivalCorrectionAtMs,
            status: 'active',
            distanceMeters: progress.distanceMeters ?? undefined,
            etaSeconds: progress.etaSeconds ?? undefined,
            sampledAtMs: etaSnapshot?.sampledAtMs,
            etaTargetAtMs: etaSnapshot?.etaTargetAtMs,
            accentHex: config.accentHex,
            progress: displayProgress,
            travelMode: config.travelMode,
            memberEmojis: config.memberEmojis,
            memberColors: config.memberColors,
            memberArrived,
            meetTimeMs: config.target ? (Number.isFinite(meetTimeMs) ? meetTimeMs : null) : undefined,
            destinationEmoji: config.target?.emoji ?? undefined,
            language: config.language,
            gatheredCount: memberArrived?.filter(Boolean).length,
            memberCount: memberArrived?.length ?? config.memberEmojis?.length,
          }),
        );
        }
        if (!controller.isCurrent(config) || !isLocationAccessCurrent(access)) return;
        if (!config.requiresLeaderCompletion && config.actorId && config.navigationSessionId) {
          const completionConfig = config;
          const completion = await enqueueJourneyCompletion({
            groupId: config.groupId, destinationId: config.destinationId,
            navigationSessionId: config.navigationSessionId, actorId: config.actorId,
            scopeSubgroupId: config.scopeSubgroupId, leaderId: config.leaderId,
            navigationMemberIds: config.navigationMemberIds ?? [], arrivedMemberIds,
            isCurrent: () => controller.isCurrent(completionConfig) && isLocationAccessCurrent(access),
          });
          if (completion && completion.status !== 'conflict'
            && controller.isCurrent(config) && isLocationAccessCurrent(access)) {
            await liveActivity.completeGroupActivity(config.navigationSessionId, config.destinationId);
            if (canContinueBackgroundSharing(config, access)) await startBackgroundJourney(backgroundPresenceConfig(config));
            return;
          }
        }
        if (freshArrivalFix && config.powerMode === 'journey') {
          await notifyJourneyApproach(config.navigationSessionId, config.destinationId, config.gatheringTitle ?? '', {
            remainingM: progress.distanceMeters ?? distanceM, totalM: config.initialDistanceM,
            arrivalRadiusM: config.arrivalRadiusMeters, arrived: personalArrivalConfirmed, alreadyFired: false,
          }).catch(() => undefined);
        }
        if (arrival.status !== previousArrival.status) {
          await timeBackgroundStage(stages, 'diagnostics_write', () =>
            diagnostics.write({
              event: arrival.status === 'arrived' ? 'arrival_confirmed' : 'arrival_candidate',
              navigationSessionId: config.navigationSessionId,
              accuracyM,
              distanceM,
              sequence,
            }),
          );
        }

        const controlIntervalMs = (config.powerMode === 'journey' ? 15_000 : 150_000)
          * syncTimingScale(Boolean(config.highAccuracy), config.powerMode ?? 'journey');
        const dueSince = (sinceMs: number, nextUploadWithinMs: number | null) => {
          const elapsed = Date.now() - sinceMs;
          return elapsed >= controlIntervalMs
            || (nextUploadWithinMs !== null && elapsed + nextUploadWithinMs > controlIntervalMs);
        };

        const refreshEta = (ridesBeat: boolean) => {
          if (config.powerMode === 'journey' && !personalArrivalConfirmed && progress.distanceMeters != null
            && progress.distanceMeters > config.arrivalRadiusMeters) {
            refreshJourneyEta(config, coords, progress.distanceMeters, latest.timestamp, now, ridesBeat);
          }
        };
        const uploadAllowed =
          config.sharingEnabled && trackingMode !== 'hidden';
        if (!uploadAllowed) {
          refreshEta(false);
          if (personalArrivalConfirmed) void flushCoreOperationOutbox().catch(() => undefined);
          if (dueSince(lastControlSyncAt, null)) void reconcileBackgroundNavigation(config.groupId, true).catch(() => undefined);
          await timeBackgroundStage(stages, 'outbox_flush', () => purgeLocationOutbox());
          await timeBackgroundStage(stages, 'diagnostics_write', () =>
            diagnostics.write({
              event: 'location_rejected_sharing_disabled',
              source: 'background_task',
              navigationSessionId: config.navigationSessionId,
            }),
          );
          return;
        }

        const powerMode = config.powerMode ?? 'journey';
        const policy = locationPolicy(
          // Team navigation explains why the journey is active; it does not
          // silently opt the user into precise/high-frequency uploads.
          trackingMode === 'navigationMax' ||
            trackingMode === 'manualHighAccuracy' ||
            (powerMode === 'journey' && Boolean(config.highAccuracy)),
          powerMode,
          true,
        );
        motionState = reduceMotionState(motionState, coords, now, policy, accuracyM);
        const uploadAt = capturedClock ? latest.timestamp : now;
        const shouldUpload = shouldUploadSample(
          coords,
          uploadAt,
          uploadGate,
          policy,
          motionState.cadence,
        );
        const uploading = shouldUpload || arrival.status !== previousArrival.status;
        const coreDue = personalArrivalConfirmed
          && (await getCoreOperationOutbox().pendingGroupIds()).includes(config.groupId);
        const exchanging = uploading || coreDue;
        const controlDue = dueSince(lastControlSyncAt,
          exchanging ? uploadHeartbeatForCadence(policy, motionState.cadence) : null);
        refreshEta(exchanging || controlDue);
        if (!exchanging) {
          if (await AsyncStorage.getItem('@hither/pending-location-refresh')) {
            const { recoverPendingLocationRefreshFromSample } = await import('./backgroundLocationRefresh');
            await recoverPendingLocationRefreshFromSample(config.groupId, {
              timestamp: latest.timestamp, coordinates: coords, accuracy: accuracyM,
            });
          }
          void diagnostics.write({
            event: 'location_rejected_distance',
            navigationSessionId: config.navigationSessionId,
            trackingMode,
            distanceM,
            accuracyM,
            sequence,
          }).catch(() => undefined);
          if (!controlDue) return;
        }

        if (!controller.isCurrent(config) || !isLocationAccessCurrent(access)) return;
        if (uploading) {
          await timeBackgroundStage(stages, 'outbox_enqueue', () =>
            enqueueLocationOutbox({
              id: Crypto.randomUUID(),
              groupId: config.groupId,
              navigationSessionId: config.navigationSessionId,
              capturedAt: latest.timestamp,
              coords: {
                ...coords,
                accuracy: accuracyM,
                speed: latest.coords.speed,
                course: latest.coords.heading,
              },
              trackingMode,
              source: 'background_task',
              sequence,
            }),
          );
          void diagnostics.write({
            event: 'location_outbox_enqueued',
            navigationSessionId: config.navigationSessionId,
            trackingMode,
            source: 'background_task',
            sequence,
          }).catch(() => undefined);
          uploadGate = { lastCoords: coords, lastAtMs: uploadAt };
        }
        const progressRow = config.powerMode === 'journey'
          ? liveActivityProgressRow(config.destinationId, { ...progress, etaTargetAtMs: etaSnapshot?.etaTargetAtMs },
            config.accentHex, etaSnapshot?.sampledAtMs ?? latest.timestamp)
          : null;
        const beat: BackgroundBeat = {
          control: controlDue ? { scopeSubgroupId: config.scopeSubgroupId, knownSessionId: config.navigationSessionId ?? null } : undefined,
        };
        if (controlDue) lastControlSyncAt = Date.now();
        void (async () => {
        beat.liveActivity = progressRow ? await liveActivityBeatRow(progressRow) : undefined;
        const upload = await timeBackgroundStage(stages, 'outbox_flush', () => flushLocationOutbox(undefined, config.powerMode === 'allDay' ? false : undefined, beat));
        if (upload.beat) {
          if (upload.beat.control) void reconcileBackgroundNavigation(config.groupId, true, upload.beat.control).catch(() => undefined);
        } else {
          if (progressRow) void updateLiveActivityProgress(config.groupId, progressRow).catch(() => undefined);
          if (beat.control) void reconcileBackgroundNavigation(config.groupId, true).catch(() => undefined);
        }
        flushDueLogBatch();
        if (controller.isCurrent(config) && isLocationAccessCurrent(access)
          && (upload.pendingRefreshes !== undefined || await AsyncStorage.getItem('@hither/pending-location-refresh'))) {
          const { recoverPendingLocationRefreshFromSample } = await import('./backgroundLocationRefresh');
          await recoverPendingLocationRefreshFromSample(config.groupId, {
            timestamp: latest.timestamp, coordinates: coords, accuracy: accuracyM,
          }, upload.pendingRefreshes).catch(() => undefined);
        }
        if (upload.retryScheduled > 0) {
          await diagnostics.write({
            event: 'location_upload_failed',
            navigationSessionId: config.navigationSessionId,
            count: upload.retryScheduled,
            remaining: upload.remaining,
            errorCode: 'retry_scheduled',
            sequence,
          });
        } else if (upload.discarded > 0) {
          await diagnostics.write({
            event: 'location_upload_discarded',
            navigationSessionId: config.navigationSessionId,
            count: upload.discarded,
            remaining: upload.remaining,
            errorCode: 'permanent_reject',
            sequence,
          });
        }
        })().catch(() => undefined);

      } finally {
        finish();
      }
}

let localStateWork = Promise.resolve();
function withLocalState<T>(work: () => Promise<T>): Promise<T> {
  const next = localStateWork.then(work, work);
  localStateWork = next.then(() => undefined, () => undefined);
  return next;
}

// Native batches may contain a brief geofence entry followed by an exit.
// Keep every fix and serialize callbacks so durable arrival writes cannot overlap.
const pendingBatches: { payload: { data?: BackgroundLocationTaskData; error?: unknown }; generation: number; capturedClock: boolean }[] = [];
let processing: Promise<void> | null = null;
export function handleBackgroundLocations(payload: { data?: BackgroundLocationTaskData; error?: unknown }, capturedClock = false): Promise<void> {
  pendingBatches.push({ payload, generation: trackingGeneration, capturedClock });
  if (!processing) processing = (async () => {
    let failure: unknown;
    while (pendingBatches.length) {
      const next = pendingBatches.shift()!;
      if (next.generation !== trackingGeneration) continue;
      if (next.payload.error || !next.payload.data?.locations.length) {
        await withLocalState(() => processBackgroundLocations(next.payload, next.generation, next.capturedClock));
        continue;
      }
      for (const location of [...next.payload.data.locations].sort((a, b) => a.timestamp - b.timestamp)) {
        if (next.generation !== trackingGeneration) break;
        try {
          await withLocalState(() => processBackgroundLocations({ data: { locations: [location] } }, next.generation, next.capturedClock));
        } catch (error) {
          // A failed durable write must not discard the remaining native fixes.
          failure ??= error;
        }
      }
    }
    if (failure) throw failure;
  })().finally(() => { processing = null; });
  return processing;
}
if (!TaskManager.isTaskDefined(BACKGROUND_JOURNEY_TASK)) {
  TaskManager.defineTask<BackgroundLocationTaskData>(BACKGROUND_JOURNEY_TASK, handleBackgroundLocations);
}
observeNativeJourneyLocation(sample => {
  void handleBackgroundLocations({ data: { locations: [sample] } }, true).catch(() => undefined);
});
subscribeLocationAccessChanges(() => {
  if (!isLocationAccessEnabled()) {
    pendingBatches.length = 0;
    void stopBackgroundJourney().catch(() => undefined);
    if (!isLocationAccessPending()) void purgeLocationOutbox().catch(() => undefined);
  }
});


export async function startBackgroundJourney(
  config: BackgroundJourneyConfig,
): Promise<'started' | 'permission_denied' | 'hidden' | 'cancelled'> {
  config = hasActiveBackgroundJourney(config) ? config : backgroundPresenceConfig(config);
  const generation = ++trackingGeneration;
  const access = await captureLocationAccess(config.groupId);
  if (generation !== trackingGeneration) return 'cancelled';
  if (access === undefined && config.sharingEnabled && config.hasMembership !== false) return 'cancelled';
  if (!access || !config.sharingEnabled || config.hasMembership === false) {
    await stopBackgroundJourney();
    return 'hidden';
  }
  if (hasActiveBackgroundJourney(config)) {
    const projection = await readLocalJourneyProjection(config.groupId, config.destinationId).catch(() => null);
    if (generation !== trackingGeneration || !isLocationAccessCurrent(access)) return 'cancelled';
    if (projection?.gathering.journeyPhase === 'en_route'
      && projection.gathering.activeDestinationId === projection.canonicalDestinationId) {
      config = { ...config, journeyEntityVersion: projection.gathering.entityVersion,
        journeyPhaseChangedAtMs: projection.gathering.phaseChangedAt };
    }
  }
  const manualUndo = config.actorId && config.navigationSessionId
    ? await loadBackgroundManualUndo(config.actorId, config.groupId, config.destinationId, config.navigationSessionId)
    : null;
  if (generation !== trackingGeneration) return 'cancelled';
  const effectiveConfig = manualUndo
    ? {
        ...config,
        manualUndoOperationId: manualUndo.operationId ?? config.manualUndoOperationId,
        manualUndoOccurredAt: manualUndo.occurredAt,
        manualUndoSuppressed: manualUndo.suppressed,
      }
    : config;
  const previous = await controller.load();
  if (generation !== trackingGeneration) return 'cancelled';
  if (previous?.navigationSessionId !== effectiveConfig.navigationSessionId || previous?.groupId !== effectiveConfig.groupId
    || previous?.actorId !== effectiveConfig.actorId || previous?.scopeSubgroupId !== effectiveConfig.scopeSubgroupId) {
    uploadGate = { lastCoords: null, lastAtMs: 0 };
    motionState = createMotionState();
    latestSample = null;
    lastLocalProgressSignature = '';
    lastLocalProgressValue = -1;
    lastLocalProgressAt = 0;
    cancelEtaRefresh();
    lastEtaRefreshAt = 0;
  }
  if (!isLocationAccessCurrent(access)) return 'cancelled';
  return controller.start(effectiveConfig);
}

export async function prepareBackgroundJourneyPermissions(allowPrompt = true): Promise<'ready' | 'permission_denied'> {
  const access = await captureLocationAccess();
  if (!access || AppState.currentState !== 'active') return 'permission_denied';
  // iOS requires Always authorization for ordinary background sharing without
  // the activity indicator that extends When In Use authorization.
  const foreground = await Location.getForegroundPermissionsAsync();
  const background = await Location.getBackgroundPermissionsAsync();
  let ready = foreground.status === 'granted' && background.status === 'granted';
  if (!ready && allowPrompt) {
    if (!isLocationAccessCurrent(access) || AppState.currentState !== 'active') return 'permission_denied';
    const allowed = foreground.status === 'granted' || (await Location.requestForegroundPermissionsAsync()).status === 'granted';
    if (!isLocationAccessCurrent(access) || AppState.currentState !== 'active') return 'permission_denied';
    ready = allowed && (background.status === 'granted' || (await Location.requestBackgroundPermissionsAsync()).status === 'granted');
  }
  return ready && isLocationAccessCurrent(access) ? 'ready' : 'permission_denied';
}

export async function stopBackgroundJourney(expected?: BackgroundJourneyConfig): Promise<void> {
  if (expected && !controller.isCurrent(expected)) return;
  ++trackingGeneration;
  uploadGate = { lastCoords: null, lastAtMs: 0 };
  motionState = createMotionState();
  cancelEtaRefresh();
  await controller.stop(expected);
}

export function loadBackgroundJourney(): Promise<BackgroundJourneyConfig | null> {
  return controller.load();
}

async function readBackgroundControl(groupId: string, config: BackgroundJourneyConfig): Promise<BackgroundNavigationControl> {
  if (isBackgroundBeatAvailable()) {
    const { beat } = await syncGroup({ groupId, includeSnapshot: false, beat: { control: {
      scopeSubgroupId: config.scopeSubgroupId, knownSessionId: config.navigationSessionId ?? null } } });
    if (beat?.control) return beat.control;
  }
  return { context: await getBackgroundNavigationContext(groupId, config.scopeSubgroupId), knownSessionId: null, knownSession: null };
}

export function reconcileBackgroundNavigation(groupId: string, fromLocationTask = false,
  supplied?: BackgroundNavigationControl): Promise<void> {
  if (processing && !fromLocationTask) {
    return processing.then(() => reconcileBackgroundNavigation(groupId, false, supplied),
      () => reconcileBackgroundNavigation(groupId, false, supplied));
  }
  if (controlSync) return controlSync;
  controlSync = (async () => {
    const generation = trackingGeneration;
    const access = await captureLocationAccess(groupId);
    if (!access || AppState.currentState !== 'background') return;
    const config = await controller.load();
    if (!config || config.groupId !== groupId) return;
    lastControlSyncAt = Date.now();
    const control = supplied ?? await readBackgroundControl(groupId, config);
    const next = control.context;
    const lookupKnownSession = (sessionId: string) => control.knownSessionId === sessionId ? Promise.resolve(control.knownSession)
      : getNavigationSessionById(groupId, sessionId, config.scopeSubgroupId ?? null);
    if (generation !== trackingGeneration || !isLocationAccessCurrent(access) || !controller.isCurrent(config)) return;
    if (!next.hasMembership || next.actorId !== config.actorId || !next.sharingEnabled) {
      setLocationSharingConsent(false);
      if (!next.sharingEnabled) await AsyncStorage.setItem(LOCATION_SHARING_KEY, 'false');
      await stopBackgroundJourney(config);
      await purgeLocationOutbox();
      return;
    }
    if (!next.session || !next.target) {
      // A missing server session is also possible between local Start ACK and
      // session hydration. Require a newer durable End before retiring it.
      const projection = await readLocalJourneyProjection(groupId, config.destinationId).catch(() => null);
      if (generation !== trackingGeneration || !controller.isCurrent(config) || !isLocationAccessCurrent(access)) return;
      const newerEnd = projection?.gathering.journeyPhase === 'staying'
        && config.journeyEntityVersion != null
        && projection.gathering.entityVersion > config.journeyEntityVersion;
      const unavailableTarget = Boolean((next.session && !next.target
          && (next.session.id === config.navigationSessionId || next.session.requestId === config.navigationSessionId))
        || (projection && (!projection.destination
          || (projection.destination.subgroupId ?? null) !== (config.scopeSubgroupId ?? null))));
      const knownSession = !newerEnd && !unavailableTarget && config.navigationSessionId
        ? await lookupKnownSession(config.navigationSessionId).catch(() => null) : null;
      if (generation !== trackingGeneration || !controller.isCurrent(config) || !isLocationAccessCurrent(access)) return;
      const terminal = knownSession && (knownSession.id === config.navigationSessionId
        || knownSession.requestId === config.navigationSessionId) && knownSession.status !== 'active';
      if (!newerEnd && !terminal && !unavailableTarget) return;
      if (config.powerMode === 'journey') {
        await liveActivity.endAllGroupActivities();
        if (canContinueBackgroundSharing(config, access)) await startBackgroundJourney(backgroundPresenceConfig(config));
      }
      return;
    }
    const matchesCurrent = next.session.id === config.navigationSessionId
      || next.session.requestId === config.navigationSessionId;
    if (config.powerMode === 'journey' && !matchesCurrent && config.navigationSessionId) {
      // A stale active session for the previous destination must not overwrite
      // a newer locally committed Start while its session is still hydrating.
      const knownCurrent = await lookupKnownSession(config.navigationSessionId).catch(() => null);
      if (generation !== trackingGeneration || !controller.isCurrent(config) || !isLocationAccessCurrent(access)) return;
      if (!knownCurrent || knownCurrent.status === 'active'
        || (knownCurrent.id !== config.navigationSessionId && knownCurrent.requestId !== config.navigationSessionId)) return;
    }
    if (next.session.id === config.navigationSessionId) {
      if (!next.navigationMemberIds || !next.arrivedMemberIds) return;
      const { session, navigationMemberIds, arrivedMemberIds: remoteMemberIds } = next;
      await withLocalState(async () => {
        if (generation !== trackingGeneration || !controller.isCurrent(config) || !isLocationAccessCurrent(access)) return;
        const current = await controller.load();
        if (!current || generation !== trackingGeneration || !controller.isCurrent(config) || !controller.isCurrent(current)
          || !isLocationAccessCurrent(access) || current.actorId !== config.actorId
          || current.groupId !== config.groupId || current.navigationSessionId !== config.navigationSessionId
          || current.destinationId !== config.destinationId || current.scopeSubgroupId !== config.scopeSubgroupId) return;
        const operations = await getCoreOperationOutbox().listByGroup(groupId);
        if (generation !== trackingGeneration || !controller.isCurrent(config) || !isLocationAccessCurrent(access)) return;
        const correctionsByMember = new Map<string, EffectiveArrival>();
        for (const row of [...(current.arrivalCorrections ?? []), ...(next.arrivalCorrections ?? [])]) {
          const key = JSON.stringify([row.sessionId, row.destinationId, row.userId]);
          const previous = correctionsByMember.get(key);
          if (!previous?.updatedAt || (row.updatedAt
            && serverTimestampMs(row.updatedAt) > serverTimestampMs(previous.updatedAt))) correctionsByMember.set(key, row);
        }
        const arrivalCorrections = [...correctionsByMember.values()];
        const remoteArrivals = remoteMemberIds.map(userId => ({
          id: userId, groupId, destinationId: current.destinationId, userId,
          arrivedAt: null, source: 'manual' as const, markedBy: userId, navigationSessionId: session.id,
        }));
        const arrivedMemberIds = projectArrivals(remoteArrivals, operations, next.actorId,
          session.id, false, arrivalCorrections).map(row => row.userId);
        const undo = await loadBackgroundManualUndo(next.actorId, groupId, current.destinationId, session.id);
        if (undo?.suppressed) {
          const actorIndex = arrivedMemberIds.indexOf(next.actorId);
          if (actorIndex >= 0) arrivedMemberIds.splice(actorIndex, 1);
        }
        if (generation !== trackingGeneration || !controller.isCurrent(config) || !isLocationAccessCurrent(access)) return;
        const event = personalArrivalEvent(remoteArrivals, operations, next.actorId, current.destinationId,
          session.id, arrivalCorrections);
        const personalArrived = projectPersonalArrivals(remoteArrivals, operations, next.actorId,
          session.id, arrivalCorrections).some(row => row.userId === next.actorId);
        const newerPersonalCorrection = event?.correctionAtMs != null
          && (current.personalArrivalCorrectionAtMs == null || event.correctionAtMs > current.personalArrivalCorrectionAtMs);
        const memberArrived = current.memberIds?.map(id => arrivedMemberIds.includes(id));
        const stored = await controller.update(current, { ...current,
          sequence: current.sequence + 1,
          ...(newerPersonalCorrection ? { personalArrived, personalArrivalCorrectionAtMs: event.correctionAtMs,
            personalArrivalAtMs: undefined, personalArrivalSequence: undefined } : {}),
          navigationMemberIds, arrivedMemberIds, leaderId: next.leaderId, memberArrived, arrivalCorrections,
        });
        if (!stored || !controller.isCurrent(config) || !isLocationAccessCurrent(access)) return;
        if (current.requiresLeaderCompletion) {
          const complete = navigationMemberIds.length > 0
            && navigationMemberIds.every(id => arrivedMemberIds.includes(id));
          if (complete) await liveActivity.completeGroupActivity(session.id, current.destinationId);
          return;
        }
        const completion = await enqueueJourneyCompletion({
          groupId, destinationId: current.destinationId, navigationSessionId: session.id,
          actorId: next.actorId, scopeSubgroupId: current.scopeSubgroupId, leaderId: next.leaderId,
          navigationMemberIds, arrivedMemberIds,
          isCurrent: () => controller.isCurrent(config) && isLocationAccessCurrent(access),
        });
        if (completion && completion.status !== 'conflict'
          && controller.isCurrent(config) && isLocationAccessCurrent(access)) {
          await liveActivity.completeGroupActivity(session.id, current.destinationId);
          if (canContinueBackgroundSharing(current, access)) await startBackgroundJourney(backgroundPresenceConfig(current));
        }
      });
      return;
    }
    const target = next.target;
    const initialDistanceM = uploadGate.lastCoords ? distanceMeters(uploadGate.lastCoords, target.coordinates) : 0;
    await startBackgroundJourney({ ...backgroundPresenceConfig(config), target,
      scopeSubgroupId: target.subgroupId ?? config.scopeSubgroupId ?? null,
      destinationId: target.id, destination: target.coordinates,
      navigationSessionId: next.session.id, sessionExpiresAt: next.session.expiresAt,
      gatheringTitle: target.title, powerMode: 'journey', teamNavigationActive: true,
      requiresLeaderCompletion: true,
      navigationMemberIds: next.navigationMemberIds, arrivedMemberIds: next.arrivedMemberIds, arrivalCorrections: next.arrivalCorrections,
      leaderId: next.leaderId,
      arrivalRadiusMeters: next.session.destination.arrivalRadiusMeters, initialDistanceM,
      distanceSource: 'fallback', memberArrived: config.memberIds?.map(() => false) });
    await liveActivity.observeExistingActivities();
  })().finally(() => { controlSync = null; });
  return controlSync;
}
