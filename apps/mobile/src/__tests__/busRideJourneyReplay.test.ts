import React from 'react';
import type { Coordinates, Destination, MemberLocation } from '../types';
import type { TravelMode } from '../utils/geo';
import type { DistanceSource } from '../utils/journeyProgress';
import type { PersonalProgressSurfaces } from '../screens/MapScreen/hooks/usePersonalProgressSurfaces';
import type { MapJourneyBaselineInput, MapJourneyPresentation } from '../screens/MapScreen/MapJourneyProgressResources';
import type { MapBackgroundLocationInput } from '../screens/MapScreen/MapBackgroundLocationResource';
import { BUS_RIDE_DESTINATION, BUS_RIDE_TRACE, busRideTimestamp } from './fixtures/busRideTrace';

const mockAppState = { currentState: 'active' };
const mockStore = new Map<string, string>();
const mockAsyncStorage = {
  getItem: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItem: jest.fn(async (key: string, value: string) => { mockStore.set(key, value); }),
  removeItem: jest.fn(async (key: string) => { mockStore.delete(key); }),
};
const mockLiveActivity = { updateAllGroupActivities: jest.fn(async (_state: Record<string, unknown>) => undefined) };
const mockMaps = {
  getTravelETA: jest.fn(async (_id: string, _from: Coordinates, _to: Coordinates, _mode: TravelMode): Promise<number | null> => null),
  cancelTravelETA: jest.fn(async (_id: string) => undefined),
};
let mockTaskCallback: ((payload: unknown) => Promise<void>) | undefined;

jest.mock('react-native', () => ({ AppState: mockAppState, Platform: { OS: 'ios' }, Alert: { alert: jest.fn() } }));
jest.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: (name: string) => (name === 'HitherMaps' ? mockMaps : null),
}));
jest.mock('@react-native-async-storage/async-storage', () => ({ __esModule: true, default: mockAsyncStorage }));
jest.mock('expo-location', () => ({
  getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getBackgroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestBackgroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  hasStartedLocationUpdatesAsync: jest.fn(async () => false),
  startLocationUpdatesAsync: jest.fn(async () => undefined),
  stopLocationUpdatesAsync: jest.fn(async () => undefined),
}));
jest.mock('expo-task-manager', () => ({
  isTaskDefined: jest.fn(() => false),
  defineTask: jest.fn((_name: string, handler: (payload: unknown) => Promise<void>) => { mockTaskCallback = handler; }),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'replay-event') }));
jest.mock('../native', () => ({ liveActivity: mockLiveActivity }));
jest.mock('../api/services/LiveActivityService', () => ({ liveActivityProgressRow: jest.fn(() => null),
  liveActivityBeatRow: jest.fn(async () => undefined), updateLiveActivityProgress: jest.fn(async () => undefined) }));
jest.mock('../api/services/GroupSyncService', () => ({ isBackgroundBeatAvailable: () => false }));
jest.mock('../state/groupSync', () => ({ syncGroup: jest.fn() }));
jest.mock('../api/services/NavigationService', () => ({
  getNavigationSessionById: jest.fn(async () => null),
  getBackgroundNavigationContext: jest.fn(async () => { throw new Error('offline'); }),
}));
jest.mock('../api/services/GatheringWorkflowService', () => ({ fetchDestinationArrivals: jest.fn(async () => []) }));
jest.mock('../state/journeyNotifications', () => ({ notifyJourneyApproach: jest.fn(async () => undefined) }));
jest.mock('../state/journeyFootprints', () => ({ recordFootprint: jest.fn(async () => undefined) }));
jest.mock('../state/diagnostics', () => ({ diagnostics: { write: jest.fn(async () => undefined) } }));
jest.mock('../state/locationOutbox', () => ({
  enqueueLocationOutbox: jest.fn(async () => undefined),
  flushLocationOutbox: jest.fn(async () => ({ sent: 0, retryScheduled: 0, discarded: 0, remaining: 0 })),
  purgeLocationOutbox: jest.fn(async () => undefined),
}));
jest.mock('../state/backgroundLocationRefresh', () => ({
  recoverPendingLocationRefreshFromSample: jest.fn(async () => undefined),
  rememberPendingLocationPermission: jest.fn(async () => undefined),
}));
jest.mock('../state/coreDataSync', () => ({
  readLocalJourneyProjection: jest.fn(async () => null),
  getCoreOperationOutbox: () => ({ listByGroup: async () => [], pendingGroupIds: async () => [] }),
  flushCoreOperationOutbox: jest.fn(async () => undefined),
}));
jest.mock('../state/arrivalSync', () => ({
  ...jest.requireActual('../state/arrivalSync'),
  enqueueAutomaticArrival: jest.fn(async (input: { actorId: string; sampledAtMs: number }) => ({
    status: 'pending', createdAt: input.sampledAtMs,
    payload: { ...input, userId: input.actorId, source: 'automatic',
      occurredAt: new Date(input.sampledAtMs).toISOString(), arrivedAt: new Date(input.sampledAtMs).toISOString() },
  })),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { act, create } = require('react-test-renderer') as typeof import('react-test-renderer');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { distanceMeters } = require('../utils/geo') as typeof import('../utils/geo');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { setLocationAccessContext } = require('../state/locationPrivacy') as typeof import('../state/locationPrivacy');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useMountEffect } = require('../hooks/useMountEffect') as typeof import('../hooks/useMountEffect');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { usePersonalProgressSurfaces } = require('../screens/MapScreen/hooks/usePersonalProgressSurfaces') as
  typeof import('../screens/MapScreen/hooks/usePersonalProgressSurfaces');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { MapJourneyBaselineResource, MapJourneyStickyResource, useMapJourneyProgressPublication } =
  require('../screens/MapScreen/MapJourneyProgressResources') as typeof import('../screens/MapScreen/MapJourneyProgressResources');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { MapBackgroundLocationResource } = require('../screens/MapScreen/MapBackgroundLocationResource') as
  typeof import('../screens/MapScreen/MapBackgroundLocationResource');

const ARRIVAL_RADIUS_M = 50;
const TARGET: Destination = { id: 'stop-1', title: 'Office', coordinates: BUS_RIDE_DESTINATION, order: 0, day: 1 };
const SELF: MemberLocation = { userId: 'self', name: 'Self', role: 'follower', status: 'active' };
const MEMBERS = [SELF];
const USER = { id: SELF.userId };
const NO_ARRIVALS: { destinationId: string; userId: string }[] = [];
let session = { session: { id: 'session-1' } };
const GROUP_STATE = { group: {}, subgroups: [] };
const SCOPE = 'self:group-1';
const resolveSession = () => session.session.id;
const ignore = () => undefined;
const ACCENT = { accent: '#F5B142' };
const MEMBERSHIP = { group: { name: 'Team' } };

const fixes = BUS_RIDE_TRACE.map(([time, latitude, longitude]) => ({ time, at: busRideTimestamp(time), coords: { latitude, longitude } }));
const arrivalAt = fixes[fixes.length - 1].at;
const travelled = fixes.map((_, index) => fixes.slice(1, index + 1)
  .reduce((sum, fix, step) => sum + distanceMeters(fixes[step].coords, fix.coords), 0));
const pathM = travelled[travelled.length - 1] + distanceMeters(fixes[fixes.length - 1].coords, BUS_RIDE_DESTINATION);
const pathTruth = (index: number) => travelled[index] / pathM;
const remainingSeconds = (index: number) => (arrivalAt - fixes[index].at) / 1000;
/** MapKit's answer from a fix: the real remaining time with a ±8% error. */
const mapKitEtaSeconds = (index: number) => remainingSeconds(index) * [0.92, 1, 1.08][index % 3];
const DEPARTURE_TRANSIT_ETA_S = 50 * 60;

function SurfaceRecorder({ onMount }: { onMount: () => void }) {
  useMountEffect(onMount);
  return null;
}

type Frame = {
  index: number;
  appState: 'active' | 'background';
  travelMode: TravelMode;
  selfRoute: { distanceMeters: number; expectedTravelTimeSeconds: number } | null;
  selfRouteGeneration: number;
  etaSample: { seconds: number; from: Coordinates } | null;
};

let foreground: PersonalProgressSurfaces | undefined;

function Harness({ frame }: { frame: Frame }) {
  const fix = fixes[frame.index];
  const publish = useMapJourneyProgressPublication();
  const initialJourneyRef = React.useRef<{ key: string; distanceM: number; source: DistanceSource; startCoords: Coordinates } | null>(null);
  const lastRouteDistanceRef = React.useRef<number | undefined>(undefined);
  const departedStartRef = React.useRef(false);
  const presentationStickyRef = React.useRef<MapJourneyBaselineInput['presentationStickyRef']['current']>(
    { key: null, progressMax: null, distanceM: null, etaSeconds: null, progress: null });
  const [initialDistanceM, setInitialDistanceM] = React.useState<number>();
  const [distanceSource, setDistanceSource] = React.useState<DistanceSource>();
  const [progressDepartedStart, setProgressDepartedStart] = React.useState(false);
  const [journeyStartCoords, setJourneyStartCoords] = React.useState<Coordinates | null>(null);
  const [lastRouteDistanceM, setLastRouteDistanceM] = React.useState<number>();
  const [progressMaxSticky, setProgressMaxSticky] = React.useState<number | null>(null);
  const [lastValidPresentation, setLastValidPresentation] = React.useState<MapJourneyPresentation>(
    { distanceM: null, etaSeconds: null, progress: null, travelMode: frame.travelMode });
  const backgroundEtaRef = React.useRef<MapBackgroundLocationInput['backgroundEtaRef']['current']>({});
  const backgroundStartedKeyRef = React.useRef<string | null>(null);
  const backgroundPermissionAttemptedRef = React.useRef<string | null>(null);
  const backgroundPermissionDeniedRef = React.useRef<string | null>(null);
  const backgroundPermissionPrepareInFlightRef = React.useRef<string | null>(null);
  const backgroundJourneyWantedRef = React.useRef<string | null>(SCOPE);

  const baselineInput: MapJourneyBaselineInput = {
    journeyActive: true, groupId: 'group-1', navTarget: TARGET, initialJourneyRef, lastRouteDistanceRef, departedStartRef,
    presentationStickyRef, setInitialDistanceM, setDistanceSource, setProgressDepartedStart, setJourneyStartCoords,
    setLastRouteDistanceM, setProgressMaxSticky, setLastValidPresentation, travelMode: frame.travelMode,
    navigationSessionState: session, state: GROUP_STATE, deviceCoords: fix.coords, selfRoute: frame.selfRoute,
    deviceAccuracyM: 8, selfRouteGeneration: frame.selfRouteGeneration,
  };
  const surfaces = usePersonalProgressSurfaces({
    resetKey: `group-1:stop-1:${session.session.id}`, deviceCoords: fix.coords, sampledAtMs: fix.at,
    targetCoords: TARGET.coordinates, initialDistanceM, startCoords: journeyStartCoords,
    hasDepartedStart: progressDepartedStart, travelMode: frame.travelMode,
    routeEtaSeconds: frame.selfRoute?.expectedTravelTimeSeconds ?? frame.etaSample?.seconds,
    etaAnchorGps: frame.selfRoute ? undefined : frame.etaSample?.from,
    routeDistanceM: frame.selfRoute?.distanceMeters, distanceSource: distanceSource ?? null, lastRouteDistanceM,
    previousProgressMax: progressMaxSticky, lastValidDistanceM: lastValidPresentation.distanceM,
    lastValidEtaSeconds: lastValidPresentation.etaSeconds, lastValidEtaTravelMode: lastValidPresentation.travelMode,
    lastValidProgress: lastValidPresentation.progress, routeResultGeneration: frame.selfRouteGeneration,
    arrivalRadiusM: ARRIVAL_RADIUS_M, sampleAgeMs: 0,
  });
  const surfaceKey = JSON.stringify([frame.index, frame.appState, frame.travelMode,
    surfaces.personalProgress.etaToPinSeconds, surfaces.gatheringCard.progress, surfaces.gatheringCard.distanceMeters]);
  const recordSurface = () => {
    foreground = surfaces;
    backgroundEtaRef.current = { etaToPinSeconds: surfaces.personalProgress.etaToPinSeconds ?? undefined,
      etaTargetAtMs: surfaces.liveActivityPayload.etaTargetAtMs, etaSampledAtMs: surfaces.liveActivityPayload.etaSampledAtMs,
      lastEtaDistanceM: surfaces.gatheringCard.distanceMeters ?? undefined, personalArrived: false };
  };

  const background: MapBackgroundLocationInput = {
    backgroundSharingScope: SCOPE, groupId: 'group-1', backgroundStartedKeyRef, backgroundPermissionAttemptedRef,
    setBackgroundPermissionsPreparedFor: ignore, appState: frame.appState, backgroundPermissionDeniedRef, sharingEnabled: true,
    backgroundPermissionsPreparedFor: SCOPE, backgroundPermissionPrepareInFlightRef, effectiveNavigationActive: true, language: 'zh',
    backgroundJourneyWantedRef, navTarget: TARGET, myScopeId: undefined, deviceCoords: fix.coords,
    resolveCurrentNavigationSessionId: resolveSession, pendingLeaderTargetId: null, highAccuracy: false,
    travelMode: frame.travelMode, localArrivalRadiusM: ARRIVAL_RADIUS_M, canEditItinerary: false, members: MEMBERS,
    sessionEligibleMembers: MEMBERS, initialJourneyRef, user: USER,
    activeDestinationArrivals: NO_ARRIVALS, state: GROUP_STATE, lastValidPresentation, lastRouteDistanceM, colors: ACCENT,
    membership: MEMBERSHIP, journeyStartCoords, progressDepartedStart, progressMaxSticky, backgroundEtaRef,
    selfRoute: frame.selfRoute, mapFocused: true, preferencesReady: true, localNavigationSessionId: null, journeyActive: true,
    navigationSessionId: session.session.id, hasNavigationSession: true, navigationStoppedLocally: false,
    showLocationPermissionAlert: ignore,
  };
  return React.createElement(React.Fragment, null,
    React.createElement(SurfaceRecorder, { key: surfaceKey, onMount: recordSurface }),
    React.createElement(MapJourneyBaselineResource, { input: baselineInput, publishBaseline: publish }),
    React.createElement(MapJourneyStickyResource, { input: { journeyActive: true, navTarget: TARGET, groupId: 'group-1',
      navigationSessionState: session, state: GROUP_STATE, presentationStickyRef, personalProgress: surfaces.personalProgress,
      setProgressMaxSticky, lastValidPresentation, travelMode: frame.travelMode, setLastValidPresentation },
    baselineInput, publishBaseline: publish }),
    React.createElement(MapBackgroundLocationResource, { ...background, baselineInput, publishBaseline: publish }));
}

type Row = { time: string; surface: 'app' | 'live'; truth: number; progress: number; remainingMin: number; etaMin: number };

async function settle() {
  for (let turn = 0; turn < 8; turn += 1) await new Promise(resolve => setImmediate(resolve));
}

/** Departure in the app, lock screen until 08:05, a reopen that brings a drive route, lock screen, reopen at 08:13. */
async function replayBusRide(sessionId: string): Promise<{ rows: Row[]; liveUpdates: number; backgroundFixes: number }> {
  let clock = fixes[0].at;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  mockStore.clear();
  mockLiveActivity.updateAllGroupActivities.mockClear();
  setLocationAccessContext('group-1', true, true);
  session = { session: { id: sessionId } };
  const rows: Row[] = [];
  const record = (index: number, surface: Row['surface'], progress: number, etaSeconds: number) => rows.push({
    time: fixes[index].time, surface, truth: Math.round(pathTruth(index) * 100), progress: Math.round(progress * 100),
    remainingMin: Number((remainingSeconds(index) / 60).toFixed(1)), etaMin: Number((etaSeconds / 60).toFixed(1)),
  });
  const route = (index: number) => ({ distanceMeters: pathM - travelled[index], expectedTravelTimeSeconds: mapKitEtaSeconds(index) });
  let tree: ReturnType<typeof create> | undefined;
  const show = async (frame: Frame, at: number) => {
    clock = at;
    mockAppState.currentState = frame.appState;
    await act(async () => {
      if (tree) tree.update(React.createElement(Harness, { frame }));
      else tree = create(React.createElement(Harness, { frame }));
    });
    await act(settle);
  };
  const openApp = async (frame: Frame, backgroundAt: string) => {
    await show(frame, fixes[frame.index].at);
    record(frame.index, 'app', foreground!.gatheringCard.progress!, foreground!.gatheringCard.etaSeconds!);
    await show({ ...frame, appState: 'background' }, busRideTimestamp(backgroundAt));
  };

  let backgroundFixes = 0;
  await openApp({ index: 0, appState: 'active', travelMode: 'transit', selfRoute: null, selfRouteGeneration: 0,
    etaSample: { seconds: DEPARTURE_TRANSIT_ETA_S, from: fixes[0].coords } }, '07:54:12');
  for (const [index, fix] of fixes.entries()) {
    if (index === 0) continue;
    if (fix.time === '08:05:11' || fix.time === '08:13:45') {
      await openApp({ index, appState: 'active', travelMode: 'drive', selfRoute: route(index),
        selfRouteGeneration: fix.time === '08:05:11' ? 1 : 2, etaSample: null }, fix.time === '08:05:11' ? '08:05:49' : '08:14:02');
      continue;
    }
    clock = fix.at;
    backgroundFixes += 1;
    await mockTaskCallback!({ data: { locations: [{ timestamp: fix.at,
      coords: { ...fix.coords, accuracy: 8, altitude: null, altitudeAccuracy: null, heading: null, speed: 6 } }] } });
    await settle();
    const live = mockLiveActivity.updateAllGroupActivities.mock.calls.at(-1)![0] as { progress: number; etaSeconds: number };
    record(index, 'live', live.progress, live.etaSeconds);
  }
  await act(async () => tree?.unmount());
  jest.restoreAllMocks();
  if (process.env.BUS_REPLAY_TABLE) console.table(rows);
  return { rows, liveUpdates: mockLiveActivity.updateAllGroupActivities.mock.calls.length, backgroundFixes };
}

function expectProgressOnRiddenPath(rows: Row[]) {
  for (const row of rows) {
    expect({ time: row.time, gap: Math.abs(row.progress - row.truth) <= 10 }).toEqual({ time: row.time, gap: true });
  }
  const reopened = rows.findIndex(row => row.time === '08:13:45');
  expect(Math.abs(rows[reopened].progress - rows[reopened - 1].progress)).toBeLessThanOrEqual(5);
}

it('tracks the ridden path and MapKit ETA on the lock screen and in the app across reopen and a route upgrade', async () => {
  mockMaps.getTravelETA.mockImplementation(async (_id, from) => {
    const index = fixes.findIndex(fix => fix.coords.latitude === from.latitude && fix.coords.longitude === from.longitude);
    return index < 0 ? null : mapKitEtaSeconds(index);
  });
  const { rows } = await replayBusRide('session-mapkit');

  expectProgressOnRiddenPath(rows);
  // The first background fix asks MapKit; every later surface scales a fresh answer.
  const refreshed = rows.filter(row => row.time >= '07:55:35');
  for (const row of refreshed) {
    const band = Math.max(3.5, row.remainingMin * 0.3);
    expect({ time: row.time, withinBand: Math.abs(row.etaMin - row.remainingMin) <= band })
      .toEqual({ time: row.time, withinBand: true });
  }
  const meanErrorMin = refreshed.reduce((sum, row) => sum + Math.abs(row.etaMin - row.remainingMin), 0) / refreshed.length;
  expect(meanErrorMin).toBeLessThanOrEqual(2);
  const reopened = rows.findIndex(row => row.time === '08:13:45');
  expect(Math.abs(rows[reopened].etaMin - rows[reopened - 1].etaMin)).toBeLessThanOrEqual(3);
});

it('keeps lock-screen progress on the ridden path when background MapKit requests fail', async () => {
  mockMaps.getTravelETA.mockImplementation(async () => { throw new Error('throttled'); });
  const { rows, liveUpdates, backgroundFixes } = await replayBusRide('session-offline');

  expectProgressOnRiddenPath(rows);
  expect(mockMaps.getTravelETA).toHaveBeenCalled();
  expect(liveUpdates).toBe(backgroundFixes);
});

it('limits background MapKit refreshes to once a minute and cancels an in-flight request when the journey stops', async () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { startBackgroundJourney, stopBackgroundJourney } = require('../state/backgroundJourney') as typeof import('../state/backgroundJourney');
  let clock = fixes[0].at;
  jest.spyOn(Date, 'now').mockImplementation(() => clock);
  mockAppState.currentState = 'background';
  mockStore.clear();
  mockMaps.getTravelETA.mockReset();
  mockMaps.cancelTravelETA.mockClear();
  setLocationAccessContext('group-1', true, true);

  const pending: { id: string; resolve: (seconds: number | null) => void }[] = [];
  mockMaps.getTravelETA.mockImplementation((id: string) => new Promise(resolve => {
    pending.push({ id, resolve });
  }));

  await startBackgroundJourney({
    groupId: 'group-1', actorId: SELF.userId, navigationSessionId: 'session-cadence',
    destinationId: TARGET.id, destination: TARGET.coordinates, target: TARGET,
    arrivalRadiusMeters: ARRIVAL_RADIUS_M, initialDistanceM: pathM, distanceSource: 'fallback',
    sequence: 0, travelMode: 'transit', sharingEnabled: true, hasMembership: true,
    powerMode: 'journey', teamNavigationActive: true, appState: 'background', permissionsPrepared: true,
    etaToPinSeconds: DEPARTURE_TRANSIT_ETA_S,
    routeAnchorGps: fixes[0].coords, routeAnchorRemainingM: pathM, etaAnchorAtMs: fixes[0].at,
    language: 'zh',
  });

  // 30s after departure: below 60s interval -> no refresh yet.
  clock = fixes[0].at + 30_000;
  await mockTaskCallback!({ data: { locations: [{ timestamp: clock, coords: { ...fixes[4].coords, accuracy: 8 } }] } });
  await settle();
  expect(mockMaps.getTravelETA).toHaveBeenCalledTimes(0);

  // 65s after departure and moved > 150m -> first refresh starts.
  clock = fixes[0].at + 65_000;
  await mockTaskCallback!({ data: { locations: [{ timestamp: clock, coords: { ...fixes[5].coords, accuracy: 8 } }] } });
  await settle();
  expect(mockMaps.getTravelETA).toHaveBeenCalledTimes(1);

  // Another fix 20s later while first refresh is in flight -> still only 1 request.
  clock = fixes[0].at + 85_000;
  await mockTaskCallback!({ data: { locations: [{ timestamp: clock, coords: { ...fixes[6].coords, accuracy: 8 } }] } });
  await settle();
  expect(mockMaps.getTravelETA).toHaveBeenCalledTimes(1);

  // Stop the journey while the request is in flight: cancels native request and drops late answer.
  await stopBackgroundJourney();
  expect(mockMaps.cancelTravelETA).toHaveBeenCalledWith(pending[0].id);
  const keysAfterStop = [...mockStore.keys()];
  pending[0].resolve(600);
  await settle();
  expect([...mockStore.keys()]).toEqual(keysAfterStop);
  jest.restoreAllMocks();
});
