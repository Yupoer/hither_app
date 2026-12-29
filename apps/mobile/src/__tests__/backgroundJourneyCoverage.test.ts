const mockAppState = { currentState: 'background' as string };
const store = new Map<string, string>();
const forward = (fn: (...args: any[]) => any) => (...args: any[]) => fn(...args);
const mockExpoLocation = {
  getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getBackgroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestBackgroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
};
const mockLocationAdapter = {
  requestForegroundPermissionsAsync: forward(mockExpoLocation.requestForegroundPermissionsAsync),
  requestBackgroundPermissionsAsync: forward(mockExpoLocation.requestBackgroundPermissionsAsync),
  hasStartedLocationUpdatesAsync: jest.fn(async () => false),
  startLocationUpdatesAsync: jest.fn(async () => undefined),
  stopLocationUpdatesAsync: jest.fn(async () => undefined),
};
const mockCaptureAccess = jest.fn();
const mockIsAccessCurrent = jest.fn();
const mockSubscribeAccess = jest.fn(() => jest.fn());
const mockTaskManager = {
  isTaskDefined: jest.fn((_name?: string) => false),
  defineTask: jest.fn((_name?: string, _handler?: (payload: unknown) => Promise<void>) => undefined),
};
const mockArrival = jest.fn();
function savedArrival(
  input: Parameters<typeof import('../state/arrivalSync').enqueueArrival>[0],
  status: import('../types/coreData').CoreOperationStatus = 'pending',
): import('../types/coreData').CoreOperation {
  const occurredAt = input.occurredAt ?? new Date().toISOString();
  const createdAt = Date.parse(occurredAt);
  return {
    id: 'saved-arrival', actorId: input.actorId, groupId: input.groupId,
    entityType: 'itinerary', entityId: input.destination.id, entityVersion: 1,
    operationType: 'record_arrival', status, sequence: 1,
    createdAt, updatedAt: createdAt, nextAttemptAt: createdAt, attempts: 0, conflictResult: null,
    payload: { actorId: input.actorId, userId: input.userId, destination: input.destination,
      navigationSessionId: input.navigationSessionId ?? null, occurredAt,
      arrivedAt: input.arrivedAt, completeSolo: input.completeSolo },
  };
}
const mockListByGroup = jest.fn(async (): Promise<any[]> => []);
const mockJourneyProjection = jest.fn(async (): Promise<any> => null);
const mockFlushCore = jest.fn(async () => undefined);
const mockComplete = jest.fn(async (...args: any[]): Promise<any> =>
  args[0].isCurrent() ? { status: 'pending', id: 'complete-1' } : null);
const mockEnqueueLocation = jest.fn(async () => undefined);
const mockFlushLocation = jest.fn(async (): Promise<any> => ({ retryScheduled: 0, discarded: 0, remaining: 0 }));
const mockPurgeLocation = jest.fn(async () => undefined);
const mockNotifyApproach = jest.fn(async () => undefined);
const mockUpdateLiveActivity = jest.fn(async (..._args: unknown[]) => undefined);
const mockBeatAvailable = { current: false };
const mockSyncGroup = jest.fn(async (..._args: unknown[]): Promise<any> => ({ beat: null }));
const mockPendingCoreGroups = jest.fn(async (): Promise<string[]> => []);
const mockLiveActivity = {
  updateAllGroupActivities: jest.fn(async () => undefined),
  completeGroupActivity: jest.fn(async (_sessionId: string, _destinationId: string) => undefined),
  endAllGroupActivities: jest.fn(async () => undefined),
  observeExistingActivities: jest.fn(async () => undefined),
};
const mockKnownSession = jest.fn(async (): Promise<any> => null);
const mockNavigationContext = jest.fn(async (..._args: unknown[]): Promise<any> => ({
  actorId: 'actor-1',
  hasMembership: true,
  sharingEnabled: true,
  session: null,
  target: null,
}));
const mockDiagnostics = { write: jest.fn(async () => undefined) };
const mockSetConsent = jest.fn();
const mockTaskCallback: { current?: (payload: unknown) => Promise<void> } = {};
const mockRecoverRefreshSample = jest.fn(async (..._args: unknown[]) => undefined);

jest.mock('react-native', () => ({ AppState: mockAppState, Platform: { OS: 'ios' } }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => store.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => { store.set(key, value); }),
    removeItem: jest.fn(async (key: string) => { store.delete(key); }),
  },
}));
jest.mock('expo-location', () => mockExpoLocation);
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'background-location-id') }));
jest.mock('expo-modules-core', () => ({ requireOptionalNativeModule: jest.fn(() => null) }));
jest.mock('expo-task-manager', () => ({
  isTaskDefined: forward(mockTaskManager.isTaskDefined),
  defineTask: (name: string, handler: (payload: unknown) => Promise<void>) => {
    mockTaskCallback.current = handler;
    mockTaskManager.defineTask(name, handler);
  },
}));
jest.mock('../native/backgroundLocation', () => ({
  backgroundLocationAdapter: mockLocationAdapter,
  observeNativeJourneyLocation: jest.fn(),
}));
jest.mock('../state/locationPrivacy', () => ({
  LOCATION_SHARING_KEY: 'pref.sharingEnabled',
  captureLocationAccess: forward(mockCaptureAccess),
  isLocationAccessCurrent: forward(mockIsAccessCurrent),
  isLocationAccessEnabled: jest.fn(() => true),
  isLocationAccessPending: () => false,
  subscribeLocationAccessChanges: forward(mockSubscribeAccess),
  setLocationSharingConsent: forward(mockSetConsent),
}));
jest.mock('../state/arrivalSync', () => ({
  ...jest.requireActual('../state/arrivalSync'),
  enqueueAutomaticArrival: (input: any) => mockArrival({ ...input, userId: input.actorId, source: 'automatic',
    occurredAt: new Date(input.sampledAtMs).toISOString(), arrivedAt: new Date(input.sampledAtMs).toISOString(), completeSolo: false }),
}));
jest.mock('../state/coreDataSync', () => ({
  readLocalJourneyProjection: forward(mockJourneyProjection),
  getCoreOperationOutbox: () => ({ listByGroup: forward(mockListByGroup), pendingGroupIds: forward(mockPendingCoreGroups) }),
  flushCoreOperationOutbox: forward(mockFlushCore),
  enqueueDestinationComplete: forward(mockComplete),
}));
jest.mock('../state/journeyNotifications', () => ({ notifyJourneyApproach: forward(mockNotifyApproach) }));
jest.mock('../api/services/LiveActivityService', () => ({
  liveActivityProgressRow: (destinationId: string, state: { distanceMeters: number | null; progress: number | null }) =>
    state.distanceMeters == null || state.progress == null ? null : { destinationId, currentDistanceM: state.distanceMeters },
  liveActivityBeatRow: async (row: object) => ({ ...row, deviceId: 'device-1' }),
  updateLiveActivityProgress: forward(mockUpdateLiveActivity),
}));
jest.mock('../api/services/GroupSyncService', () => ({ isBackgroundBeatAvailable: () => mockBeatAvailable.current }));
jest.mock('../state/groupSync', () => ({ syncGroup: forward(mockSyncGroup) }));
jest.mock('../api/services/NavigationService', () => ({
  getNavigationSessionById: forward(mockKnownSession),
  getBackgroundNavigationContext: forward(mockNavigationContext),
}));
jest.mock('../native', () => ({ liveActivity: mockLiveActivity }));
jest.mock('../state/diagnostics', () => ({ diagnostics: mockDiagnostics }));
jest.mock('../state/locationOutbox', () => ({
  enqueueLocationOutbox: forward(mockEnqueueLocation),
  flushLocationOutbox: forward(mockFlushLocation),
  purgeLocationOutbox: forward(mockPurgeLocation),
}));
jest.mock('../state/backgroundLocationRefresh', () => ({
  recoverPendingLocationRefreshFromSample: forward(mockRecoverRefreshSample),
}));

const {
  handleBackgroundLocations,
  loadBackgroundManualUndo,
  loadBackgroundJourney,
  prepareBackgroundJourneyPermissions,
  reconcileBackgroundNavigation,
  rememberBackgroundManualUndo,
  releaseBackgroundManualUndo,
  startBackgroundJourney,
  stopBackgroundJourney,
} = require('../state/backgroundJourney') as typeof import('../state/backgroundJourney');

const baseConfig = {
  groupId: 'group-1',
  navigationSessionId: 'session-1',
  destinationId: 'destination-1',
  destination: { latitude: 25, longitude: 121 },
  arrivalRadiusMeters: 50,
  initialDistanceM: 1_000,
  actorId: 'actor-1',
  target: {
    id: 'destination-1',
    title: 'Station',
    coordinates: { latitude: 25, longitude: 121 },
    order: 0,
    day: 1,
  },
  sequence: 0,
  travelMode: 'walk' as const,
  sharingEnabled: true,
  powerMode: 'journey' as const,
  teamNavigationActive: true,
  hasMembership: true,
  memberIds: ['actor-1'],
  memberArrived: [false],
  permissionsPrepared: true,
};

function location(timestamp = Date.now(), latitude = 25, accuracy = 8) {
  return {
    timestamp,
    coords: {
      latitude,
      longitude: 121,
      accuracy,
      altitude: null,
      altitudeAccuracy: null,
      speed: 1,
      heading: 90,
    },
  };
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}
async function drain(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

describe('background journey lifecycle and callback gate', () => {
  beforeEach(async () => {
    jest.useFakeTimers({ now: Date.now() });
    store.clear();
    jest.clearAllMocks();
    mockAppState.currentState = 'background';
    mockCaptureAccess.mockResolvedValue({ generation: 1, groupId: 'group-1', signal: new AbortController().signal });
    mockIsAccessCurrent.mockReturnValue(true);
    mockLocationAdapter.hasStartedLocationUpdatesAsync.mockResolvedValue(false);
    mockExpoLocation.getForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
    mockExpoLocation.getBackgroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
    mockExpoLocation.requestForegroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
    mockExpoLocation.requestBackgroundPermissionsAsync.mockResolvedValue({ status: 'granted' });
    mockFlushLocation.mockResolvedValue({ retryScheduled: 0, discarded: 0, remaining: 0 });
    mockBeatAvailable.current = false;
    mockSyncGroup.mockResolvedValue({ beat: null });
    mockPendingCoreGroups.mockResolvedValue([]);
    mockArrival.mockImplementation(async input => savedArrival(input));
    mockComplete.mockImplementation(async input => input.isCurrent() ? { status: 'pending', id: 'complete-1' } : null);
    mockListByGroup.mockResolvedValue([]);
    mockKnownSession.mockResolvedValue(null);
    mockJourneyProjection.mockResolvedValue(null);
    mockNavigationContext.mockResolvedValue({
      actorId: 'actor-1', hasMembership: true, sharingEnabled: true, session: null, target: null,
    });
    await stopBackgroundJourney();
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('uploads locked-screen presence without a navigation session and retains its cadence', async () => {
    await expect(startBackgroundJourney({ ...baseConfig, navigationSessionId: null,
      powerMode: 'allDay', appState: 'background' })).resolves.toBe('started');
    expect(mockLocationAdapter.startLocationUpdatesAsync).toHaveBeenCalledWith(
      expect.any(String), expect.objectContaining({ accuracy: 3, timeInterval: 600_000, pausesUpdatesAutomatically: false }), 'allDay');
    const now = Date.now();
    await handleBackgroundLocations({ data: { locations: [location(now)] } });
    expect(mockEnqueueLocation).toHaveBeenCalledWith(expect.objectContaining({
      navigationSessionId: null, source: 'background_task', trackingMode: 'passiveBackground',
    }));
    expect(mockArrival).not.toHaveBeenCalled();
    expect(mockComplete).not.toHaveBeenCalled();
    expect(mockNotifyApproach).not.toHaveBeenCalled();
    expect(mockLiveActivity.updateAllGroupActivities).not.toHaveBeenCalled();
    expect(mockFlushLocation).toHaveBeenCalledWith(undefined, false, expect.objectContaining({ liveActivity: undefined }));
    jest.advanceTimersByTime(60_000);
    const refreshFix = location(Date.now(), 25.0001);
    store.set('@hither/pending-location-refresh', JSON.stringify({ groupId: baseConfig.groupId, requestedAt: refreshFix.timestamp - 1 }));
    await handleBackgroundLocations({ data: { locations: [refreshFix] } });
    expect(mockEnqueueLocation).toHaveBeenCalledTimes(1);
    expect(mockFlushLocation).toHaveBeenCalledTimes(1);
    expect(mockRecoverRefreshSample).toHaveBeenCalledWith(baseConfig.groupId, expect.objectContaining({
      timestamp: refreshFix.timestamp, coordinates: { latitude: 25.0001, longitude: 121 },
    }));
    jest.advanceTimersByTime(540_000);
    await handleBackgroundLocations({ data: { locations: [location(Date.now(), 25.0002)] } });
    expect(mockEnqueueLocation).toHaveBeenCalledTimes(2);
    expect((await loadBackgroundJourney())?.powerMode).toBe('allDay');
  });

  it('refuses presence without foreground-prepared permission or membership', async () => {
    await expect(startBackgroundJourney({ ...baseConfig, navigationSessionId: null,
      appState: 'background', permissionsPrepared: false })).resolves.toBe('permission_denied');
    expect(mockExpoLocation.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
    await expect(startBackgroundJourney({ ...baseConfig, navigationSessionId: null,
      hasMembership: false })).resolves.toBe('hidden');
    expect(await loadBackgroundJourney()).toBeNull();
  });

  it('revoking access stops presence and purges pending location uploads', async () => {
    await startBackgroundJourney({ ...baseConfig, navigationSessionId: null, powerMode: 'allDay' });
    mockCaptureAccess.mockResolvedValue(null);
    await handleBackgroundLocations({ data: { locations: [location()] } });
    expect(await loadBackgroundJourney()).toBeNull();
    expect(mockPurgeLocation).toHaveBeenCalled();
    expect(mockEnqueueLocation).not.toHaveBeenCalled();
  });

  it.each(['foreground', 'new-session', 'revoked-access'] as const)(
    'does not resurrect the old presence owner after delayed navigation teardown: %s', async change => {
      await startBackgroundJourney({ ...baseConfig, journeyEntityVersion: 1 });
      mockJourneyProjection.mockResolvedValue({ canonicalDestinationId: baseConfig.destinationId, destination: baseConfig.target, gathering: { journeyPhase: 'staying', entityVersion: 2 } });
      let release!: () => void;
      let entered!: () => void;
      const waiting = new Promise<void>(resolve => { entered = resolve; });
      mockLiveActivity.endAllGroupActivities.mockImplementationOnce(() => {
        entered();
        return new Promise<undefined>(resolve => { release = () => resolve(undefined); });
      });
      const reconciliation = reconcileBackgroundNavigation('group-1');
      await waiting;
      if (change === 'foreground') {
        mockAppState.currentState = 'active';
        await stopBackgroundJourney();
      } else if (change === 'new-session') {
        await startBackgroundJourney({ ...baseConfig, navigationSessionId: 'new-session' });
      } else {
        mockIsAccessCurrent.mockReturnValue(false);
      }
      mockLocationAdapter.startLocationUpdatesAsync.mockClear();
      release();
      await reconciliation;
      expect(mockLocationAdapter.startLocationUpdatesAsync).not.toHaveBeenCalled();
      const config = await loadBackgroundJourney();
      if (change === 'foreground') expect(config).toBeNull();
      else expect(config?.navigationSessionId).toBe(change === 'new-session' ? 'new-session' : 'session-1');
    },
  );

  it('retains the current presence scope when membership moves to a subgroup', async () => {
    await startBackgroundJourney({ ...baseConfig, navigationSessionId: null, scopeSubgroupId: null });
    await startBackgroundJourney({ ...baseConfig, navigationSessionId: null, scopeSubgroupId: 'subgroup-2' });
    expect(await loadBackgroundJourney()).toEqual(expect.objectContaining({
      powerMode: 'allDay', navigationSessionId: null, scopeSubgroupId: 'subgroup-2',
    }));
    await reconcileBackgroundNavigation('group-1');
    expect(mockNavigationContext).toHaveBeenCalledWith('group-1', 'subgroup-2');
  });

  it('ending navigation downgrades to presence and keeps uploading after the transition', async () => {
    await startBackgroundJourney(baseConfig);
    mockKnownSession.mockResolvedValue({ id: baseConfig.navigationSessionId, status: 'completed' });
    await reconcileBackgroundNavigation('group-1');
    expect(await loadBackgroundJourney()).toEqual(expect.objectContaining({
      powerMode: 'allDay', navigationSessionId: null,
    }));
    jest.clearAllMocks();
    await handleBackgroundLocations({ data: { locations: [location()] } });
    expect(mockEnqueueLocation).toHaveBeenCalledWith(expect.objectContaining({ navigationSessionId: null }));
    expect(mockArrival).not.toHaveBeenCalled();
  });

  it('prepares only in the foreground and leaves no GPS task on a hidden start', async () => {
    mockAppState.currentState = 'background';
    await expect(prepareBackgroundJourneyPermissions()).resolves.toBe('permission_denied');
    expect(mockExpoLocation.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(mockExpoLocation.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
    mockAppState.currentState = 'active';
    await expect(prepareBackgroundJourneyPermissions(false)).resolves.toBe('ready');

    await expect(startBackgroundJourney({ ...baseConfig, sharingEnabled: false })).resolves.toBe('hidden');
    expect(mockLocationAdapter.startLocationUpdatesAsync).not.toHaveBeenCalled();
    expect(await loadBackgroundJourney()).toBeNull();
  });

  it('finishes an already granted background permission read after locking without prompting', async () => {
    mockAppState.currentState = 'active';
    let finishRead!: (value: { status: string }) => void;
    mockExpoLocation.getBackgroundPermissionsAsync.mockReturnValueOnce(
      new Promise(resolve => { finishRead = resolve; }),
    );
    const preparation = prepareBackgroundJourneyPermissions(false);
    await settle(); await settle();
    expect(mockExpoLocation.getBackgroundPermissionsAsync).toHaveBeenCalledTimes(1);
    mockAppState.currentState = 'background';
    finishRead({ status: 'granted' });
    await expect(preparation).resolves.toBe('ready');
    expect(mockExpoLocation.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(mockExpoLocation.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
    await expect(startBackgroundJourney({ ...baseConfig, navigationSessionId: null,
      powerMode: 'allDay', appState: 'background', permissionsPrepared: true,
    })).resolves.toBe('started');
    expect(await loadBackgroundJourney()).toEqual(expect.objectContaining({
      powerMode: 'allDay', permissionsPrepared: true,
    }));
  });

  it('rejects the prepared owner if actor/group/privacy access changes during permission reads', async () => {
    mockAppState.currentState = 'active';
    let finishRead!: (value: { status: string }) => void;
    mockExpoLocation.getBackgroundPermissionsAsync.mockReturnValueOnce(
      new Promise(resolve => { finishRead = resolve; }),
    );
    const preparation = prepareBackgroundJourneyPermissions(false);
    await settle(); await settle();
    mockIsAccessCurrent.mockReturnValue(false);
    mockAppState.currentState = 'background';
    finishRead({ status: 'granted' });
    await expect(preparation).resolves.toBe('permission_denied');
    expect(mockLocationAdapter.startLocationUpdatesAsync).not.toHaveBeenCalled();
  });

  it('never opens a missing permission prompt after the app backgrounds during a read', async () => {
    mockAppState.currentState = 'active';
    let finishRead!: (value: { status: string }) => void;
    mockExpoLocation.getForegroundPermissionsAsync.mockReturnValueOnce(
      new Promise(resolve => { finishRead = resolve; }),
    );
    const preparation = prepareBackgroundJourneyPermissions(true);
    await settle(); await settle();
    mockAppState.currentState = 'background';
    finishRead({ status: 'denied' });
    await expect(preparation).resolves.toBe('permission_denied');
    expect(mockExpoLocation.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
    expect(mockExpoLocation.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it('does not request background permission if the foreground permission prompt returns after locking', async () => {
    mockAppState.currentState = 'active';
    mockExpoLocation.getForegroundPermissionsAsync.mockResolvedValueOnce({ status: 'denied' });
    mockExpoLocation.getBackgroundPermissionsAsync.mockResolvedValueOnce({ status: 'denied' });
    let finishPrompt!: (value: { status: string }) => void;
    mockExpoLocation.requestForegroundPermissionsAsync.mockReturnValueOnce(
      new Promise(resolve => { finishPrompt = resolve; }),
    );
    const preparation = prepareBackgroundJourneyPermissions(true);
    await settle(); await settle(); await settle();
    expect(mockExpoLocation.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
    mockAppState.currentState = 'background';
    finishPrompt({ status: 'granted' });
    await expect(preparation).resolves.toBe('permission_denied');
    expect(mockExpoLocation.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it('requests foreground and background authorization for first-time background sharing', async () => {
    mockAppState.currentState = 'active';
    mockExpoLocation.getForegroundPermissionsAsync.mockResolvedValueOnce({ status: 'denied' });
    mockExpoLocation.getBackgroundPermissionsAsync.mockResolvedValueOnce({ status: 'denied' });
    await expect(prepareBackgroundJourneyPermissions(true)).resolves.toBe('ready');
    expect(mockExpoLocation.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mockExpoLocation.requestBackgroundPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('does not treat foreground-only authorization as prepared for background sharing', async () => {
    mockAppState.currentState = 'active';
    mockExpoLocation.getBackgroundPermissionsAsync.mockResolvedValue({ status: 'denied' });
    await expect(prepareBackgroundJourneyPermissions(false)).resolves.toBe('permission_denied');
    expect(mockExpoLocation.requestBackgroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it('ignores malformed, active, invalid, and duplicate native samples', async () => {
    await expect(mockTaskCallback.current?.({ data: undefined, error: new Error('native') })).resolves.toBeUndefined();
    await expect(handleBackgroundLocations({ data: { locations: [] } })).resolves.toBeUndefined();

    await startBackgroundJourney(baseConfig);
    mockAppState.currentState = 'active';
    await handleBackgroundLocations({ data: { locations: [location(1)] } });
    expect(mockEnqueueLocation).not.toHaveBeenCalled();

    mockAppState.currentState = 'background';
    await handleBackgroundLocations({ data: { locations: [location(Date.now(), 95)] } });
    expect(mockEnqueueLocation).not.toHaveBeenCalled();
    const valid = location(Date.now(), 25.02);
    await handleBackgroundLocations({ data: { locations: [valid] } });
    expect(mockEnqueueLocation).toHaveBeenCalledTimes(1);
    await handleBackgroundLocations({ data: { locations: [valid] } });
    expect(mockEnqueueLocation).toHaveBeenCalledTimes(1);
  });

  it('delivers background estimates at 5 seconds and cloud progress with each beat', async () => {
    await startBackgroundJourney(baseConfig);
    mockNavigationContext.mockResolvedValue({ actorId: baseConfig.actorId, hasMembership: true,
      sharingEnabled: true, session: { id: baseConfig.navigationSessionId }, target: baseConfig.target });
    const startedAt = Date.now();
    const sample = async (elapsed: number, latitude = 25.01 + elapsed / 1e9) => {
      jest.setSystemTime(startedAt + elapsed);
      await handleBackgroundLocations({ data: { locations: [location(Date.now(), latitude)] } });
    };
    await sample(0);
    const nativeCount = mockLiveActivity.updateAllGroupActivities.mock.calls.length;
    const cloudCount = mockUpdateLiveActivity.mock.calls.length;
    expect(nativeCount).toBeGreaterThan(0);
    expect(cloudCount).toBeGreaterThan(0);
    await sample(4999);
    expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenCalledTimes(nativeCount);
    await sample(5000);
    expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenCalledTimes(nativeCount + 1);
    expect(mockUpdateLiveActivity).toHaveBeenCalledTimes(cloudCount);
    await sample(25_000);
    expect(mockUpdateLiveActivity).toHaveBeenCalledTimes(cloudCount);

    const controlReads = mockNavigationContext.mock.calls.length;
    await sample(30_000, 25.0092);
    await sample(89_999, 25.0092);
    expect(mockEnqueueLocation).toHaveBeenCalledTimes(1);
    expect(mockNavigationContext).toHaveBeenCalledTimes(controlReads);
    expect(mockUpdateLiveActivity).toHaveBeenCalledTimes(cloudCount);
    await sample(90_000, 25.0092);
    expect(mockNavigationContext).toHaveBeenCalledTimes(controlReads + 1);
    expect(mockUpdateLiveActivity).toHaveBeenCalledTimes(cloudCount + 1);

    await sample(200_000, 25.008);
    expect(mockEnqueueLocation).toHaveBeenCalledTimes(2);
    expect(mockUpdateLiveActivity).toHaveBeenCalledTimes(cloudCount + 2);
  });

  it('sends a changed personal receipt immediately inside the background throttle', async () => {
    await startBackgroundJourney(baseConfig);
    await handleBackgroundLocations({ data: { locations: [location(Date.now(), 25.01)] } });
    const count = mockLiveActivity.updateAllGroupActivities.mock.calls.length;
    jest.advanceTimersByTime(1000);
    const occurredAt = new Date().toISOString();
    const receipt = {
      operationType: 'record_arrival', entityId: baseConfig.destinationId,
      actorId: baseConfig.actorId, sequence: 42, createdAt: Date.now(), status: 'conflict',
      payload: { actorId: baseConfig.actorId, userId: baseConfig.actorId,
        navigationSessionId: baseConfig.navigationSessionId, arrived: true, occurredAt },
    };
    // An older undo must not win over the newer personal arrival receipt.
    mockListByGroup.mockResolvedValue([receipt,
      { ...receipt, sequence: 41, payload: { ...receipt.payload, arrived: false } }]);
    await handleBackgroundLocations({ data: { locations: [location(Date.now(), 25.01)] } });
    expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenCalledTimes(count + 1);
    expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenLastCalledWith(expect.objectContaining({
      personalArrived: true, personalArrivalSequence: 42, personalArrivalAtMs: Date.parse(occurredAt),
      memberArrived: [false],
    }));
  });

  it('hydrates sticky correction authority and blocks a later GPS receipt across reconfiguration', async () => {
    const correctionAtMs = Date.parse('2026-10-23T00:00:00Z') + 0.456;
    await startBackgroundJourney({ ...baseConfig, personalArrived: false, personalArrivalCorrectionAtMs: correctionAtMs });
    await startBackgroundJourney(baseConfig);
    expect(await loadBackgroundJourney()).toEqual(expect.objectContaining({
      personalArrived: false, personalArrivalCorrectionAtMs: correctionAtMs,
    }));
    mockListByGroup.mockResolvedValue([{
      operationType: 'record_arrival', entityId: baseConfig.destinationId,
      actorId: baseConfig.actorId, sequence: 42, createdAt: Date.now(), status: 'pending',
      payload: { actorId: baseConfig.actorId, userId: baseConfig.actorId,
        navigationSessionId: baseConfig.navigationSessionId, arrived: true, source: 'automatic',
        occurredAt: new Date().toISOString() },
    }]);
    await handleBackgroundLocations({ data: { locations: [location()] } });
    expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenLastCalledWith(expect.objectContaining({
      personalArrived: false, personalArrivalCorrectionAtMs: correctionAtMs,
      personalArrivalAtMs: undefined, personalArrivalSequence: undefined,
    }));
    expect(await loadBackgroundJourney()).toEqual(expect.objectContaining({
      personalArrived: false, personalArrivalCorrectionAtMs: correctionAtMs,
    }));
    expect(mockArrival).not.toHaveBeenCalled();
  });

  it('delivers a later server correction immediately without inventing an arrival time', async () => {
    const updatedAt = '2026-10-23T00:00:00.123457Z';
    await startBackgroundJourney({ ...baseConfig, personalArrived: false,
      personalArrivalCorrectionAtMs: Date.parse('2026-10-23T00:00:00.123Z') + 0.456,
      arrivalCorrections: [{ sessionId: baseConfig.navigationSessionId, destinationId: baseConfig.destinationId,
        userId: baseConfig.actorId, arrived: true, arrivedAt: null, source: 'leader_correction',
        markedBy: 'leader', updatedAt }],
    });
    await handleBackgroundLocations({ data: { locations: [location(Date.now(), 25.01)] } });
    expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenLastCalledWith(expect.objectContaining({
      personalArrived: true, personalArrivalCorrectionAtMs: Date.parse('2026-10-23T00:00:00.123Z') + 0.457,
      personalArrivalAtMs: undefined, personalArrivalSequence: undefined,
    }));
  });

  it('keeps a personal receipt and location uploads when cloud progress and optional notifications fail', async () => {
    await startBackgroundJourney(baseConfig);
    mockNavigationContext.mockResolvedValue({ actorId: baseConfig.actorId, hasMembership: true,
      sharingEnabled: true, session: { id: baseConfig.navigationSessionId }, target: baseConfig.target });
    mockArrival.mockImplementationOnce(async input => savedArrival(input, 'conflict'));
    mockUpdateLiveActivity.mockRejectedValueOnce(new Error('network unavailable'));
    mockNotifyApproach.mockRejectedValueOnce(new Error('notification unavailable'));
    await expect(handleBackgroundLocations({ data: { locations: [location()] } })).resolves.toBeUndefined();
    await drain();
    expect(mockUpdateLiveActivity).toHaveBeenCalledTimes(1);
    expect(mockNotifyApproach).toHaveBeenCalledTimes(1);
    expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenLastCalledWith(expect.objectContaining({
      personalArrived: true, memberArrived: [false], progress: 1,
    }));
    expect(mockEnqueueLocation).toHaveBeenCalledTimes(1);
    expect(mockFlushLocation).toHaveBeenCalledTimes(1);
    expect((await loadBackgroundJourney())?.personalArrivalAtMs).toBe(Date.now());
    expect(mockComplete).not.toHaveBeenCalled();
  });

  it('persists arrival progress, gates uploads by cadence, and reports retry/discard results', async () => {
    await startBackgroundJourney(baseConfig);
    const task = mockTaskCallback.current!;
    mockFlushLocation.mockResolvedValueOnce({ retryScheduled: 1, discarded: 0, remaining: 1 });
    await task({ data: { locations: [location()] } });
    expect(mockArrival).toHaveBeenCalledWith(expect.objectContaining({
      groupId: 'group-1', actorId: 'actor-1', navigationSessionId: 'session-1',
    }));
    expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenCalledWith(expect.objectContaining({
      navigationSessionId: 'session-1', memberArrived: [true], progress: 1,
    }));
    expect(mockEnqueueLocation).toHaveBeenCalledWith(expect.objectContaining({ source: 'background_task' }));
    expect(mockNotifyApproach).toHaveBeenCalled();
    expect(mockDiagnostics.write).toHaveBeenCalledWith(expect.objectContaining({
      event: 'location_upload_failed', errorCode: 'retry_scheduled',
    }));

    mockFlushLocation.mockResolvedValueOnce({ retryScheduled: 0, discarded: 1, remaining: 0 });
    jest.advanceTimersByTime(60_000);
    await task({ data: { locations: [location(Date.now(), 25.001)] } });
    expect(mockDiagnostics.write).toHaveBeenCalledWith(expect.objectContaining({
      event: 'location_upload_discarded', errorCode: 'permanent_reject',
    }));
    const saved = await loadBackgroundJourney();
    expect(saved?.sequence).toBeGreaterThan(0);
  });

  it('honors a foreground undo tombstone after the ACKed row is compacted', async () => {
    const marker = {
      actorId: 'actor-1',
      groupId: 'group-1', destinationId: 'destination-1', navigationSessionId: 'undo-session',
      operationId: 'undo-1', occurredAt: '2026-09-20T01:00:00.000Z', suppressed: true,
    } as const;
    await startBackgroundJourney({ ...baseConfig, navigationSessionId: 'undo-session' });
    // Simulate the ACKed undo having already been compacted. The callback
    // must observe the persisted tombstone, not depend on start-time state or
    // the outbox row still being present.
    await rememberBackgroundManualUndo(marker);
    mockListByGroup.mockResolvedValueOnce([]);
    await mockTaskCallback.current!({ data: { locations: [location()] } });
    expect(mockArrival).not.toHaveBeenCalled();
    expect((await loadBackgroundJourney())?.manualUndoSuppressed).toBe(true);
  });

  it('does not carry an undo tombstone across accounts on the same device', async () => {
    await rememberBackgroundManualUndo({
      actorId: 'actor-1', groupId: 'group-1', destinationId: 'destination-1',
      navigationSessionId: 'shared-session', operationId: 'undo-1',
      occurredAt: '2026-09-20T01:00:00.000Z', suppressed: true,
    });
    await startBackgroundJourney({
      ...baseConfig,
      actorId: 'actor-2',
      navigationSessionId: 'shared-session',
      memberIds: ['actor-2'],
    });
    mockListByGroup.mockResolvedValueOnce([]);
    await mockTaskCallback.current!({ data: { locations: [location()] } });
    expect(mockArrival).toHaveBeenCalledWith(expect.objectContaining({ actorId: 'actor-2' }));
  });

  it('keeps a released marker so an old outbox undo cannot re-suppress re-entry', async () => {
    const marker = {
      actorId: 'actor-1', groupId: 'group-1', destinationId: 'destination-1',
      navigationSessionId: 'released-session', operationId: 'undo-1',
      occurredAt: '2026-09-20T01:00:00.000Z', suppressed: true,
    } as const;
    await rememberBackgroundManualUndo(marker);
    await releaseBackgroundManualUndo({ ...marker, suppressed: false });
    await expect(loadBackgroundManualUndo(
      'actor-1', 'group-1', 'destination-1', 'released-session',
    )).resolves.toEqual(expect.objectContaining({ operationId: 'undo-1', suppressed: false }));
  });

  it('confirms an accurate arrival without ending the leader-controlled journey', async () => {
    await startBackgroundJourney({ ...baseConfig, completeSolo: true });
    const task = mockTaskCallback.current!;
    mockArrival.mockImplementationOnce(async input => savedArrival(input, 'acked'));
    await task({ data: { locations: [location()] } });
    expect(mockLiveActivity.endAllGroupActivities).not.toHaveBeenCalled();
  });

  it('coalesces control reconciliation and stops stale background sessions', async () => {
    await startBackgroundJourney(baseConfig);
    mockNavigationContext.mockResolvedValueOnce({
      actorId: 'other', hasMembership: false, sharingEnabled: false, session: null, target: null,
    });
    await reconcileBackgroundNavigation('group-1');
    expect(mockSetConsent).toHaveBeenCalledWith(false);
    expect(mockPurgeLocation).toHaveBeenCalled();

    await startBackgroundJourney({ ...baseConfig, journeyEntityVersion: 1 });
    mockJourneyProjection.mockResolvedValue({ canonicalDestinationId: baseConfig.destinationId, destination: baseConfig.target, gathering: { journeyPhase: 'staying', entityVersion: 2 } });
    mockNavigationContext.mockResolvedValueOnce({
      actorId: 'actor-1', hasMembership: true, sharingEnabled: true, session: null, target: null,
    });
    await reconcileBackgroundNavigation('group-1');
    expect(mockLiveActivity.endAllGroupActivities).toHaveBeenCalled();

    await startBackgroundJourney(baseConfig);
    mockKnownSession.mockResolvedValue({ id: baseConfig.navigationSessionId, status: 'completed' });
    mockNavigationContext.mockResolvedValueOnce({
      actorId: 'actor-1', hasMembership: true, sharingEnabled: true,
      session: { id: 'session-2', expiresAt: '2026-09-20T00:00:00Z', destination: { arrivalRadiusMeters: 50 } },
      target: { id: 'destination-2', title: 'New', coordinates: { latitude: 25, longitude: 121 }, order: 1, day: 1 },
    });
    await reconcileBackgroundNavigation('group-1');
    expect(mockLiveActivity.observeExistingActivities).toHaveBeenCalled();
    expect(mockLocationAdapter.startLocationUpdatesAsync).toHaveBeenCalled();
  });

  async function startCurrent(config: Parameters<typeof startBackgroundJourney>[0] = baseConfig) {
    await startBackgroundJourney(config);
    mockNavigationContext.mockResolvedValue({ actorId: config.actorId, hasMembership: true,
      sharingEnabled: true, session: { id: config.navigationSessionId }, target: config.target });
    await reconcileBackgroundNavigation(config.groupId);
    jest.clearAllMocks();
  }

  it('recovers a changed locked-screen target within the journey control budget without losing precision', async () => {
    await startCurrent({ ...baseConfig, highAccuracy: true });
    mockKnownSession.mockResolvedValue({ id: baseConfig.navigationSessionId, status: 'completed' });
    const target = { ...baseConfig.target, id: 'destination-2', coordinates: { latitude: 25.003, longitude: 121 } };
    mockNavigationContext.mockResolvedValue({ actorId: baseConfig.actorId, hasMembership: true,
      sharingEnabled: true, session: { id: 'session-2', destination: { arrivalRadiusMeters: 50 } }, target });
    jest.advanceTimersByTime(45_000);
    await handleBackgroundLocations({ data: { locations: [location(Date.now(), 25.002)] } });
    expect(mockNavigationContext).toHaveBeenCalledTimes(1);
    await reconcileBackgroundNavigation(baseConfig.groupId);
    expect(await loadBackgroundJourney()).toMatchObject({ navigationSessionId: 'session-2',
      destinationId: target.id, highAccuracy: true });
    expect(mockArrival).not.toHaveBeenCalled();
  });

  it('reads remote control with location uploads and alone only after the full journey interval', async () => {
    await startCurrent();
    const startedAt = Date.now();
    const sample = async (elapsed: number, latitude: number) => {
      jest.setSystemTime(startedAt + elapsed);
      await handleBackgroundLocations({ data: { locations: [location(Date.now(), latitude)] } });
      await settle();
    };
    await sample(1_000, 25.01);
    expect(mockEnqueueLocation).toHaveBeenCalledTimes(1);
    expect(mockNavigationContext).toHaveBeenCalledTimes(1);
    await sample(31_000, 25.01);
    await sample(90_999, 25.01);
    expect(mockEnqueueLocation).toHaveBeenCalledTimes(1);
    expect(mockNavigationContext).toHaveBeenCalledTimes(1);
    await sample(91_000, 25.01);
    expect(mockNavigationContext).toHaveBeenCalledTimes(2);
    const uploads = mockEnqueueLocation.mock.calls.length;
    await sample(160_000, 25.0115);
    expect(mockEnqueueLocation).toHaveBeenCalledTimes(uploads + 1);
    expect(mockNavigationContext).toHaveBeenCalledTimes(3);
  });

  it('carries Live Activity progress and control in one beat and reconciles from its reply', async () => {
    await startCurrent();
    mockBeatAvailable.current = true;
    const target = { ...baseConfig.target, id: 'destination-2', coordinates: { latitude: 25.003, longitude: 121 } };
    mockKnownSession.mockResolvedValue({ id: baseConfig.navigationSessionId, status: 'active' });
    mockFlushLocation.mockResolvedValue({ retryScheduled: 0, discarded: 0, remaining: 0, beat: {
      liveActivityUpdated: true, control: {
        context: { actorId: baseConfig.actorId, hasMembership: true, sharingEnabled: true,
          session: { id: 'session-2', destination: { arrivalRadiusMeters: 50 } }, target },
        knownSessionId: baseConfig.navigationSessionId,
        knownSession: { id: baseConfig.navigationSessionId, status: 'completed' },
      } } });
    jest.advanceTimersByTime(15_000);
    await handleBackgroundLocations({ data: { locations: [location(Date.now(), 25, 60)] } });
    await drain();
    expect(mockFlushLocation).toHaveBeenCalledTimes(1);
    expect(mockFlushLocation).toHaveBeenCalledWith(undefined, undefined, {
      liveActivity: expect.objectContaining({ deviceId: 'device-1', destinationId: baseConfig.destinationId }),
      control: { scopeSubgroupId: undefined, knownSessionId: baseConfig.navigationSessionId },
    });
    expect(mockUpdateLiveActivity).not.toHaveBeenCalled();
    expect(mockNavigationContext).not.toHaveBeenCalled();
    expect(mockKnownSession).not.toHaveBeenCalled();
    expect(await loadBackgroundJourney()).toMatchObject({ navigationSessionId: 'session-2', destinationId: target.id });
  });

  it('sends the same work as separate requests when the server has no beat', async () => {
    await startCurrent();
    jest.advanceTimersByTime(15_000);
    await handleBackgroundLocations({ data: { locations: [location(Date.now(), 25, 60)] } });
    await drain();
    expect(mockFlushLocation).toHaveBeenCalledTimes(1);
    expect(mockUpdateLiveActivity).toHaveBeenCalledWith(baseConfig.groupId,
      expect.objectContaining({ destinationId: baseConfig.destinationId }));
    expect(mockNavigationContext).toHaveBeenCalledWith(baseConfig.groupId, undefined);
  });

  it('reads pushed control with one control-only beat', async () => {
    await startCurrent();
    mockBeatAvailable.current = true;
    mockSyncGroup.mockResolvedValue({ beat: { liveActivityUpdated: false, control: {
      context: { actorId: baseConfig.actorId, hasMembership: true, sharingEnabled: true,
        session: { id: baseConfig.navigationSessionId }, target: baseConfig.target },
      knownSessionId: baseConfig.navigationSessionId, knownSession: null } } });
    await reconcileBackgroundNavigation(baseConfig.groupId);
    expect(mockSyncGroup).toHaveBeenCalledWith({ groupId: baseConfig.groupId, includeSnapshot: false,
      beat: { control: { scopeSubgroupId: undefined, knownSessionId: baseConfig.navigationSessionId } } });
    expect(mockNavigationContext).not.toHaveBeenCalled();
    expect(await loadBackgroundJourney()).toMatchObject({ navigationSessionId: baseConfig.navigationSessionId });
  });

  it('presence keeps the precision preference for a later journey while retaining the low-frequency profile', async () => {
    await startBackgroundJourney({ ...baseConfig, powerMode: 'allDay', highAccuracy: true,
      navigationSessionId: null });
    expect(await loadBackgroundJourney()).toMatchObject({ highAccuracy: true, powerMode: 'allDay' });
    expect(mockLocationAdapter.startLocationUpdatesAsync).toHaveBeenLastCalledWith(expect.any(String),
      expect.objectContaining({ accuracy: 3, timeInterval: 600_000 }), 'allDay');
    mockNavigationContext.mockResolvedValue({ actorId: baseConfig.actorId, hasMembership: true,
      sharingEnabled: true, session: { id: 'session-2', destination: { arrivalRadiusMeters: 50 } }, target: baseConfig.target });
    await reconcileBackgroundNavigation(baseConfig.groupId);
    expect(await loadBackgroundJourney()).toMatchObject({ highAccuracy: true, powerMode: 'journey' });
    expect(mockLocationAdapter.startLocationUpdatesAsync).toHaveBeenLastCalledWith(expect.any(String),
      expect.objectContaining({ accuracy: 4, timeInterval: 15_000 }), 'journey');
  });

  it('passes an early journey fix to a pending refresh without starting another GPS owner', async () => {
    await expect(startBackgroundJourney(baseConfig)).resolves.toBe('started');
    await handleBackgroundLocations({ data: { locations: [location(Date.now(), 25.01)] } });
    expect(mockEnqueueLocation).toHaveBeenCalledTimes(1);

    store.set('@hither/pending-location-refresh', JSON.stringify({ groupId: baseConfig.groupId, requestedAt: Date.now() - 1 }));
    jest.advanceTimersByTime(5_000);
    const sample = location(Date.now(), 25.012);
    await handleBackgroundLocations({ data: { locations: [sample] } });
    expect(mockRecoverRefreshSample).toHaveBeenCalledWith(baseConfig.groupId, expect.objectContaining({
      timestamp: sample.timestamp, coordinates: { latitude: 25.012, longitude: 121 },
    }));
    expect(mockEnqueueLocation).toHaveBeenCalledTimes(1);
    expect(mockLocationAdapter.startLocationUpdatesAsync).toHaveBeenCalledTimes(1);
  });

  it('persists each GPS callback while remote control reconciliation never settles', async () => {
    await startCurrent();
    let finishControl!: (value: unknown) => void;
    mockNavigationContext.mockImplementationOnce(() => new Promise(resolve => { finishControl = resolve; }));
    jest.advanceTimersByTime(90_000);
    const sampledAt = Date.now();
    await handleBackgroundLocations({ data: { locations: [location(sampledAt)] } });
    expect(mockArrival).toHaveBeenCalledWith(expect.objectContaining({ source: 'automatic',
      navigationSessionId: baseConfig.navigationSessionId, occurredAt: new Date(sampledAt).toISOString() }));
    await handleBackgroundLocations({ data: { locations: [location(sampledAt + 1, 25.002)] } });
    expect((await loadBackgroundJourney())?.lastProcessedLocationAt).toBe(sampledAt + 1);
    expect(mockArrival).toHaveBeenCalledTimes(1);
    finishControl({ actorId: baseConfig.actorId, hasMembership: true, sharingEnabled: true, session: null, target: null });
    await reconcileBackgroundNavigation(baseConfig.groupId);
  });


  it.each(['gps-first', 'remote-during-gps'])('merges delayed control correction without losing GPS state with %s ordering', async ordering => {
    await startCurrent();
    mockComplete.mockResolvedValue(null);
    let finishRemote!: (value: unknown) => void;
    let remoteStarted!: () => void;
    const requested = new Promise<void>(resolve => { remoteStarted = resolve; });
    mockNavigationContext.mockImplementationOnce(() => {
      remoteStarted();
      return new Promise(resolve => { finishRemote = resolve; });
    });
    const reconciliation = reconcileBackgroundNavigation(baseConfig.groupId);
    await requested;
    const sampledAt = Date.now();
    const correction = { sessionId: 'session-1', destinationId: 'destination-1', userId: 'actor-1',
      arrived: false, arrivedAt: null, source: 'leader_correction', markedBy: 'leader', updatedAt: '2026-10-23T01:00:00.123456Z' };
    let releaseGps!: () => void;
    let gpsPaused!: () => void;
    const paused = new Promise<void>(resolve => { gpsPaused = resolve; });
    if (ordering === 'remote-during-gps') {
      mockArrival.mockImplementationOnce(async input => {
        gpsPaused();
        await new Promise<void>(resolve => { releaseGps = resolve; });
        return savedArrival(input);
      });
    }
    const gps = handleBackgroundLocations({ data: { locations: [location(sampledAt)] } });
    if (ordering === 'gps-first') await gps;
    else await paused;
    finishRemote({ actorId: baseConfig.actorId, hasMembership: true, sharingEnabled: true,
      session: { id: 'session-1' }, target: baseConfig.target,
      navigationMemberIds: ['actor-1', 'peer'], arrivedMemberIds: ['peer'], arrivalCorrections: [correction], leaderId: 'leader' });
    if (ordering === 'remote-during-gps') {
      for (let i = 0; i < 30; i += 1) await settle();
      releaseGps();
    }
    await Promise.all([gps, reconciliation]);
    expect(await loadBackgroundJourney()).toMatchObject({ lastProcessedLocationAt: sampledAt,
      arrivalState: { status: 'arrived' }, personalArrived: false,
      arrivalCorrections: [correction], arrivedMemberIds: ['peer'], navigationMemberIds: ['actor-1', 'peer'],
      personalArrivalCorrectionAtMs: Date.parse('2026-10-23T01:00:00.123Z') + 0.456 });
    await handleBackgroundLocations({ data: { locations: [location(sampledAt + 1)] } });
    expect(await loadBackgroundJourney()).toMatchObject({ lastProcessedLocationAt: sampledAt + 1,
      personalArrived: false, arrivedMemberIds: ['peer'], arrivalCorrections: [correction] });
    expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenLastCalledWith(expect.objectContaining({
      personalArrived: false, personalArrivalCorrectionAtMs: Date.parse('2026-10-23T01:00:00.123Z') + 0.456 }));
  });

  it('processes an out-of-order enter/exit batch without losing the arrival or waiting for ACK', async () => {
    await startCurrent();
    const now = Date.now();
    await handleBackgroundLocations({ data: { locations: [
      location(now, 25.002), location(now - 2_000), location(now - 3_000, 25.002),
    ] } });
    expect(mockArrival).toHaveBeenCalledTimes(1);
    expect(mockArrival).toHaveBeenCalledWith(expect.objectContaining({ occurredAt: new Date(now - 2_000).toISOString() }));
    expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenCalledWith(expect.objectContaining({ memberArrived: [true], progress: 1 }));
    expect((await loadBackgroundJourney())?.sequence).toBe(3);
    expect((await loadBackgroundJourney())?.arrivedMemberIds).toEqual(['actor-1']);
  });

  it('accepts the first fresh accurate fix when navigation starts inside the radius', async () => {
    await startCurrent({ ...baseConfig, initialDistanceM: 0 });
    await handleBackgroundLocations({ data: { locations: [location()] } });
    expect(mockArrival).toHaveBeenCalledTimes(1);
    expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenCalledWith(expect.objectContaining({ progress: 1, memberArrived: [true] }));
    expect(mockFlushLocation).toHaveBeenCalledTimes(1);
  });

  it('sends a still-pending personal arrival in a beat without another location upload', async () => {
    await startCurrent({ ...baseConfig, initialDistanceM: 0 });
    await handleBackgroundLocations({ data: { locations: [location()] } });
    expect(mockFlushLocation).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1_000);
    await handleBackgroundLocations({ data: { locations: [location()] } });
    expect(mockFlushLocation).toHaveBeenCalledTimes(1);
    mockPendingCoreGroups.mockResolvedValue([baseConfig.groupId]);
    jest.advanceTimersByTime(1_000);
    await handleBackgroundLocations({ data: { locations: [location()] } });
    expect(mockEnqueueLocation).toHaveBeenCalledTimes(1);
    expect(mockFlushLocation).toHaveBeenCalledTimes(2);
    expect(mockFlushCore).not.toHaveBeenCalled();
  });

  it('does not arrive from old, future, unknown or inaccurate fixes', async () => {
    await startCurrent();
    const now = Date.now();
    await handleBackgroundLocations({ data: { locations: [
      location(now - 20_000), location(now - 3, 25, 150),
      { ...location(now - 2), coords: { ...location().coords, accuracy: null } },
      location(now + 2_001),
    ] } });
    expect(mockArrival).not.toHaveBeenCalled();
    expect((await loadBackgroundJourney())?.arrivedMemberIds).toEqual([]);
  });

  it('requires a fresh accurate exit after undo, then accepts re-entry in the same batch', async () => {
    await startCurrent();
    const now = Date.now();
    await rememberBackgroundManualUndo({ actorId: 'actor-1', groupId: 'group-1',
      destinationId: 'destination-1', navigationSessionId: 'session-1',
      operationId: 'undo', occurredAt: new Date(now - 5_000).toISOString(), suppressed: true });
    await handleBackgroundLocations({ data: { locations: [
      location(now - 20_000, 25.002), location(now - 3_000, 25.002, 150), location(now - 2_000),
    ] } });
    expect(mockArrival).not.toHaveBeenCalled();
    expect((await loadBackgroundJourney())?.manualUndoSuppressed).toBe(true);
    await handleBackgroundLocations({ data: { locations: [location(now - 1_000, 25.002), location(now)] } });
    expect(mockArrival).toHaveBeenCalledTimes(1);
    expect((await loadBackgroundJourney())?.manualUndoSuppressed).toBe(false);
  });

  it('a freshly saved terminal personal receipt cannot immediately enqueue team completion', async () => {
    await startCurrent({ ...baseConfig, leaderId: 'actor-1', navigationMemberIds: ['actor-1', 'teammate'],
      memberIds: ['actor-1', 'teammate'], memberArrived: [false, true],
      arrivedMemberIds: ['teammate'] });
    mockArrival.mockImplementationOnce(async input => savedArrival(input, 'conflict'));
    await handleBackgroundLocations({ data: { locations: [location()] } });
    expect(mockArrival).toHaveBeenCalledTimes(1);
    expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenLastCalledWith(expect.objectContaining({
      progress: 1, memberArrived: [false, true], gatheredCount: 1,
    }));
    expect(mockComplete).not.toHaveBeenCalled();
    expect(mockLiveActivity.endAllGroupActivities).not.toHaveBeenCalled();
  });

  it.each(['conflict', 'acked'] as const)('keeps personal receipt %s separate from all-arrived leader completion', async status => {
    await startCurrent({ ...baseConfig, leaderId: 'actor-1', navigationMemberIds: ['actor-1', 'teammate'],
      memberIds: ['actor-1', 'teammate'], memberArrived: [true, true],
      arrivedMemberIds: ['actor-1', 'teammate'] });
    mockListByGroup.mockResolvedValue([{
      id: 'receipt', actorId: 'actor-1', operationType: 'record_arrival', status,
      entityId: 'destination-1', sequence: 1, createdAt: 1,
      payload: { actorId: 'actor-1', userId: 'actor-1', navigationSessionId: 'session-1', arrived: true },
    }]);
    await handleBackgroundLocations({ data: { locations: [location()] } });
    expect(mockArrival).not.toHaveBeenCalled();
    expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenLastCalledWith(expect.objectContaining({
      progress: 1, memberArrived: [status !== 'conflict', true], gatheredCount: status === 'conflict' ? 1 : 2,
    }));
    if (status === 'conflict') {
      expect(mockComplete).not.toHaveBeenCalled();
      expect(mockLiveActivity.endAllGroupActivities).not.toHaveBeenCalled();
      expect(await loadBackgroundJourney()).toEqual(expect.objectContaining({
        powerMode: 'journey', navigationSessionId: 'session-1', arrivedMemberIds: ['teammate'],
      }));
    } else {
      expect(mockComplete).toHaveBeenCalledWith(expect.objectContaining({ reason: 'all_arrived' }));
      expect(mockLiveActivity.completeGroupActivity).toHaveBeenCalledWith('session-1', 'destination-1');
    }
  });

  it.each([{ navigationMemberIds: ['actor-1'] }, { navigationMemberIds: ['actor-1', 'teammate'] }])('leader durably completes all scoped members including a solo team: %j', async ({ navigationMemberIds }) => {
    await startCurrent({ ...baseConfig, leaderId: 'actor-1', navigationMemberIds,
      arrivedMemberIds: navigationMemberIds.filter(id => id !== 'actor-1') });
    await handleBackgroundLocations({ data: { locations: [location()] } });
    expect(mockComplete).toHaveBeenCalledWith(expect.objectContaining({ actorId: 'actor-1',
      groupId: 'group-1', destinationId: 'destination-1', sessionId: 'session-1', subgroupId: null,
      reason: 'all_arrived' }));
    expect(mockArrival.mock.invocationCallOrder[0]).toBeLessThan(mockComplete.mock.invocationCallOrder[0]);
    // Terminal UI and durable completion never wait for a cloud-progress request.
    expect(mockUpdateLiveActivity).not.toHaveBeenCalled();
    expect(mockLiveActivity.completeGroupActivity).toHaveBeenCalledWith('session-1', 'destination-1');
    expect(await loadBackgroundJourney()).toEqual(expect.objectContaining({ powerMode: 'allDay', navigationSessionId: null }));
  });

  it('keeps an iOS D6 journey active after GPS confirms the last arrival', async () => {
    await startCurrent({ ...baseConfig, requiresLeaderCompletion: true, leaderId: 'actor-1',
      navigationMemberIds: ['actor-1', 'teammate'], arrivedMemberIds: ['teammate'],
      memberIds: ['actor-1', 'teammate'], memberEmojis: ['🦊', '🐼'], memberArrived: [false, true],
    });
    await handleBackgroundLocations({ data: { locations: [location()] } });
    expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenLastCalledWith(expect.objectContaining({
      gatheredCount: 2, memberCount: 2, personalArrived: true,
    }));
    expect(mockComplete).not.toHaveBeenCalled();
    expect(await loadBackgroundJourney()).toEqual(expect.objectContaining({
      powerMode: 'journey', navigationSessionId: 'session-1',
    }));
  });

  it('nonleader arrival and incomplete leader counts keep the journey open', async () => {
    await startCurrent({ ...baseConfig, leaderId: 'teammate', navigationMemberIds: ['actor-1'] });
    await handleBackgroundLocations({ data: { locations: [location()] } });
    expect(mockComplete).not.toHaveBeenCalled();
    await stopBackgroundJourney();
    await startCurrent({ ...baseConfig, leaderId: 'actor-1', navigationMemberIds: ['actor-1', 'missing'] });
    await handleBackgroundLocations({ data: { locations: [location()] } });
    expect(mockComplete).not.toHaveBeenCalled();
    expect(await loadBackgroundJourney()).not.toBeNull();
  });

  it('keeps every callback queued while a previous native fix is still being processed', async () => {
    await startCurrent();
    const now = Date.now();
    let release!: (access: unknown) => void;
    let entered!: () => void;
    const paused = new Promise<void>(resolve => { entered = resolve; });
    mockCaptureAccess.mockImplementationOnce(() => new Promise(resolve => { release = resolve; entered(); }));
    const first = handleBackgroundLocations({ data: { locations: [location(now - 3_000, 25.002)] } });
    await paused;
    const enter = handleBackgroundLocations({ data: { locations: [location(now - 2_000)] } });
    const exit = handleBackgroundLocations({ data: { locations: [location(now - 1_000, 25.002)] } });
    release({ generation: 1, groupId: 'group-1' });
    await Promise.all([first, enter, exit]);
    expect(mockArrival).toHaveBeenCalledTimes(1);
    expect((await loadBackgroundJourney())?.sequence).toBe(3);
  });

  it('never applies a queued old arrival/completion to a newer session', async () => {
    await startCurrent({ ...baseConfig, leaderId: 'actor-1', navigationMemberIds: ['actor-1'] });
    mockArrival.mockImplementationOnce(async input => {
      await startBackgroundJourney({ ...baseConfig, navigationSessionId: 'new-session' });
      return savedArrival(input);
    });
    await handleBackgroundLocations({ data: { locations: [location(Date.now() - 1), location()] } });
    expect(mockComplete).not.toHaveBeenCalled();
    expect(mockLiveActivity.updateAllGroupActivities).not.toHaveBeenCalled();
    expect((await loadBackgroundJourney())?.navigationSessionId).toBe('new-session');
  });

  it('same-session control recovery notices the last teammate arrival and completes without another GPS fix', async () => {
    await startCurrent({ ...baseConfig, leaderId: 'actor-1', navigationMemberIds: ['actor-1', 'teammate'],
      arrivedMemberIds: ['actor-1'] });
    mockNavigationContext.mockResolvedValue({ actorId: 'actor-1', hasMembership: true, sharingEnabled: true,
      session: { id: 'session-1' }, target: baseConfig.target, leaderId: 'actor-1',
      navigationMemberIds: ['actor-1', 'teammate'], arrivedMemberIds: ['actor-1', 'teammate'] });
    await reconcileBackgroundNavigation('group-1');
    expect(mockComplete).toHaveBeenCalledTimes(1);
    expect(await loadBackgroundJourney()).toEqual(expect.objectContaining({ powerMode: 'allDay', navigationSessionId: null }));
  });

  it('persisted native timestamp rejects replay after the same journey is restarted', async () => {
    await startCurrent();
    const sample = location();
    await handleBackgroundLocations({ data: { locations: [sample] } });
    await startBackgroundJourney(baseConfig);
    jest.clearAllMocks();
    await handleBackgroundLocations({ data: { locations: [sample] } });
    expect(mockArrival).not.toHaveBeenCalled();
    expect(mockLiveActivity.updateAllGroupActivities).not.toHaveBeenCalled();
    expect((await loadBackgroundJourney())?.lastProcessedLocationAt).toBe(sample.timestamp);
  });

  it('keeps later fixes in the batch when the first durable arrival write fails', async () => {
    await startCurrent();
    mockArrival.mockRejectedValueOnce(new Error('storage unavailable'));
    await expect(handleBackgroundLocations({ data: { locations: [location(Date.now() - 1), location()] } }))
      .rejects.toThrow('storage unavailable');
    expect(mockArrival).toHaveBeenCalledTimes(2);
    expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenCalledWith(expect.objectContaining({ memberArrived: [true] }));
  });

  it('completion that loses its context while saving never ends the replacement journey', async () => {
    await startCurrent({ ...baseConfig, leaderId: 'actor-1', navigationMemberIds: ['actor-1'] });
    mockComplete.mockImplementationOnce(async input => {
      await startBackgroundJourney({ ...baseConfig, navigationSessionId: 'replacement' });
      expect(input.isCurrent()).toBe(false);
      return null;
    });
    await handleBackgroundLocations({ data: { locations: [location()] } });
    expect(mockLiveActivity.endAllGroupActivities).not.toHaveBeenCalled();
    expect((await loadBackgroundJourney())?.navigationSessionId).toBe('replacement');
  });

  it('a compacted undo also prevents remote recovery from auto-completing', async () => {
    await startCurrent({ ...baseConfig, leaderId: 'actor-1', navigationMemberIds: ['actor-1'] });
    await rememberBackgroundManualUndo({ actorId: 'actor-1', groupId: 'group-1',
      destinationId: 'destination-1', navigationSessionId: 'session-1',
      occurredAt: new Date().toISOString(), suppressed: true });
    mockNavigationContext.mockResolvedValue({ actorId: 'actor-1', hasMembership: true, sharingEnabled: true,
      session: { id: 'session-1' }, target: baseConfig.target, leaderId: 'actor-1',
      navigationMemberIds: ['actor-1'], arrivedMemberIds: ['actor-1'] });
    await reconcileBackgroundNavigation('group-1');
    expect(mockComplete).not.toHaveBeenCalled();
    expect((await loadBackgroundJourney())?.arrivedMemberIds).toEqual([]);
  });
});


it('retains the known journey while backend session hydration is missing, and only a matching terminal ends it', async () => {
  mockAppState.currentState = 'background'; mockCaptureAccess.mockResolvedValue({ generation: 1, groupId: baseConfig.groupId, signal: new AbortController().signal });
  mockIsAccessCurrent.mockReturnValue(true); mockJourneyProjection.mockResolvedValue(null);
  mockNavigationContext.mockResolvedValue({ actorId: baseConfig.actorId, hasMembership: true, sharingEnabled: true, session: null, target: null });
  mockKnownSession.mockResolvedValue(null);
  await startBackgroundJourney(baseConfig);
  const before = mockLiveActivity.endAllGroupActivities.mock.calls.length;
  await reconcileBackgroundNavigation(baseConfig.groupId);
  expect((await loadBackgroundJourney())?.powerMode).toBe('journey');
  expect(mockLiveActivity.endAllGroupActivities).toHaveBeenCalledTimes(before);
  mockKnownSession.mockResolvedValue({ id: 'older-session', status: 'completed' });
  await reconcileBackgroundNavigation(baseConfig.groupId);
  expect((await loadBackgroundJourney())?.powerMode).toBe('journey');
  mockKnownSession.mockResolvedValue({ id: baseConfig.navigationSessionId, status: 'cancelled' });
  await reconcileBackgroundNavigation(baseConfig.groupId);
  expect((await loadBackgroundJourney())?.powerMode).toBe('allDay');
});

it('drops navigation acquisition when the backend proves the active session has no open scoped destination', async () => {
  mockAppState.currentState = 'background'; mockCaptureAccess.mockResolvedValue({ generation: 1, groupId: baseConfig.groupId, signal: new AbortController().signal });
  mockIsAccessCurrent.mockReturnValue(true); mockJourneyProjection.mockResolvedValue(null);
  await startBackgroundJourney(baseConfig);
  mockNavigationContext.mockResolvedValue({ actorId: baseConfig.actorId, hasMembership: true, sharingEnabled: true,
    session: { id: baseConfig.navigationSessionId, status: 'active' }, target: null });
  await reconcileBackgroundNavigation(baseConfig.groupId);
  expect((await loadBackgroundJourney())?.powerMode).toBe('allDay');
});


it('downgrades GPS when an actor-scoped durable snapshot proves the current target was removed', async () => {
  mockAppState.currentState = 'background';
  mockCaptureAccess.mockResolvedValue({ generation: 1, groupId: baseConfig.groupId, signal: new AbortController().signal });
  mockIsAccessCurrent.mockReturnValue(true); mockJourneyProjection.mockResolvedValue(null);
  await startBackgroundJourney(baseConfig);
  mockJourneyProjection.mockResolvedValue({ canonicalDestinationId: baseConfig.destinationId, destination: null,
    gathering: { journeyPhase: 'en_route', activeDestinationId: baseConfig.destinationId, entityVersion: 2 } });
  mockNavigationContext.mockResolvedValue({ actorId: baseConfig.actorId, hasMembership: true, sharingEnabled: true, session: null, target: null });
  mockKnownSession.mockResolvedValue(null);
  await reconcileBackgroundNavigation(baseConfig.groupId);
  expect((await loadBackgroundJourney())?.powerMode).toBe('allDay');
});


it.each([null, baseConfig.target])('never replaces a newer local Start with a stale previous backend session target: %j', async target => {
  mockAppState.currentState = 'background';
  mockCaptureAccess.mockResolvedValue({ generation: 1, groupId: baseConfig.groupId, signal: new AbortController().signal });
  mockIsAccessCurrent.mockReturnValue(true); mockJourneyProjection.mockResolvedValue(null);
  const pending = { ...baseConfig, navigationSessionId: 'pending-local-request' };
  await startBackgroundJourney(pending);
  mockNavigationContext.mockResolvedValue({ actorId: baseConfig.actorId, hasMembership: true, sharingEnabled: true,
    session: { id: 'previous-server-session', status: 'active' }, target });
  mockKnownSession.mockResolvedValue(null);
  await reconcileBackgroundNavigation(baseConfig.groupId);
  expect(await loadBackgroundJourney()).toMatchObject({ navigationSessionId: 'pending-local-request', powerMode: 'journey' });
});

it('updates local Live Activity immediately when background GPS progress moves inside the 5s window', async () => {
  mockAppState.currentState = 'background';
  mockCaptureAccess.mockResolvedValue({ generation: 1, groupId: baseConfig.groupId, signal: new AbortController().signal });
  mockIsAccessCurrent.mockReturnValue(true);
  mockLiveActivity.updateAllGroupActivities.mockClear();
  mockListByGroup.mockResolvedValue([]);
  mockNavigationContext.mockResolvedValue({
    actorId: baseConfig.actorId, hasMembership: true, sharingEnabled: true,
    session: { id: baseConfig.navigationSessionId, status: 'active' }, target: baseConfig.target,
  });
  const baseNow = Date.now();
  await startBackgroundJourney({ ...baseConfig, sharingEnabled: true, initialDistanceM: 1000 });
  await mockTaskCallback.current!({ data: { locations: [location(baseNow, 25.006)] } });
  await mockTaskCallback.current!({ data: { locations: [location(baseNow + 1000, 25.004)] } });
  expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenCalledTimes(2);
  await mockTaskCallback.current!({ data: { locations: [location(baseNow + 2000, 25.004)] } });
  expect(mockLiveActivity.updateAllGroupActivities).toHaveBeenCalledTimes(2);
  const firstUpdate = (mockLiveActivity.updateAllGroupActivities.mock.calls[0] as unknown[])?.[0] as { progress?: number };
  const secondUpdate = (mockLiveActivity.updateAllGroupActivities.mock.calls[1] as unknown[])?.[0] as { progress?: number };
  expect((secondUpdate?.progress ?? 0)).toBeGreaterThan(firstUpdate?.progress ?? 0);
});

it('handles background projection, diagnostics, control-queue, and leader-completion edge paths safely', async () => {
  mockAppState.currentState = 'background';
  mockCaptureAccess.mockResolvedValue({ generation: 1, groupId: baseConfig.groupId, signal: new AbortController().signal });
  mockIsAccessCurrent.mockReturnValue(true);

  mockJourneyProjection.mockRejectedValueOnce(new Error('sqlite busy'));
  await expect(startBackgroundJourney({ ...baseConfig, requiresLeaderCompletion: true })).resolves.toBe('started');

  let releaseAccess: ((value: any) => void) | undefined;
  const accessValue = { generation: 1, groupId: baseConfig.groupId, signal: new AbortController().signal };
  mockCaptureAccess.mockImplementationOnce(() => new Promise(resolve => { releaseAccess = resolve; }));
  mockNavigationContext.mockResolvedValue({
    actorId: baseConfig.actorId, hasMembership: true, sharingEnabled: true,
    session: { id: baseConfig.navigationSessionId, status: 'active' }, target: baseConfig.target,
    navigationMemberIds: [baseConfig.actorId], arrivedMemberIds: [baseConfig.actorId], leaderId: baseConfig.actorId,
  });
  mockLiveActivity.completeGroupActivity.mockClear();
  const taskPromise = mockTaskCallback.current!({ data: { locations: [location(Date.now(), 25.004)] } });
  const queuedReconcile = reconcileBackgroundNavigation(baseConfig.groupId);
  for (let i = 0; i < 10 && !releaseAccess; i++) await Promise.resolve();
  releaseAccess?.(accessValue);
  await Promise.all([taskPromise, queuedReconcile]);
  expect(mockLiveActivity.completeGroupActivity).toHaveBeenCalledWith(baseConfig.navigationSessionId, baseConfig.destinationId);

  mockJourneyProjection.mockRejectedValueOnce(new Error('sqlite busy'));
  mockNavigationContext.mockResolvedValueOnce({
    actorId: baseConfig.actorId, hasMembership: true, sharingEnabled: true, session: null, target: null,
  });
  mockKnownSession.mockRejectedValueOnce(new Error('offline'));
  await expect(reconcileBackgroundNavigation(baseConfig.groupId)).resolves.toBeUndefined();

  mockNavigationContext.mockResolvedValueOnce({
    actorId: baseConfig.actorId, hasMembership: true, sharingEnabled: true,
    session: { id: 'other-session', status: 'active' }, target: baseConfig.target,
  });
  mockKnownSession.mockRejectedValueOnce(new Error('offline'));
  await expect(reconcileBackgroundNavigation(baseConfig.groupId)).resolves.toBeUndefined();

  mockDiagnostics.write.mockRejectedValue(new Error('disk full'));
  mockUpdateLiveActivity.mockRejectedValueOnce(new Error('network down'));
  mockFlushLocation.mockResolvedValueOnce({ retryScheduled: 0, discarded: 0, remaining: 0 });
  await mockTaskCallback.current!({ data: { locations: [location(Date.now() + 2000, 25.003)] } });
  await Promise.resolve();
  await mockTaskCallback.current!({ data: { locations: [location(Date.now() + 3000, 25.003)] } });
  await Promise.resolve();
  mockDiagnostics.write.mockResolvedValue(undefined);
});
