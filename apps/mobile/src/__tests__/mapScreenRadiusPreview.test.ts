import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import type { Destination, GroupState } from '../types';

const mockEmpty: never[] = [];
const mockAsync = jest.fn(async () => true);
const mockSetItem = jest.fn(async (_key: string, _value: string) => undefined);
const mockRenders = { screen: 0, mapCommits: 0 };
const mockPrefs = { ready: true, passiveCompanionMode: false, highAccuracy: false, sharingEnabled: false,
  obliqueLocate: false, liveActivityEnabled: false, meetRedMin: 5, gatherCardDefaultExpanded: false,
  gatherCardTitleMarquee: false, gatherCardMarqueeSpeed: 1, arrivalRadiusM: 50, dayColors: {},
  setSharingEnabled: jest.fn(), setMeetRedMin: jest.fn(), setHighAccuracy: jest.fn(), setLiveActivityEnabled: jest.fn(),
  setArrivalRadiusM: jest.fn(), setPassiveCompanionMode: jest.fn() };
const mockGroup = { lifecycle: null, state: null as GroupState | null, loading: false, error: null, loadError: null, refreshing: false,
  refresh: mockAsync, applyRecoverySnapshot: mockAsync, refreshLocalSnapshot: mockAsync, applyOptimisticGathering: jest.fn(), openOperations: mockEmpty,
  serverTimeOffsetMs: 0, emptyLocalSnapshot: false, dataSource: 'local' };
const mockDevice = { lifecycle: null, deviceCoords: { latitude: 25, longitude: 121 }, deviceAccuracyM: null, deviceCoordsAcceptedAtMs: null,
  appState: 'active', refreshDeviceLocation: mockAsync, consumeForegroundSample: jest.fn(), latestLocationSampleRef: { current: null } };
const mockSession = { membership: null, user: { id: 'actor' }, isAnonymous: false, isPro: false, premiumProjection: { personalPremiumActive: false },
  updateProfile: mockAsync, leaveGroup: jest.fn(), signOut: mockAsync, refreshEntitlement: mockAsync, setMembership: jest.fn() };
const mockTour = { tourActive: false, step: null, targetRect: null, onNext: jest.fn(), onPrev: jest.fn(),
  canGoPrev: false, transitioning: false, completing: false, reevaluate: jest.fn(), lifecycle: null };
const mockPower = {};
const mockT = (key: string) => key;
jest.mock('../state/groupSync', () => ({ syncGroup: jest.fn(), subscribeGroupSyncSnapshots: jest.fn(() => jest.fn()) }));
jest.mock('../screens/MapScreen/hooks/useGroupRole', () => ({ useGroupRole: () => ({ lifecycle: null, role: 'leader', isLeader: true,
  isMySubgroupLeader: false, canEditItinerary: true, roleContext: 'actor:group', markLeaderRevoked: jest.fn() }) }));
jest.mock('../screens/MapScreen/hooks/useRouteDraft', () => ({ useRouteDraft: () => ({ lifecycle: null, editorDestinations: mockEmpty,
  destinations: undefined, dailyAccommodations: mockEmpty, tripDays: 1, departureDate: undefined, setDestinations: jest.fn(), openEditor: jest.fn() }) }));
jest.mock('../screens/MapScreen/hooks/useGatheringWorkflow', () => ({ useGatheringWorkflow: () => ({ lifecycle: null, remoteArrivals: mockEmpty,
  gatherPointRequests: mockEmpty, setGatherPointRequests: jest.fn(), loadGatheringWorkflow: mockAsync, patchLocalArrival: jest.fn(),
  workflowContext: 'ctx', isWorkflowContextCurrent: () => true }) }));
const mockNav = { lifecycle: null, journeyActive: false,
  navigationStoppedLocally: false, navTarget: undefined as Destination | undefined, navTargetId: null as string | null, activePoint: null, journeyBusy: false, pendingLeaderTargetId: null,
  hasRequestedEnd: () => false, refreshStartFrame: jest.fn(), stopNavigation: mockAsync, stopRemovedDestination: mockAsync };
const mockLiveActivity = jest.fn();
jest.mock('../screens/MapScreen/hooks/useJourneyNavigation', () => ({ useJourneyNavigation: () => mockNav }));
jest.mock('../screens/MapScreen/hooks/useMapKitRoutes', () => ({ useMapKitRoutes: () => ({ lifecycle: null, selfRoute: null, memberRoutes: {}, selfRouteGeneration: 0 }) }));
jest.mock('../screens/MapScreen/hooks/usePersonalProgressSurfaces', () => ({ usePersonalProgressSurfaces: () => ({
  personalProgress: { progress: null, distanceMeters: null, etaSeconds: null, arrived: false, freshness: 'unknown' },
  gatheringCard: { distanceMeters: null, etaSeconds: null, progress: null }, liveActivityPayload: {} }) }));
jest.mock('../screens/MapScreen/hooks/useCarouselSelection', () => ({ useCarouselSelection: () => ({ lifecycle: null, selectedIndex: 0,
  setSelectedIndex: jest.fn(), travelMode: 'walk', setTravelMode: jest.fn(), selectedDestination: undefined }) }));
jest.mock('../screens/MapScreen/hooks/usePendingPlaceEntrance', () => ({ usePendingPlaceEntrance: () => ({ lifecycle: null, ready: false, progress: { value: 0 } }) }));
jest.mock('../screens/MapScreen/hooks/useGatherCardExpansion', () => ({ useGatherCardExpansion: () => ({ lifecycle: null, isCardExpanded: () => false,
  toggleCard: jest.fn(), collapseCard: jest.fn(), registerCardActivity: jest.fn(), expandCard: jest.fn(), pauseAutoCollapse: jest.fn(), resumeAutoCollapse: jest.fn() }) }));
jest.mock('../screens/MapScreen/hooks/useMeetTimeEditor', () => ({ useMeetTimeEditor: () => ({ lifecycle: null, meetTimeEditor: null,
  setMeetTimeEditor: jest.fn(), persistMeetTime: mockAsync, openMeetTimePicker: jest.fn(), openAndroidMeetDate: jest.fn() }) }));
jest.mock('../screens/MapScreen/hooks/useVisitHistory', () => ({ useVisitHistory: () => ({ lifecycle: null, historyGroups: mockEmpty, loadHistory: mockAsync }) }));
jest.mock('../screens/MapScreen/hooks/useStragglerReporting', () => ({ useStragglerReporting: () => ({ lifecycle: null, stragglers: mockEmpty }) }));
jest.mock('../screens/MapScreen/hooks/useCoordinationRequests', () => ({ useCoordinationRequests: () => ({ lifecycle: null, requests: mockEmpty }) }));
jest.mock('../screens/MapScreen/hooks/useGatheringCompletion', () => ({ useGatheringCompletion: () => ({ promptCompleteAfterArrival: jest.fn() }) }));
const mockGroupActions = { goHomeCreateOrJoin: jest.fn(), openProfile: jest.fn() };
jest.mock('../screens/MapScreen/hooks/useGroupActions', () => ({ useGroupActions: () => mockGroupActions }));
jest.mock('../screens/MapScreen/hooks/useSubgroupActions', () => ({ useSubgroupActions: () => ({ lifecycle: null, subgroups: mockEmpty,
  pendingInvites: mockEmpty, sentInvites: mockEmpty }) }));
jest.mock('../screens/MapScreen/hooks/useItineraryMutations', () => ({ useItineraryMutations: () => ({}) }));
jest.mock('../screens/MapScreen/hooks/useAccountActions', () => ({ useAccountActions: () => ({}) }));
jest.mock('../screens/MapScreen/hooks/useMemberPresence', () => ({ useMemberPresence: () => ({ lifecycle: null, flock: mockEmpty,
  statusMenuItems: mockEmpty, myStatusKind: 'available' }) }));
jest.mock('../screens/MapScreen/hooks/useStoreEntitlements', () => ({ useStoreEntitlements: () => ({ lifecycle: null }) }));
jest.mock('../components/WaveLoading', () => ({ __esModule: true, default: 'mock-view' }));
jest.mock('../components/DestinationSearch', () => ({ __esModule: true, default: 'mock-view' }));
jest.mock('../components/DestinationReorderList', () => ({ __esModule: true, default: 'mock-view' }));
jest.mock('../components/QuickCommandsCard', () => ({ __esModule: true, default: 'mock-view' }));
jest.mock('../components/CustomQuickCommandSheet', () => ({ __esModule: true, default: 'mock-view' }));
jest.mock('../components/OverlaySheet', () => ({ __esModule: true, default: 'mock-view' }));
jest.mock('../components/PaywallSheet', () => ({ __esModule: true, default: 'mock-view' }));
jest.mock('../components/KmlImportSheet', () => ({ __esModule: true, default: 'mock-view' }));
jest.mock('../components/CoordinateDestinationSheet', () => ({ __esModule: true, default: 'mock-view' }));
jest.mock('../components/FeedbackSheet', () => ({ __esModule: true, default: 'mock-view' }));
jest.mock('../components/AmicroButton', () => ({ __esModule: true, default: 'mock-view', AmicroButton: 'mock-view' }));
jest.mock('../components/HitherText', () => ({ __esModule: true, default: 'mock-view', HitherText: 'mock-view' }));
jest.mock('../components/MapRecenterControl', () => ({ __esModule: true, default: 'mock-view' }));
jest.mock('../components/SwiftUIGlassSurface', () => ({ __esModule: true, default: 'mock-view' }));
jest.mock('../screens/MapScreen/components/PassiveCompanionPanel', () => ({ __esModule: true, default: 'mock-view', PassiveCompanionPanel: 'mock-view' }));
jest.mock('../screens/MapScreen/components/FlockRow', () => ({ __esModule: true, default: 'mock-view', FlockRow: 'mock-view' }));
jest.mock('../screens/MapScreen/components/MeetTimeSheet', () => ({ __esModule: true, default: 'mock-view', MeetTimeSheet: 'mock-view' }));
jest.mock('../screens/MapScreen/components/InviteTeammateSheet', () => ({ __esModule: true, default: 'mock-view', InviteTeammateSheet: 'mock-view' }));
jest.mock('../screens/MapScreen/components/HistorySheet', () => ({ __esModule: true, default: 'mock-view', HistorySheet: 'mock-view' }));
jest.mock('../screens/MapScreen/components/ArrivalTimeSheet', () => ({ __esModule: true, default: 'mock-view', ArrivalTimeSheet: 'mock-view' }));
jest.mock('../screens/MapScreen/components/ArrivalManageSheet', () => ({ __esModule: true, default: 'mock-view', ArrivalManageSheet: 'mock-view' }));
jest.mock('../screens/MapScreen/components/MemberInboxSheet', () => ({ __esModule: true, default: 'mock-view', MemberInboxSheet: 'mock-view' }));
jest.mock('../screens/MapScreen/components/InviteMembersOverlay', () => ({ __esModule: true, default: 'mock-view', InviteMembersOverlay: 'mock-view' }));
jest.mock('../screens/MapScreen/components/RouteEditorSheet', () => ({ __esModule: true, default: 'mock-view', RouteEditorSheet: 'mock-view' }));
jest.mock('../screens/MapScreen/components/GatheringCarousel', () => ({ __esModule: true, default: 'mock-view', GatheringCarousel: 'mock-view' }));
jest.mock('../screens/MapScreen/components/AddPlaceConfirmCard', () => ({ __esModule: true, default: 'mock-view', AddPlaceConfirmCard: 'mock-view' }));
jest.mock('../screens/MapScreen/components/D6HomeChrome', () => ({
  D6HomeChrome: (props: Record<string, unknown>) => {
    mockRenders.screen++;
    return require('react').createElement('home-chrome', props);
  },
  D6Surface: 'home-surface', D6IconButton: 'home-button',
  D6_ACCENT: '#4C6FFF', d6ChromeStyles: {}, useD6Numbers: () => undefined, d6DayColor: () => '#A35FC9',
}));
jest.mock('../components/SheetPresentation', () => ({ __esModule: true, PRESENTED_SHEET_CONTENT_TOP: 0,
  default: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => visible ? require('react').createElement('sheet', null, children) : null }));
jest.mock('../components/SheetHeaderAction', () => ({ __esModule: true, default: 'sheet-header-action' }));
jest.mock('../components/ScrollEdgeFade', () => ({ EdgeFadeScrollView: 'EdgeFadeScrollView', ScrollEdgeFade: 'ScrollEdgeFade' }));
jest.mock('../components/SystemToggle', () => ({ __esModule: true, default: 'system-toggle' }));
jest.mock('@react-native-community/slider', () => ({ __esModule: true, default: 'slider' }));
jest.mock('react-native-gesture-handler', () => ({ Gesture: {}, GestureDetector: 'gesture-detector' }));
jest.mock('../screens/MapScreen/components/D6RoutePane', () => ({ D6RoutePane: 'itinerary' }));
jest.mock('../screens/MapScreen/components/D6MembersPane', () => ({ D6MembersPane: 'team' }));
jest.mock('../screens/MapScreen/components/QuickCommandGrid', () => ({ QuickCommandGrid: 'commands' }));
jest.mock('../screens/MapScreen/hooks/useD6TravelMode', () => ({
  useD6TravelMode: () => ({ selectedMode: 'auto', mode: 'walk', etaSeconds: null, etaByMode: {}, lifecycle: null }),
}));
jest.mock('../screens/MapScreen/components/ToolsPane', () => ({ __esModule: true, default: 'mock-view', ToolsPane: 'mock-view' }));
jest.mock('../screens/MapScreen/components/RoutePane', () => ({ __esModule: true, default: 'mock-view', RoutePane: 'mock-view' }));
jest.mock('../screens/MapScreen/components/MembersPane', () => ({ __esModule: true, default: 'mock-view', MembersPane: 'mock-view' }));
jest.mock('../screens/MapScreen/components/SettingsOverlay', () => ({ __esModule: true, default: 'mock-view', SettingsOverlay: 'mock-view' }));
jest.mock('../screens/MapScreen/components/ProfileOverlay', () => ({ __esModule: true, default: 'mock-view', ProfileOverlay: 'mock-view' }));
jest.mock('../screens/MapScreen/components/SheetPaneTabs', () => ({ __esModule: true, default: 'mock-view', SheetPaneTabs: 'mock-view' }));
jest.mock('../screens/MapScreen/components/StorePane', () => ({ __esModule: true, default: 'mock-view', StorePane: 'mock-view' }));
jest.mock('../screens/MapScreen/components/DepartureFlow', () => ({ DepartureFlow: 'departure-flow' }));
jest.mock('../components/AccountSheet', () => ({ __esModule: true, default: 'mock-view' }));
jest.mock('react-native', () => ({
  View: 'view', Text: 'text', TextInput: 'text-input', ScrollView: 'scroll-view', Pressable: 'pressable',
  Platform: { OS: 'ios' }, UIManager: {}, Alert: { alert: jest.fn() },
  Linking: { openSettings: mockAsync, getInitialURL: async () => null, addEventListener: () => ({ remove: jest.fn() }) },
  Animated: { Value: class { constructor(public value: number) {} setValue(value: number) { this.value = value; } stopAnimation() {} },
    View: 'animated-view', timing: () => ({}), sequence: () => ({ start: jest.fn(), stop: jest.fn() }) },
  LayoutAnimation: { configureNext: jest.fn(), Presets: {} },
  Keyboard: { addListener: () => ({ remove: jest.fn() }), dismiss: jest.fn() },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: jest.fn() }) },
  AccessibilityInfo: { isReduceMotionEnabled: async () => false, addEventListener: () => ({ remove: jest.fn() }) },
  StyleSheet: { create: (value: unknown) => value, absoluteFillObject: {}, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1, scale: 1 }),
}));
jest.mock('react-native-reanimated', () => {
  const { install } = require('../../test/headless/host.cjs');
  const { createStrict } = require('../../test/headless/runtime.cjs');
  const modules = new Map<string, unknown>();
  const fatal = (message: string) => { throw new Error(message); };
  install({
    jest: { doMock: (name: string, factory: () => unknown) => modules.set(name, factory()) },
    spec: { platform: 'ios' }, strict: createStrict(fatal), fatal, appState: {}, alertQueue: [],
  });
  return modules.get('react-native-reanimated');
});
jest.mock('react-native-maps', () => {
  const React = require('react');
  class MapView extends React.Component<{ children?: React.ReactNode }> {
    animateToRegion() {}
    animateCamera() {}
    setCamera() {}
    fitToCoordinates() {}
    async getCamera() { return {}; }
    render() { return React.createElement('map-view', null, this.props.children); }
  }
  return { __esModule: true, default: MapView, Marker: 'map-marker', Polyline: 'map-polyline', Circle: 'map-circle' };
});
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'icon' }));
jest.mock('expo-clipboard', () => ({}));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (callback: React.EffectCallback) => jest.requireActual<typeof React>('react').useEffect(callback, [callback]),
  useIsFocused: () => true,
}));
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(async () => null), setItem: mockSetItem }));
jest.mock('../components/BottomSheet', () => ({ __esModule: true, default: 'bottom-sheet', sheetBottomOffset: () => 0 }));
jest.mock('../state/SessionContext', () => ({ useSession: () => mockSession }));
jest.mock('../state/PreferencesContext', () => ({ usePreferences: () => mockPrefs,
  useTheme: () => ({ colors: { accent: '#123456' }, themeName: 'day' }), ARRIVAL_RADIUS_MIN_M: 30, ARRIVAL_RADIUS_MAX_M: 300 }));
jest.mock('../state/useGroupState', () => ({ useGroupState: () => mockGroup }));
jest.mock('../state/useNavigationSession', () => ({ useNavigationSession: () => ({ lifecycle: null, session: null, loading: false, error: null, refresh: mockAsync, ack: mockAsync }) }));
jest.mock('../state/useOrganizerExceptions', () => ({ useOrganizerExceptions: () => ({ lifecycle: null, exceptions: mockEmpty }) }));
jest.mock('../screens/MapScreen/hooks/useMemberInbox', () => ({ useMemberInbox: () => ({
  lifecycle: null, requests: mockEmpty, seen: {}, markSeen: jest.fn(), removeRequest: jest.fn(),
}) }));
jest.mock('../state/useLiveActivity', () => ({ LiveActivityRuntime: (props: Record<string, unknown>) => {
  mockLiveActivity(props);
  return null;
} }));
jest.mock('../state/useForegroundReconcile', () => ({ useForegroundReconcile: () => null , useRealtimeRepairInterval: () => [30_000, () => undefined] }));
jest.mock('../screens/MapScreen/hooks/useDeviceLocation', () => ({ useDeviceLocation: () => mockDevice }));
jest.mock('../screens/MapScreen/styles', () => ({ makeStyles: () => ({}) }));
jest.mock('../state/runtimePowerState', () => ({ subscribeRuntimePowerState: () => () => undefined, getRuntimePowerState: () => mockPower,
  optionalVisualsAllowed: () => true }));
jest.mock('../state/foregroundUi', () => ({
  useVisibleUi: () => true, isVisibleUi: () => true, useForegroundUi: () => true, isForegroundUi: () => true, subscribeForegroundUi: () => () => undefined,
  useForegroundClock: () => ({ now: Date.now(), lifecycle: null }),
}));
jest.mock('../a11y/useFontScaleBucket', () => ({ useFontLayout: () => ({ bucket: 'normal', scale: 1, textScale: 1, boldText: false, s: (n: number) => n }) }));
jest.mock('../i18n', () => ({ useTranslation: () => ({ t: mockT, language: 'en' }) }));
jest.mock('../featureTour', () => ({ useGroupFeatureTour: () => mockTour, useRouteReorderTour: () => mockTour,
  holeKindForTarget: jest.fn(), pickTourDestinationId: () => null, tourDestinationIndex: () => 0,
  ADD_PLACE_TOUR_STEPS: [], ROUTE_REORDER_TOUR_STEPS: [], expectedSheetChromeTop: () => 0,
  isSheetTourTarget: () => false, snapTourRectY: jest.fn(), routeTourScrollOffset: () => 0,
  readAddPlaceTourCompletedLocal: async () => true, retryPendingAddPlaceTourAccountSync: mockAsync,
  GroupFeatureTourOverlay: 'tour-overlay' }));
jest.mock('../state/coreDataSync', () => ({ getCoreOperationOutbox: () => ({ listByGroup: async () => [] }),
  subscribeCoreOutboxChanges: () => () => undefined }));
jest.mock('../state/arrivalSync', () => ({ projectArrivals: () => mockEmpty, projectPersonalArrivals: () => mockEmpty,
  personalArrivalEvent: () => undefined, enqueueArrival: mockAsync, syncArrival: mockAsync }));
jest.mock('../state/energyObservability', () => ({ energyObservability: { mountWorkload: () => jest.fn(), setTrackingMode: jest.fn(), event: jest.fn(),
  increment: (name: string) => { if (name === 'render') mockRenders.mapCommits++; } } }));
jest.mock('../state/backgroundJourney', () => ({ stopBackgroundJourney: mockAsync }));
jest.mock('../state/backgroundLocationRefresh', () => ({ consumePendingLocationPermission: async () => false,
  recoverPendingLocationRefreshes: mockAsync, rememberPendingLocationPermission: mockAsync }));
jest.mock('../state/locationSharingSync', () => ({ hydrateLocationSharing: mockAsync, rememberLocationSharing: mockAsync, syncLocationSharing: mockAsync }));
jest.mock('../state/locationOutbox', () => ({ purgeLocationOutbox: mockAsync }));
jest.mock('../state/locationPrivacy', () => ({ captureLocationAccess: mockAsync }));
jest.mock('../native/maps', () => ({ platformizedMapViewProps: () => ({}), platformizedMapLifecycle: () => () => undefined }));
jest.mock('../native/mapTransitDefaults', () => ({ defaultMapTransitProps: () => ({}) }));
jest.mock('../native/d6Pane', () => ({ NativeD6SurfaceView: null, NativeD6PaneView: null, nativeD6PaneAvailable: false }));
jest.mock('../native/appIntents', () => ({ subscribeInvocations: () => () => undefined }));
jest.mock('../native/backgroundLocation', () => ({ prepareNativeJourneyLocation: mockAsync }));
jest.mock('../state/journeyNotifications', () => ({ notifyJourneyOperator: mockAsync, notifyJourneyApproach: mockAsync }));
jest.mock('../state/diagnostics', () => ({ diagnostics: { write: mockAsync } }));
jest.mock('../native/location', () => ({
  requestPermission: mockAsync,
  getNavigationStartLocation: async () => ({ kind: 'available', fix: null }),
}));
jest.mock('../native', () => ({ location: { getPermissionState: async () => ({ backgroundStatus: 'granted' }) },
  notifications: { addForegroundListener: () => () => undefined } }));
jest.mock('../api/client', () => ({ listFavoritePlaces: async () => mockEmpty }));
jest.mock('../api/demo', () => ({ isDemoGroup: () => false }));
jest.mock('../utils/activityLog', () => ({ logEvent: jest.fn(), logError: jest.fn() }));
jest.mock('../utils/haptics', () => ({ lightTap: jest.fn(), mediumTap: jest.fn(), selectionTick: jest.fn(), alertBuzz: jest.fn() }));
jest.mock('../utils/confirm', () => ({ confirmAction: jest.fn() }));
jest.mock('../entitlements', () => ({ countOpenDestinations: () => 0, shouldBlockNewDestination: () => false }));

const { default: MapScreen }: typeof import('../screens/MapScreen') = require('../screens/MapScreen');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const isHost = (node: ReactTestInstance, type: string) => (node.type as unknown) === type;

const STOP: Destination = { id: 'stop-1', title: 'Harbour gate', order: 0, day: 1, coordinates: { latitude: 25.03, longitude: 121.56 } };

it('moves the map arrival circle with each radius slider tick without re-rendering MapScreen, and saves on release', async () => {
  mockGroup.state = { group: { id: 'group', name: 'Group', inviteCode: 'ABCDEF', createdBy: 'actor', journeyStatus: 'paused',
    stragglerAlerts: false, stragglerThresholdM: 500 }, members: [], subgroups: [], destinations: [STOP] } as unknown as GroupState;
  const navigation = { dispatch: jest.fn(), navigate: jest.fn(), addListener: jest.fn(() => jest.fn()), setParams: jest.fn(), setOptions: jest.fn() };
  const props = { route: { key: 'map', name: 'Map' as const, params: { groupId: 'group' } }, navigation } as never;
  let tree: ReactTestRenderer | undefined;
  try {
    await act(async () => { tree = create(React.createElement(MapScreen, props)); });
    const root = () => tree!.root;
    const homePresentation = () => root().findAll(node => typeof node.type !== 'string' && node.props.homePresentation)[0].props.homePresentation;
    const circleRadius = () => root().findByType('map-circle' as never).props.radius;
    const slider = () => root().findByProps({ accessibilityLabel: 'Arrival radius in metres' });
    const radiusRow = () => root().findAll(node => isHost(node, 'pressable') && node.props.accessibilityLabel === 'Arrival radius')[0];
    const radiusLabel = () => radiusRow().findAll(node => isHost(node, 'mock-view')).map(node => node.children.join('')).join(' ');
    const tick = (meters: number) => act(async () => { slider().props.onValueChange(meters); });

    await act(async () => { homePresentation().onStopPress(STOP); });
    await act(async () => { radiusRow().props.onPress(); });
    expect(circleRadius()).toBe(50);

    // The chrome probe renders whenever MapScreen does; the commit meter counts real GroupMap commits.
    const settled = { ...mockRenders };
    for (const meters of [60, 70, 80, 90, 100]) {
      await tick(meters);
      expect(circleRadius()).toBe(meters);
    }
    expect(mockRenders).toEqual(settled);

    await act(async () => { slider().props.onSlidingComplete(100); });
    expect(mockRenders.screen).toBeGreaterThan(settled.screen);
    expect(mockRenders.mapCommits).toBeGreaterThan(settled.mapCommits);
    expect(circleRadius()).toBe(100);
    expect(slider().props.value).toBe(100);
    expect(radiusLabel()).toContain('100 m');
    expect(mockSetItem).toHaveBeenLastCalledWith('hither.home.arrivalRadius:actor:group', JSON.stringify({ 'stop-1': 100 }));

    await tick(150);
    expect(radiusLabel()).toContain('150 m');
    expect(circleRadius()).toBe(150);
    const automatic = slider().parent!.findAll(node => isHost(node, 'pressable') && node.props.accessibilityLabel === 'Automatic');
    expect(automatic).toHaveLength(1);
    await act(async () => { automatic[0].props.onPress(); });
    expect(circleRadius()).toBe(50);
    expect(radiusLabel()).toContain('Automatic');
    expect(mockSetItem).toHaveBeenLastCalledWith('hither.home.arrivalRadius:actor:group', JSON.stringify({}));

    const beforeRerender = { presentation: homePresentation(), screen: mockRenders.screen, mapCommits: mockRenders.mapCommits };
    await act(async () => { tree!.update(React.createElement(MapScreen, props)); });
    expect(mockRenders.screen).toBeGreaterThan(beforeRerender.screen);
    expect(homePresentation()).toBe(beforeRerender.presentation);
    expect(mockRenders.mapCommits).toBe(beforeRerender.mapCommits);
  } finally {
    act(() => tree?.unmount());
  }
});

it('hides the map arrival circle while going unless editing radius, marks anyArrived inside radius, and starts meet-countdown Live Activity near meet time', async () => {
  const meetAt = new Date(Date.now() + 3 * 60_000).toISOString();
  const nearStop: Destination = {
    ...STOP,
    coordinates: { latitude: 25, longitude: 121 },
    meetAt,
    meetRedMinutes: 10,
  };
  mockNav.journeyActive = true;
  mockNav.navTarget = nearStop;
  mockNav.navTargetId = nearStop.id;
  mockPrefs.liveActivityEnabled = true;
  mockPrefs.sharingEnabled = true;
  mockSession.isPro = true;
  mockLiveActivity.mockClear();
  mockGroup.state = {
    group: {
      id: 'group', name: 'Group', inviteCode: 'ABCDEF', createdBy: 'actor', journeyStatus: 'going',
      activeDestinationId: nearStop.id, stragglerAlerts: false, stragglerThresholdM: 500,
    },
    members: [{
      userId: 'actor', role: 'leader', nickname: 'Alex', avatar: 'A', avatarColor: '#34C759',
      coordinates: { latitude: 25, longitude: 121 }, updatedAt: new Date().toISOString(),
    }],
    subgroups: [],
    destinations: [nearStop],
  } as unknown as GroupState;
  const navigation = { dispatch: jest.fn(), navigate: jest.fn(), addListener: jest.fn(() => jest.fn()), setParams: jest.fn(), setOptions: jest.fn() };
  const props = { route: { key: 'map', name: 'Map' as const, params: { groupId: 'group' } }, navigation } as never;
  let tree: ReactTestRenderer | undefined;
  try {
    await act(async () => { tree = create(React.createElement(MapScreen, props)); });
    const root = () => tree!.root;
    const chrome = root().findByType('home-chrome' as never);
    expect(chrome.props.anyArrived).toBe(true);
    expect(chrome.props.memberFaces).toHaveLength(1);
    expect(root().findAllByType('map-circle' as never)).toHaveLength(0);

    const homePresentation = () => root().findAll(node => typeof node.type !== 'string' && node.props.homePresentation)[0].props.homePresentation;
    await act(async () => { homePresentation().onStopPress(nearStop); });
    expect(root().findAllByType('map-circle' as never)).toHaveLength(0);

    const radiusRow = () => root().findAll(node => isHost(node, 'pressable') && node.props.accessibilityLabel === 'Arrival radius')[0];
    await act(async () => { radiusRow().props.onPress(); });
    expect(root().findAllByType('map-circle' as never)).toHaveLength(1);

    mockNav.journeyActive = false;
    mockNav.navTarget = undefined;
    mockNav.navTargetId = null;
    mockGroup.state = {
      ...mockGroup.state!,
      group: { ...mockGroup.state!.group, journeyStatus: 'paused', activeDestinationId: undefined },
    };
    await act(async () => { tree!.update(React.createElement(MapScreen, props)); });
    const liveProps = mockLiveActivity.mock.calls.at(-1)?.[0] as {
      active?: boolean;
      state?: { phase?: string; gatheringTitle?: string };
    } | undefined;
    expect(liveProps?.active).toBe(true);
    expect(liveProps?.state?.phase).toBe('meetCountdown');
    expect(liveProps?.state?.gatheringTitle).toBe(nearStop.title);
  } finally {
    mockNav.journeyActive = false;
    mockNav.navTarget = undefined;
    mockNav.navTargetId = null;
    mockPrefs.liveActivityEnabled = false;
    mockPrefs.sharingEnabled = false;
    mockSession.isPro = false;
    act(() => tree?.unmount());
  }
});
