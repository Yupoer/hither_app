import { d6TravelOrigin } from './MapScreen/d6TravelMode';
import { MapBackgroundLocationResource } from './MapScreen/MapBackgroundLocationResource';
import {
  MapJourneyBaselineResource,
  MapJourneyDepartedResource,
  MapJourneyStickyResource,
  useMapJourneyProgressPublication,
  type MapJourneyBaselineInput,
} from './MapScreen/MapJourneyProgressResources';
import { MapAddPlaceTourResource } from './MapScreen/MapAddPlaceTourResource';
import { MapArrivalCardsResource } from './MapScreen/MapArrivalCardsResource';
import { MapForegroundArrivalResource } from './MapScreen/MapForegroundArrivalResource';
import { MapAccessLossResource, MapRouteOpenResource, HomeRadiusPreferences, HomeTransientNotice, HomeChromeLinks } from './MapScreen/MapScreenChromeResources';
import {
  MapArrivalOutboxResource,
  MapPendingRefreshResource,
  MapCardWorkloadResource,
  MapKmlQuotaResource,
  MapConfirmKeyboardResource,
  MapAccountPlacesResource,
  MapNavigationStartFrameResource,
  MapSharingHydrationResource,
  MapNavigationAckResource,
  MapTrackingModeResource,
  MapRouteCameraResource,
  MapProgressDeadlineResource,
  MapApproachNoticeResource,
  MapPermissionRecoveryResource,
  MapRouteScopePreferenceResource,
} from './MapScreen/MapScreenResources';
import { useMemberPresence } from './MapScreen/hooks/useMemberPresence';
import { useMapScopeControls } from './MapScreen/hooks/useMapScopeControls';
import { useGatheringCompletion } from './MapScreen/hooks/useGatheringCompletion';
import { reconcileRouteOnOpen } from '../utils/routeOpenSync';
import { foregroundLocationConfiguration, isForegroundLocationState, locationStaleAfterMs } from '../utils/locationPolicy';
import WaveLoading from '../components/WaveLoading';
import { MotionView } from '../components/MotionView';
import { useMountEffect } from '../hooks/useMountEffect';
import { useForegroundReconcile } from '../state/useForegroundReconcile';
import { refreshTeamLocations } from '../utils/refreshTeamLocations';
import { syncGroup } from '../state/groupSync';
import { showAppNotice } from '../state/appNotice';
import { captureLocationAccess, isLocationAccessCurrent } from '../state/locationPrivacy';

import { rememberLocationSharing, syncLocationSharing } from '../state/locationSharingSync';
import React, {
  useCallback,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  startTransition,
} from 'react';
import {
  ActivityIndicator,
  AccessibilityInfo,
  Alert,
  AppState,
  Keyboard,
  LayoutAnimation,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  UIManager,
  useWindowDimensions,
  View,
} from 'react-native';
import { AppText as Text } from '../components/AppText';
import Pressable from '../components/MotionPressable';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useAnimatedReaction,
  runOnJS,
  interpolate,
  Extrapolation,
  ReduceMotion,
  withSpring,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { D6HomeChrome, d6ChromeStyles, d6DayColor, useD6Numbers, type D6Journey, type D6Pane } from './MapScreen/components/D6HomeChrome';
import { D6RoutePane, type D6RoutePaneProps, type D6RouteSelection } from './MapScreen/components/D6RoutePane';
import { D6AddPlace, D6StopCard, defaultD6Departure, type D6StopEditor } from './MapScreen/components/D6StopCards';
import { createSelfSampleSource, D6MembersPane, type D6MembersPaneProps } from './MapScreen/components/D6MembersPane';
import { D6CommandsSheet } from './MapScreen/components/D6CommandsSheet';
import { D6_MEMBER_STATUS_COLORS, getD6MemberStatus, getD6SubgroupPresentation } from './MapScreen/d6TeamPresentation';
import { useD6TravelMode } from './MapScreen/hooks/useD6TravelMode';
import { recordMotionSample } from '../state/journeyMotion';
import { getLearnedWalkingSpeedMps, subscribeWalkingPace } from '../state/walkingPace';
import { DEFAULT_WALKING_SPEED_MPS } from '../utils/walkingPace';
import { liveFootprints, liveFootprintRoutes, readFootprints, recordFootprint, recordFootprintRoute, subscribeFootprints, summarizeFootprints,
  type FootprintPoint } from '../state/journeyFootprints';
import { filterFootprintTrail } from '../utils/footprintFilter';
import { clampEtaToPhysicalBound } from '../utils/etaSmoothing';
import { footprintReplaySpeed } from '../utils/footprintTrail';
import { D6FootprintReview } from './MapScreen/components/D6FootprintReview';
import type { SettingsPage } from './MapScreen/components/SettingsOverlay';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { useVisibleUi, isForegroundUi, subscribeForegroundUi } from '../state/foregroundUi';
import { useNearMeeting } from '../state/useNearMeeting';
import GroupMap, { type GroupMapHandle, type GroupMapCameraState } from '../components/GroupMap';
import { createArrivalRadiusPreview } from '../components/arrivalRadiusPreview';
import { PLACE_ALTITUDE, PLACE_ZOOM, type VisibleBand } from '../components/mapCameraMath';
import { D6_SURFACE_SOLID_COLOR, MAP_ISLAND_ACTION_HEIGHT, MAP_ISLAND_BOTTOM_INSET, MAP_ISLAND_HEIGHT, MAP_SHEET_PANE_TABS_HEIGHT } from '../components/mapSheetChrome';
import {
  cameraAfterSuccessfulAdd,
  cameraOnLongPress,
  cameraOnSearchPick,
} from '../utils/mapCameraFlow';
import { notifyJourneyOperator } from '../state/journeyNotifications';
import { sortGatherRequestsFifo } from '../utils/gatherRequestInbox';
import DestinationSearch from '../components/DestinationSearch';
import DestinationReorderList from '../components/DestinationReorderList';
import { getRuntimePowerState, subscribeRuntimePowerState } from '../state/runtimePowerState';
import QuickCommandsCard from '../components/QuickCommandsCard';
import CustomQuickCommandSheet from '../components/CustomQuickCommandSheet';
import BottomSheet, { sheetBottomOffset } from '../components/BottomSheet';
import OverlaySheet from '../components/OverlaySheet';
import PaywallSheet from '../components/PaywallSheet';
import { PAID_CONTENT_ENABLED, STORE_ENABLED } from '../config/paidContent';
import KmlImportSheet from '../components/KmlImportSheet';
import CoordinateDestinationSheet from '../components/CoordinateDestinationSheet';
import type { CoordinateDestinationInput } from '../utils/coordinateDestination';
import FeedbackSheet from '../components/FeedbackSheet';
import { AmicroButton } from '../components/AmicroButton';
import NativeGlassButton from '../components/NativeGlassButton';
import { HitherText } from '../components/HitherText';
import MapRecenterControl from '../components/MapRecenterControl';
import SwiftUIGlassSurface from '../components/SwiftUIGlassSurface';
import { deriveCardNavFlags, resolveNavCommand } from '../utils/gatherCommand';

import {
  ARRIVAL_CARD_EXIT_MS,
  ARRIVAL_EFFECT_HOLD_MS,
  PERSONAL_ARRIVAL_CELEBRATE_MS,
  armCelebrateClearTimer,
  beginArrivalCardExit,
  cancelCelebrateClearTimer,
  mergeExitingDestinations,
  type ArrivalCardExitRecord,
  type CelebrateClearStore,
} from '../utils/arrivalCardExit';
import {
  overlayPersonalOnTeamState,
  projectTeamGatheringState,
} from '../utils/teamGatheringState';
import { useFontLayout } from '../a11y/useFontScaleBucket';
import { useSession } from '../state/SessionContext';
import {
  usePreferences,
  useTheme,
  ARRIVAL_RADIUS_MIN_M,
  ARRIVAL_RADIUS_MAX_M,
} from '../state/PreferencesContext';
import { avatarColorForGroup, avatarForGroup, displayMemberAvatar } from '../constants/avatars';
import { computeAdaptiveLayout } from '../utils/adaptiveLayout';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import type { CoreOperation } from '../types/coreData';
import { getCoreOperationOutbox } from '../state/coreDataSync';
import { effectiveArrivalForOperation, enqueueAutomaticArrival, enqueueArrival, syncArrival, projectArrivals, projectPersonalArrivals, personalArrivalEvent } from '../state/arrivalSync';
import { buildPassiveCompanionModel } from '../utils/passiveCompanion';
import { runUiAction } from '../utils/uiAction';
import { useTranslation, type TranslationKey } from '../i18n';
import { PassiveCompanionPanel } from './MapScreen/components/PassiveCompanionPanel';
import { useDeviceLocation } from './MapScreen/hooks/useDeviceLocation';
import { useCarouselSelection } from './MapScreen/hooks/useCarouselSelection';
import { useJourneyNavigation } from './MapScreen/hooks/useJourneyNavigation';
import { useMapKitRoutes } from './MapScreen/hooks/useMapKitRoutes';
import { usePersonalProgressSurfaces } from './MapScreen/hooks/usePersonalProgressSurfaces';
import { usePendingPlaceEntrance } from './MapScreen/hooks/usePendingPlaceEntrance';
import { useHomeAddSession, type HomeAddDismissal } from './MapScreen/hooks/useHomeAddSession';

import { useGatherCardExpansion } from './MapScreen/hooks/useGatherCardExpansion';
import { FlockRow } from './MapScreen/components/FlockRow';
import { arrivalErrorMessage } from '../utils/mapFormatters';
import { MeetTimeSheet } from './MapScreen/components/MeetTimeSheet';
import { useMeetTimeEditor } from './MapScreen/hooks/useMeetTimeEditor';
import { InviteTeammateSheet } from './MapScreen/components/InviteTeammateSheet';
import { HistorySheet } from './MapScreen/components/HistorySheet';
import { ArrivalTimeSheet } from './MapScreen/components/ArrivalTimeSheet';
import { ArrivalManageSheet } from './MapScreen/components/ArrivalManageSheet';
import { MemberInboxSheet } from './MapScreen/components/MemberInboxSheet';
import { useMemberInbox } from './MapScreen/hooks/useMemberInbox';
import { inboxNoticeId, projectMemberInbox, type MemberInboxEntry } from './MapScreen/memberInbox';
import { InviteMembersOverlay } from './MapScreen/components/InviteMembersOverlay';
import { RouteEditorSheet } from './MapScreen/components/RouteEditorSheet';
import { GatheringCarousel } from './MapScreen/components/GatheringCarousel';
import { AddPlaceConfirmCard } from './MapScreen/components/AddPlaceConfirmCard';
import { ToolsPane } from './MapScreen/components/ToolsPane';
import { RoutePane } from './MapScreen/components/RoutePane';
import { MembersPane } from './MapScreen/components/MembersPane';
import { persistedReorderUpdates } from './MapScreen/itineraryReorder';
import { useItineraryMutations } from './MapScreen/hooks/useItineraryMutations';
import { useStoreEntitlements } from './MapScreen/hooks/useStoreEntitlements';
import { useAccountActions } from './MapScreen/hooks/useAccountActions';
import { useGroupActions } from './MapScreen/hooks/useGroupActions';
import { useStragglerReporting } from './MapScreen/hooks/useStragglerReporting';
import { useVisitHistory } from './MapScreen/hooks/useVisitHistory';
import { useGatheringWorkflow } from './MapScreen/hooks/useGatheringWorkflow';
import { useGroupRole } from './MapScreen/hooks/useGroupRole';
import { useSubgroupActions } from './MapScreen/hooks/useSubgroupActions';
import { makeStyles } from './MapScreen/styles';
import {
  useRouteDraft,
} from './MapScreen/hooks/useRouteDraft';
import {
  GroupFeatureTourOverlay,
  useGroupFeatureTour,
  holeKindForTarget,
  pickTourDestinationId,
  tourDestinationIndex,
  type TourTargetId,
  ADD_PLACE_TOUR_STEPS,
  completeAddPlaceTour,
  expectedSheetChromeTop,
  isSheetTourTarget,
  snapTourRectY,
  useRouteReorderTour,
  routeTourScrollOffset,
  ROUTE_REORDER_TOUR_STEPS,
} from '../featureTour';
import { useCoordinationRequests } from './MapScreen/hooks/useCoordinationRequests';
import { SettingsOverlay } from './MapScreen/components/SettingsOverlay';
import { ProfileOverlay } from './MapScreen/components/ProfileOverlay';
import { SheetPaneTabs } from './MapScreen/components/SheetPaneTabs';
import type { SheetPaneTabOption } from './MapScreen/components/SheetPaneTabs';
import { StorePane } from './MapScreen/components/StorePane';
import type { SheetPaneKey } from '../store/types';
import AccountSheet from '../components/AccountSheet';
import SectionErrorBoundary from '../components/SectionErrorBoundary';
import SheetErrorBoundary from '../components/SheetErrorBoundary';
import { useGroupState } from '../state/useGroupState';
import { useNavigationSession } from '../state/useNavigationSession';
import { useOrganizerExceptions } from '../state/useOrganizerExceptions';
import { LiveActivityRuntime } from '../state/useLiveActivity';
import {
  rememberBackgroundManualUndo,
  releaseBackgroundManualUndo,
  stopBackgroundJourney,
  type BackgroundManualUndoMarker,
} from '../state/backgroundJourney';
import { purgeLocationOutbox } from '../state/locationOutbox';
import { diagnostics, truncateDiagText } from '../state/diagnostics';
import { subscribeGestureFailures } from './MapScreen/components/d6GestureGuard';
import { getNavigationStartLocation, requestPermission as requestLocationPermission, type LocationSample, type NavigationStartLocation } from '../native/location';
import {
  recoverPendingLocationRefreshes,
} from '../state/backgroundLocationRefresh';
import { gatedJourneyProgress, sameMetricDistance, type DistanceSource } from '../utils/journeyProgress';
import {
  distanceMeters,
  etaSecondsFor,
  formatDistance,
  type TravelMode,
} from '../utils/geo';
import {
  dateForTripDay,
  filterActiveDestinations,
  localDayKey,
  nextOrderedDestination,
  openDestinationsForReorder,
  resolveAddDay,
} from '../utils/tripDay';
import { createArrivalState, reduceArrival, type ArrivalState } from '../utils/navigationArrival';
import { canEvaluateSynchronizedArrival, synchronizedArrivalTargetKey } from '../utils/synchronizedArrival';
import { getOperationErrorMessage } from '../utils/operationError';

import { notifications, type MapRegion, type PlaceResult } from '../native';
import { addDestination, addDestinationsBatch, reorderDestinations, deleteDestination, setDestinationMeetTime, updateDestinationEmojiColor, deleteVisitedWaypoint, recordVisitedWaypoint, kickGroupMember, requestGroupLocationRefresh, getGroupLocationRefreshAcknowledgements, resolveGatherPointRequestResilient, requestGatheringStart, resolveGatheringStart, correctDestinationArrival, setDestinationArrivalAt, listFavoritePlaces, saveFavoritePlace, unsaveFavoriteByExactMatch, unsaveFavoritePlace, findFavoriteByExactMatch, type FavoritePlace, submitGatherPointRequest, updateGroupAvatar, getKmlImportQuota } from '../api/client';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { isDemoGroup } from '../api/demo';
import { confirmAction } from '../utils/confirm';
import {
  locationSharingConfirmCopy,
} from './MapScreen/memberStatusSharing';

import { logEvent, logError } from '../utils/activityLog';
import { lightTap, mediumTap, selectionTick, alertBuzz } from '../utils/haptics';
import type {
  Coordinates,
  DailyAccommodation,
  Destination,
  GatherPointRequestItem,
  MemberLocation,
  VisitedWaypoint,
} from '../types';
import type { KmlPlacemark } from '../utils/kml';
import { normalizeImportBatch, KmlImportError } from '../utils/kmlBatch';
import {
  countOpenDestinations,
  shouldBlockNewDestination,
} from '../entitlements';
import { themes } from '../theme';
import { AppIntentInbox } from './MapScreen/components/AppIntentInbox';
import { DepartureFlow } from './MapScreen/components/DepartureFlow';
import { promptNextStopTime } from './MapScreen/nextStopPrompt';
import { glass } from '../glass';
import { gatherCardHorizontalInset, mapKitChromeLayout } from '../utils/mapChromeLayout';

// New Architecture: setLayoutAnimationEnabledExperimental is a no-op and
// logs a WARN on Android. Only enable on the legacy paper UIManager.
if (
  Platform.OS === 'android'
  && UIManager.setLayoutAnimationEnabledExperimental
  && !(global as { nativeFabricUIManager?: unknown }).nativeFabricUIManager
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

type Props = NativeStackScreenProps<RootStackParamList, 'Map'>;

/** The confirmed place re-centers when the add sheet settles this many points away from where it was first framed. */
const ADD_BAND_RECENTER_THRESHOLD = 8;
const EMPTY_DESTINATIONS: Destination[] = [];
const EMPTY_DAILY_ACCOMMODATIONS: DailyAccommodation[] = [];
const EMPTY_HOME_SUGGESTIONS: D6RoutePaneProps['suggestions'] = [];

type HomeActions = {
  journey: () => void;
  endJourney: () => Promise<boolean>;
  profile: () => void;
  commands: () => void;
  suggestion: D6RoutePaneProps['onSuggestion'];
  openStop: D6RoutePaneProps['onOpenStop'];
  reviewStop: NonNullable<D6RoutePaneProps['onReviewStop']>;
  add: D6RoutePaneProps['onAdd'];
  completeEarly: () => void;
  manageArrivals: () => void;
  importKml: () => void;
  reorder: D6RoutePaneProps['onReorder'];
  remove: D6RoutePaneProps['onDelete'];
  tripDetails: D6RoutePaneProps['onTripDetails'];
  accommodation: D6RoutePaneProps['onAccommodation'];
  locationRecovery: () => void;
  enableSharing: () => Promise<boolean>;
  temporarilyLeave: () => Promise<boolean>;
  teamSettings: () => void;
  inviteTeam: () => void;
  acceptInvite: D6MembersPaneProps['onAcceptInvite'];
  declineInvite: D6MembersPaneProps['onDeclineInvite'];
  inviteToSubgroup: () => void;
  leaveSubgroup: () => Promise<boolean>;
  startSplit: () => void;
  toggleMember: (id: string) => void;
  locateMember: (id: string) => void;
  kickMember: NonNullable<D6MembersPaneProps['onKickMember']>;
  openMemberInbox: (id: string) => void;
  applyPresence: D6MembersPaneProps['applyPresenceMacroKind'];
};

/**
 * Stable entry points for the home chrome, itinerary and team pane that call the actions of the screen's latest commit, so the
 * memoized panes skip the renders MapScreen makes for every location sample.
 */
function createHomeActions() {
  let committed: HomeActions | undefined;
  return {
    commit: (next: HomeActions | undefined) => { committed = next; },
    journey: () => committed?.journey(),
    endJourney: () => committed?.endJourney() ?? Promise.resolve(false),
    profile: () => committed?.profile(),
    commands: () => committed?.commands(),
    suggestion: (id: string, approve: boolean, day: number) => committed?.suggestion(id, approve, day),
    openStop: (stop: Destination) => committed?.openStop(stop),
    reviewStop: (stop: Destination) => committed?.reviewStop(stop),
    add: (day: number, kind: 'stop' | 'accommodation') => committed?.add(day, kind),
    completeEarly: () => committed?.completeEarly(),
    manageArrivals: () => committed?.manageArrivals(),
    importKml: () => committed?.importKml(),
    reorder: (updates: Parameters<HomeActions['reorder']>[0]) => committed?.reorder(updates) ?? Promise.resolve(false),
    remove: (ids: string[]) => committed?.remove(ids) ?? Promise.resolve(false),
    tripDetails: (days: number, departureDate: string) => committed?.tripDetails(days, departureDate) ?? Promise.resolve(false),
    accommodation: (stay: DailyAccommodation, action: 'delete' | 'pool') =>
      committed?.accommodation(stay, action) ?? Promise.resolve(false),
    locationRecovery: () => committed?.locationRecovery(),
    enableSharing: () => committed?.enableSharing() ?? Promise.resolve(false),
    temporarilyLeave: () => committed?.temporarilyLeave() ?? Promise.resolve(false),
    teamSettings: () => committed?.teamSettings(),
    inviteTeam: () => committed?.inviteTeam(),
    acceptInvite: (id: string) => committed?.acceptInvite(id) ?? Promise.resolve(),
    declineInvite: (id: string) => committed?.declineInvite(id) ?? Promise.resolve(),
    inviteToSubgroup: () => committed?.inviteToSubgroup(),
    leaveSubgroup: () => committed?.leaveSubgroup() ?? Promise.resolve(false),
    startSplit: () => committed?.startSplit(),
    toggleMember: (id: string) => committed?.toggleMember(id),
    locateMember: (id: string) => committed?.locateMember(id),
    kickMember: (member: Parameters<HomeActions['kickMember']>[0]) => committed?.kickMember(member),
    openMemberInbox: (id: string) => committed?.openMemberInbox(id),
    applyPresence: (kind: Parameters<HomeActions['applyPresence']>[0]) => committed?.applyPresence(kind) ?? Promise.resolve(false),
  };
}

type StopDetailDismissal =
  | { kind: 'close' }
  | { kind: 'drop'; coordinates: Coordinates }
  | { kind: 'arrival'; stop: Destination };

/**
 * The whole app: a live map with an Apple-Maps pull-up glass sheet. Peek shows a
 * search bar + the floating gathering-point carousel; drag up for the group,
 * flock, gathering points and quick commands. Search / route-reorder / settings
 * open as stacked overlays. The in-app Dynamic Island mirrors the Live Activity.
 */
export default function MapScreen({ route, navigation }: Props) {
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { top: insetTop, right: insetRight, bottom: insetBottom, left: insetLeft } = insets;
  const adaptiveLayout = useMemo(
    () => computeAdaptiveLayout({
      width: windowWidth,
      height: windowHeight,
      insets: { top: insetTop, right: insetRight, bottom: insetBottom, left: insetLeft },
    }),
    [windowWidth, windowHeight, insetTop, insetRight, insetBottom, insetLeft],
  );
  const {
    membership,
    user,
    updateProfile,
    leaveGroup,
    signOut,
    isAnonymous,
    isPro,
    premiumProjection,
    refreshEntitlement,
    setMembership,
  } = useSession();
  const {
    highAccuracy,
    sharingEnabled,
    ready: preferencesReady,
    obliqueLocate,
    liveActivityEnabled,
    meetRedMin,
    gatherCardDefaultExpanded,
    gatherCardTitleMarquee,
    gatherCardMarqueeSpeed,
    arrivalRadiusM,
    dayColors,
    setDayColor,
    passiveCompanionMode,
    setMeetRedMin,
    setHighAccuracy,
    setSharingEnabled,
    setLiveActivityEnabled,
    setArrivalRadiusM,
    setPassiveCompanionMode,
  } = usePreferences();
  const d6Enabled = Platform.OS === 'ios';
  const d6DisplayFont = useD6Numbers(d6Enabled);
  const [homePaneChoice, setHomePane] = useState<D6Pane | null | undefined>();
  const homePane = homePaneChoice === undefined
    ? route.params?.showTeamInvite ? 'team' : d6Enabled && preferencesReady && gatherCardDefaultExpanded ? 'itinerary' : null
    : homePaneChoice;
  const [homeDay, setHomeDay] = useState<number | null>(null);
  const [homeSelection, setHomeSelection] = useState<D6RouteSelection | null>(null);
  const [homeSplit, setHomeSplit] = useState<string[] | null>(null);
  const [homeSplitBusy, setHomeSplitBusy] = useState(false);
  const homeAddFlow = useHomeAddSession();
  const homeAdd = homeAddFlow.session;
  const [homeDetailSheet, setHomeDetailSheet] = useState<{ stop: Destination; dismissal?: StopDetailDismissal } | null>(null);
  /** A completed stop whose own trail is on the map; points are null while loading. */
  const [footprintReview, setFootprintReview] = useState<{ stop: Destination; points: FootprintPoint[] | null } | null>(null);
  const homeDetail = homeDetailSheet?.stop ?? null;
  const [homeStopEditor, setHomeStopEditor] = useState<D6StopEditor>(null);
  const [homeRadiusDraft, setHomeRadiusDraft] = useState<{ key: string; values: Readonly<Record<string, number>> } | null>(null);
  const [arrivalRadiusPreview] = useState(createArrivalRadiusPreview);
  const [liveActivityAvailability, setLiveActivityAvailability] = useState<{
    scope: string; state: 'active' | 'unavailable' | 'inactive';
  } | null>(null);
  const [homeStopBusy, setHomeStopBusy] = useState(false);
  const [homeFlashId, setHomeFlashId] = useState<string | null>(null);
  const [homePoolFlashKey, setHomePoolFlashKey] = useState(0);
  const [homeAsked, setHomeAsked] = useState<string | null>(null);
  const [homeCommand, setHomeCommand] = useState<string | null>(null);
  const [commandSheet, setCommandSheet] = useState<{
    id: number; groupId: string; phase: 'open' | 'closing';
  } | null>(null);
  const commandSequence = useRef(0);
  const [homeSettingsPage, setHomeSettingsPage] = useState<SettingsPage>('root');
  const { lifecycle: gatherCardExpansionLifecycle,
    isCardExpanded,
    toggleCard,
    collapseCard,
    registerCardActivity,
    expandCard,
    pauseAutoCollapse,
    resumeAutoCollapse,
  } = useGatherCardExpansion(gatherCardDefaultExpanded);
  const { colors } = useTheme();
  const accent = colors.accent;
  const { t, language } = useTranslation();
  const tourTargetRefs = useRef<Partial<Record<TourTargetId, View | null>>>({});
  const setTourTargetRef = useCallback((id: TourTargetId, node: View | null) => {
    tourTargetRefs.current[id] = node;
  }, []);
  const measureTourTarget = useCallback(async (id: TourTargetId) => {
    const node = tourTargetRefs.current[id];
    if (!node || typeof (node as View).measureInWindow !== 'function') return null;
    return await new Promise<{ x: number; y: number; width: number; height: number } | null>((resolve) => {
      try {
        (node as View).measureInWindow((x, y, width, height) => {
          if (!width || !height) resolve(null);
          else resolve({ x, y, width, height });
        });
      } catch {
        resolve(null);
      }
    });
  }, []);

  const fontLayout = useFontLayout();
  const fontBucket = fontLayout.bucket;
  // ≤390 ≈ iPhone 15 / mini / SE; slightly denser chrome so fixed command
  // controls don't clip past the card edge on small physical widths.
  const narrowScreen = windowWidth < 400;
  const gatherCardRadius = narrowScreen ? fontLayout.s(22, 16) : fontLayout.s(26, 20);
  const styles = useMemo(
    () =>
      makeStyles(
        accent,
        fontLayout.scale,
        narrowScreen,
        fontBucket,
        fontLayout.textScale,
        fontLayout.boldText,
      ),
    [
      accent,
      fontLayout.scale,
      fontLayout.textScale,
      fontLayout.boldText,
      narrowScreen,
      fontBucket,
    ],
  );
  // Embedded themed components (reorder list, notifications, commands) always
  // render on the dark glass overlay — force the night palette so they stay dark.
  const dark = themes.night;

  const groupId = route.params?.groupId ?? membership?.group.id ?? null;
  if (commandSheet?.phase === 'open' && commandSheet.groupId !== groupId) {
    setCommandSheet({ ...commandSheet, phase: 'closing' });
  }
  const powerState = useSyncExternalStore(subscribeRuntimePowerState, getRuntimePowerState, getRuntimePowerState);
  const [localActionError, setLocalActionError] = useState<{ title: string; message: string; destinationId?: string } | null>(null);
  const showOperationFailure = useCallback((title: string, message: string) => setLocalActionError({ title, message }), []);

  const {
    state,
    lifecycle: groupStateLifecycle,
    loading,
    error: groupStateError,
    loadError,
    refreshing,
    refresh,
    applyRecoverySnapshot,
    refreshLocalSnapshot,
    applyOptimisticGathering,
    openOperations,
    serverTimeOffsetMs,
    emptyLocalSnapshot,
    dataSource,
  } = useGroupState(groupId, {
    myUserId: user?.id ?? null,
    highAccuracy,
  });
  const group = state?.group ?? membership?.group ?? null;
  const serverDailyAccommodations = state?.dailyAccommodations ?? EMPTY_DAILY_ACCOMMODATIONS;

  const mapRef = useRef<GroupMapHandle | null>(null);
  const mapCameraState = useRef<GroupMapCameraState>({});
  const carouselRef = useRef<ScrollView | null>(null);

  const members = useMemo(() => state?.members ?? [], [state?.members]);
  const membersRef = useRef(members);
  membersRef.current = members;
  // My current scope: undefined = main group's itinerary, a subgroup id =
  // that subgroup's own itinerary. Everything itinerary-related below reads
  // only from this scope's list (carousel, reorder, nav target, meet-time,
  // straggler nav target) — filtering once here means nothing downstream
  // needs its own leader/subgroup branching to stay scoped correctly.

  const me = useMemo(() => members.find((m) => m.userId === user?.id), [members, user?.id]);
  const [arrivalOperations, setArrivalOperations] = useState<CoreOperation[]>([]);
  const arrivalOutboxLifecycle = (
    <MapArrivalOutboxResource
      groupId={groupId}
      setArrivalOperations={setArrivalOperations}
      user={user}
    />
  );
  const {
    role,
    isLeader,
    isMySubgroupLeader,
    canEditItinerary,
    roleContext,
    markLeaderRevoked,
    lifecycle: groupRoleLifecycle,
  } = useGroupRole({
    groupId,
    userId: user?.id,
    me,
    membership,
    setMembership,
    group,
    subgroups: state?.subgroups ?? [],
    dataSource,
    openOperations,
    arrivalOperations,
    refresh,
  });
  const [actionErrorRoleContext, setActionErrorRoleContext] = useState(roleContext);
  if (!Object.is(actionErrorRoleContext, roleContext)) {
    setActionErrorRoleContext(roleContext);
    setLocalActionError(null);
  }
  const myScopeId = me?.subgroupId;
  // Navigation sessions are one lane per subgroup (plus the main-team lane),
  // so a shared group id is not sufficient once parallel teams are active.
  const navigationSessionState = useNavigationSession(groupId, myScopeId ?? null, user?.id ?? null);
  const navigationSessionId = navigationSessionState.session?.id ?? null;
  /** Local durable Start id used as a session alias before the server row is visible. */
  const [localNavigationSessionId, setLocalNavigationSessionId] = useState<string | null>(null);
  const sessionEligibleMembers = useMemo(() => {
    const session = navigationSessionState.session;
    if (!session?.memberIds || (localNavigationSessionId && localNavigationSessionId !== session.id
      && localNavigationSessionId !== session.requestId)) return members;
    const eligible = new Set(session.memberIds);
    return members.filter(member => eligible.has(member.userId));
  }, [members, navigationSessionState.session, localNavigationSessionId]);
  const hasNavigationSession = navigationSessionId !== null;
  const pendingRefreshLifecycle = (
    <MapPendingRefreshResource
      groupId={groupId}
      actorId={user?.id ?? null}
    />
  );

  const kickedHandledRef = useRef(false);
  const voluntaryLeaveRef = useRef(false);
  const accessLossLifecycle = (
    <MapAccessLossResource
      user={user}
      groupId={groupId}
      membership={membership}
      groupStateError={groupStateError}
      kickedHandledRef={kickedHandledRef}
      leaveGroup={leaveGroup}
      voluntaryLeaveRef={voluntaryLeaveRef}
      t={t}
      navigation={navigation}
    />
  );

  const {
    viewingScope, setViewingScope,
    editButtonActive, setEditButtonActive,
    kmlScopeId, setKmlScopeId,
  } = useMapScopeControls(myScopeId);

  // Subgroup / 暫時離隊: only that subgroup's itinerary (usually empty → hide
  // main gathering-point cards). Main flock: only main-team destinations.
  // viewingScope still toggles member-list scope on the group pill; it must
  // not re-surface main gather cards while the user is away from the main team.
  const rawDestinations: Destination[] = useMemo(() => {
    const all = state?.destinations ?? [];
    if (myScopeId) {
      return all.filter((d) => d.subgroupId === myScopeId);
    }
    return all.filter((d) => d.subgroupId == null);
  }, [state?.destinations, myScopeId]);

  const mapFocused = useIsFocused();
  const foregroundUi = useVisibleUi();
  const uiVisible = foregroundUi && mapFocused;
  const routeDraft = useRouteDraft({
    scopeId: myScopeId,
    rawDestinations,
    serverDestinations: state?.destinations ?? EMPTY_DESTINATIONS,
    serverDaily: serverDailyAccommodations,
    group,
    openOperations,
  });
  const {
    editorScopeId: routeEditorScopeId,
    editorServerDestinations: routeEditorServerDestinations,
    dailyAccommodations,
    tripDays: routeTripDays,
    departureDate: routeDepartureDate,
  } = routeDraft;
  const allScopedDestinations = routeDraft.destinations ?? rawDestinations;
  const arrivalSessionScope = useMemo(
    // A newly queued Start is the authoritative local session immediately;
    // do not keep the previous server session in the active projection while
    // its replacement is still hydrating. The v3 bridge uses the local
    // operation id as the eventual server session id, so no alias is lost.
    () => localNavigationSessionId
      ? [localNavigationSessionId]
      : navigationSessionId
        ? [navigationSessionId]
        : [],
    [localNavigationSessionId, navigationSessionId],
  );
  const { lifecycle: gatheringWorkflowLifecycle,
    remoteArrivals,
    remoteArrivalCorrections,
    gatherPointRequests,
    setGatherPointRequests,
    loadGatheringWorkflow,
    patchLocalArrival,
    workflowContext,
    isWorkflowContextCurrent,
  } = useGatheringWorkflow({
    groupId,
    userId: user?.id,
    myScopeId,
    isMainLeader: isLeader,
    isSubgroupLeader: isMySubgroupLeader,
    canEditItinerary,
    t,
    arrivalOperations,
    arrivalSessionScope,
    rawDestinations,
  });
  const destinationArrivals = useMemo(() => projectPersonalArrivals(remoteArrivals, arrivalOperations, user?.id ?? '', undefined, remoteArrivalCorrections), [remoteArrivals, remoteArrivalCorrections, arrivalOperations, user?.id]);
  const activeDestinationArrivals = useMemo(
    () => arrivalSessionScope.length > 0
      ? projectArrivals(remoteArrivals, arrivalOperations, user?.id ?? '', arrivalSessionScope, false, remoteArrivalCorrections)
      : [],
    [arrivalOperations, arrivalSessionScope, remoteArrivals, remoteArrivalCorrections, user?.id],
  );
  const personalDestinationArrivals = useMemo(() => arrivalSessionScope.length > 0
    ? projectPersonalArrivals(remoteArrivals, arrivalOperations, user?.id ?? '', arrivalSessionScope, remoteArrivalCorrections) : [],
    [remoteArrivals, remoteArrivalCorrections, arrivalOperations, user?.id, arrivalSessionScope]);
  const [resolvingGatherRequestId, setResolvingGatherRequestId] = useState<string | null>(null);
  const [memberInboxSelection, setMemberInboxSelection] = useState<{ groupId: string | null; viewerId?: string; actorId: string } | null>(null);
  const memberInboxActorId = memberInboxSelection?.groupId === groupId && memberInboxSelection.viewerId === user?.id
    ? memberInboxSelection.actorId : null;

  const mapDailyAccommodations = useMemo(() => {
    const departure = routeDepartureDate;
    const tripDays = routeTripDays ?? 1;
    const dayForStayDate = (stayDate: string): number => {
      if (!departure) return 1;
      for (let d = 1; d <= Math.max(1, tripDays); d++) {
        const date = dateForTripDay(departure, d);
        if (date && localDayKey(date) === stayDate) return d;
      }
      return 1;
    };
    return dailyAccommodations.map((daily) => ({
      id: daily.id,
      title: daily.title,
      coordinates: daily.coordinates,
      sourceDestinationId: daily.sourceDestinationId,
      day: dayForStayDate(daily.stayDate),
    }));
  }, [dailyAccommodations, routeDepartureDate, routeTripDays]);
  /** Personal arrival rows (check-in) — not team stop completion. */
  const myCompletedDestinationIds = useMemo(
    () => new Set(
      personalDestinationArrivals
        .filter((arrival) => arrival.userId === user?.id)
        .map((arrival) => arrival.destinationId),
    ),
    [personalDestinationArrivals, user?.id],
  );
  /** Team-completed stops (closedAt) — distinct from personal arrival. */
  const teamCompletedDestinationIds = useMemo(
    () => new Set(
      allScopedDestinations
        .filter((d) => d.closedAt != null)
        .map((d) => d.id),
    ),
    [allScopedDestinations],
  );
  // Open stops on today + future trip days (local device date). Past days
  // leave the carousel / reorder list and surface in 歷史行程 instead.
  // #149: cards mid exit-hold/exit stay visible after closedAt filters them out.
  const [arrivalExitRecords, setArrivalExitRecords] = useState<
    Map<string, ArrivalCardExitRecord>
  >(() => new Map());
  const [arrivalExitSnapshots, setArrivalExitSnapshots] = useState<
    Map<string, Destination>
  >(() => new Map());
  const arrivalExitContext = JSON.stringify([groupId, user?.id, myScopeId ?? null]);
  const arrivalExitContextRef = useRef(arrivalExitContext);
  const arrivalExitTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>[]>>(
    new Map(),
  );
  /** Full visible carousel order, including cards in hold/exit. */
  const prevVisibleDestOrderRef = useRef<string[]>([]);
  /** Personal 1.6s / completion 3.2s share celebrate UI — one clear timer per dest. */
  const celebrateClearTimersRef = useRef<CelebrateClearStore>(new Map());
  const arrivalExitRecordsRef = useRef(arrivalExitRecords);
  arrivalExitRecordsRef.current = arrivalExitRecords;

  const openDestinations = useMemo(
    () =>
      filterActiveDestinations(
        allScopedDestinations,
        routeDepartureDate,
        routeTripDays,
        new Date(),
        [state?.group.journeyStatus === 'going' ? state.group.activeDestinationId : null,
          navigationSessionState.session?.status === 'active' ? navigationSessionState.session.destinationId : null]
          .filter((id): id is string => Boolean(id)),
      ),
    [
      allScopedDestinations,
      routeDepartureDate,
      routeTripDays,
      group?.departureDate,
      group?.tripDays,
      state?.group.activeDestinationId,
      state?.group.journeyStatus,
      navigationSessionState.session?.destinationId,
      navigationSessionState.session?.status,
    ],
  );
  const destinations = useMemo(
    () =>
      arrivalExitContextRef.current !== arrivalExitContext ? openDestinations : mergeExitingDestinations(
        openDestinations,
        arrivalExitSnapshots,
        arrivalExitRecords,
        prevVisibleDestOrderRef.current,
      ),
    [openDestinations, arrivalExitSnapshots, arrivalExitRecords, arrivalExitContext],
  );
  const mapDestinations = useMemo(
    () => [...allScopedDestinations.filter(d => d.day == null && !d.closedAt), ...destinations],
    [allScopedDestinations, destinations],
  );
  const cardWorkloadLifecycle = (
    <MapCardWorkloadResource
      uiVisible={uiVisible}
      destinations={destinations}
    />
  );
  const destinationIds = useMemo(() => destinations.map((dest) => dest.id), [destinations]);
  /**
   * Full open itinerary for the route editor (all open days + stay cards).
   * Must not use day-gated `destinations` — that under-counts past-day stops
   * and desyncs the「調整順序」label from the list body.
   */
  const openForRouteEditor = useMemo(
    () => openDestinationsForReorder(routeDraft.editorDestinations),
    [openDestinationsForReorder, routeDraft.editorDestinations],
  );

  /** Paint durable writes now; remote reconciliation never gates a saved action. */
  const homeTripDays = Math.max(1, routeTripDays ?? 1);
  const homeDeparture = defaultD6Departure(routeDepartureDate);
  const homeSelectedDay = Math.max(1, Math.min(homeTripDays, homeDay ?? resolveAddDay(routeDepartureDate, routeTripDays)));
  const canEditHomeTrip = isLeader && !myScopeId;
  const homeColor = useCallback((day: number | null) => d6DayColor(day, dayColors), [dayColors]);

  const syncFromDatabase = useCallback(async () => {
    await reconcileRouteOnOpen(refreshLocalSnapshot, refresh);
  }, [refreshLocalSnapshot, refresh]);

  const locationRefreshLifecycle = useForegroundReconcile(Boolean(groupId), recoverPendingLocationRefreshes);
  const mapMountedRef = useRef(true);
  useMountEffect(() => {
    mapMountedRef.current = true;
    return () => { mapMountedRef.current = false; };
  });
  useMountEffect(() => subscribeGestureFailures((source, reason) => {
    void diagnostics.write({ event: 'diagnostic_error', source: `gesture:${source}`, reason: truncateDiagText(reason, 200) })
      .catch(() => undefined);
  }));

  // --- Sheet / overlay / island UI state -----------------------------------
  // Measured height of the sheet's pinned header (grabber + search row) —
  // peek shows exactly that block, floating high off the screen edges.
  const [sheetHeaderH, setSheetHeaderH] = useState(68);
  // Measured height of the gathering-point carousel card strip (for camera
  // centering into the visible band between carousel and sheet).
  const [carouselHeight, setCarouselHeight] = useState(0);
  const detents = useMemo(() => {
    // Full fills the screen flush, leaving only the status bar.
    const peek = sheetHeaderH;
    const full = windowHeight - insets.top - 6;
    const mid = Math.round(full * 0.55);
    return [peek, mid, full];
  }, [insets.top, windowHeight, sheetHeaderH]);
  const heightSV = useSharedValue(detents[0]);
  const [detent, setDetent] = useState(0);
  const [sheetExposed, setSheetExposed] = useState(false);
  const paneTabsHeight = Platform.OS === 'ios' ? MAP_SHEET_PANE_TABS_HEIGHT.ios : MAP_SHEET_PANE_TABS_HEIGHT.android;
  const bodyRevealHeight = detents[0] + paneTabsHeight + 2 * StyleSheet.hairlineWidth;
  useAnimatedReaction(
    () => heightSV.value >= bodyRevealHeight,
    (exposed, previous) => {
      if (exposed !== previous) runOnJS(setSheetExposed)(exposed);
    },
    [bodyRevealHeight],
  );
  /** Mid/Full sheet body: 成員 · 路線 · 工具 · 商店. */
  const [selectedSection, setSelectedSection] = useState<SheetPaneKey>('members');
  /** Store deep-link product highlight (e.g. locked Live Activity → store). */
  const [storeHighlightProduct, setStoreHighlightProduct] = useState<string | null>(null);
  /** Server-effective Live Activity entitlement (personal OR team Premium). */
  const [liveActivityEffective, setLiveActivityEffective] = useState(false);
  /** Team extra gathering-point credits remaining (route UI when > 0). */
  const [extraPointCredits, setExtraPointCredits] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPresented, setSettingsPresented] = useState(settingsOpen);
  if (settingsOpen && !settingsPresented) setSettingsPresented(true);
  const [purchaseUnlocking, setPurchaseUnlocking] = useState(false);
  const [overlay, setOverlay] = useState<
    null
    | 'route'
    | 'settings'
    | 'profile'
    | 'feedback'
    | 'history'
    | 'account'
    | 'custom'
    | 'invite'
    | 'commands'
    | 'arrivalManage'
    | 'arrival'
    | 'coordination'
  >(null);
  const [arrivalDestination, setArrivalDestination] = useState<Destination | null>(null);
  /** Which custom quick-command slot the editor is targeting. */
  const [customSlot, setCustomSlot] = useState(0);
  const { lifecycle: visitHistoryLifecycle,
    historyGroups,
    loadHistory,
  } = useVisitHistory({
    arrivalCorrections: remoteArrivalCorrections,
    allScopedDestinations,
    arrivalOperations,
    destinationArrivals,
    group,
    groupId,
    isLeader,
    members,
    overlay,
    routeDepartureDate,
    routeTripDays,
    user,
  });
  // "Invite a teammate" picker, opened from my own subgroup card.
  const [inviteSheetOpen, setInviteSheetOpen] = useState(false);
  const [searchVisible, setSearchVisible] = useState(false);
  // A place picked in search, awaiting the bottom "add / cancel" confirm card.
  const [pendingPlace, setPendingPlace] = useState<PlaceResult | null>(null);
  const addVisibleBand = useRef<VisibleBand | null>(null);
  const placedFraming = useRef<{ coordinates: Coordinates; band: VisibleBand | null } | undefined>(undefined);
  const [favoritePlaces, setFavoritePlaces] = useState<FavoritePlace[]>([]);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [confirmPlaceBusy, setConfirmPlaceBusy] = useState(false);
  const confirmPlaceBusyRef = useRef(false);
  const [addPlaceTourStep, setAddPlaceTourStep] = useState<number | null>(null);
  const [addPlaceTourLocalDone, setAddPlaceTourLocalDone] = useState(true);
  const [addPlaceTourTargetRect, setAddPlaceTourTargetRect] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [addPlaceTourTransitioning, setAddPlaceTourTransitioning] = useState(false);
  const addPlaceTourGenerationRef = useRef(0);
  /** Distinguishes long-press vs search for post-add camera (ticket 06). */
  const pendingPlaceSourceRef = useRef<'search' | 'longpress' | null>(null);
  // Editable only during this add confirmation. There is no later rename
  // action, so the persisted itinerary title stays stable after creation.
  // Single draft owned by pending place flow (inline TextInput — no Modal).
  const [pendingPlaceTitle, setPendingPlaceTitle] = useState('');
  // Two-phase flow: pendingPlace is set immediately when a place is picked
  // (so the search sheet can close and the bottom sheet collapses to peek).
  // confirmCardReady flips true instantly — then the bounce-up
  // card appears and the search bar / recenter capsule hide.
  /** Keyboard height while confirm card is up — lifts card with 12pt gap. */
  const [confirmKeyboardHeight, setConfirmKeyboardHeight] = useState(0);
  const [kmlVisible, setKmlVisible] = useState(false);
  const kmlAfterDismiss = useRef<'itinerary' | 'paywall' | null>(null);
  const [kmlRemainingQuota, setKmlRemainingQuota] = useState<number | undefined>();
  const kmlScopedDestinations = useMemo(
    () => (state?.destinations ?? []).filter((destination) => (
      kmlScopeId ? destination.subgroupId === kmlScopeId : destination.subgroupId == null
    )),
    [kmlScopeId, state?.destinations],
  );
  const [coordSheetVisible, setCoordSheetVisible] = useState(false);
  const [coordSheetInitial, setCoordSheetInitial] = useState<
    { latitude: number; longitude: number } | undefined
  >(undefined);
  // Bounce-up entrance animation for the add-gather-point confirm card.
  const { lifecycle: pendingPlaceEntranceLifecycle, ready: confirmCardReady, progress: confirmCardAnim } = usePendingPlaceEntrance(pendingPlace, uiVisible, heightSV);
  const confirmCardStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: interpolate(confirmCardAnim.value, [0, 1], [120, 0], Extrapolation.CLAMP) },
      { scale: interpolate(confirmCardAnim.value, [0, 1], [0.96, 1], Extrapolation.CLAMP) },
    ],
  }));

  const refreshKmlQuota = useCallback(async () => {
    if (!user?.id || isPro) {
      setKmlRemainingQuota(undefined);
      return;
    }
    try {
      setKmlRemainingQuota(await getKmlImportQuota());
    } catch {
      // The server remains authoritative; leave the preview fallback visible.
      setKmlRemainingQuota(undefined);
    }
  }, [isPro, user?.id]);

  const kmlQuotaLifecycle = (
    <MapKmlQuotaResource
      refreshKmlQuota={refreshKmlQuota}
    />
  );

  // Keyboard inset for absolute confirm card (12pt gap; restore on dismiss).
  const confirmKeyboardLifecycle = (
    <MapConfirmKeyboardResource
      confirmCardReady={confirmCardReady}
      setConfirmKeyboardHeight={setConfirmKeyboardHeight}
    />
  );

  // Load account favorites once per signed-in session (cross-team reuse).
  const accountPlacesLifecycle = (
    <MapAccountPlacesResource
      user={user}
      setFavoritePlaces={setFavoritePlaces}
      setAddPlaceTourLocalDone={setAddPlaceTourLocalDone}
    />
  );

  // Start only after BOTH star and center targets measure non-zero rects.
  const addPlaceTourLifecycle = (
    <MapAddPlaceTourResource
      addPlaceTourGenerationRef={addPlaceTourGenerationRef}
      confirmCardReady={confirmCardReady}
      pendingPlace={pendingPlace}
      setAddPlaceTourStep={setAddPlaceTourStep}
      setAddPlaceTourTargetRect={setAddPlaceTourTargetRect}
      setAddPlaceTourTransitioning={setAddPlaceTourTransitioning}
      measureTourTarget={measureTourTarget}
      addPlaceTourLocalDone={addPlaceTourLocalDone}
      user={user}
      addPlaceTourStep={addPlaceTourStep}
      confirmKeyboardHeight={confirmKeyboardHeight}
    />
  );

  // Remeasure highlight when the Add Place tour step advances or keyboard
  // moves the confirm card. Never clobber a good hole with null — only accept
  // non-zero rects. Step 0 always measures star (never Add/center fallback).


  const pendingIsFavorite = useMemo(() => {
    if (!pendingPlace) return false;
    return Boolean(
      findFavoriteByExactMatch(
        favoritePlaces,
        pendingPlaceTitle || pendingPlace.name,
        pendingPlace.coordinates,
      ),
    );
  }, [pendingPlace, pendingPlaceTitle, favoritePlaces]);

  const togglePendingFavorite = useCallback(async () => {
    if (!pendingPlace || !user?.id || favoriteBusy) return;
    const title = pendingPlaceTitle.trim() || pendingPlace.name;
    const wasFavorite = pendingIsFavorite;
    const coords = pendingPlace.coordinates;
    const address = pendingPlace.address;
    // Optimistic UI: flip star immediately, network in background.
    selectionTick();
    const snapshot = favoritePlaces;
    if (wasFavorite) {
      setFavoritePlaces((prev) =>
        prev.filter(
          (f) =>
            !(
              f.title === title
              && Math.abs(f.coordinates.latitude - coords.latitude) < 1e-5
              && Math.abs(f.coordinates.longitude - coords.longitude) < 1e-5
            ),
        ),
      );
    } else {
      const optimistic: FavoritePlace = {
        id: `draft-fav-${Date.now()}`,
        userId: user.id,
        title,
        address,
        coordinates: coords,
      };
      setFavoritePlaces((prev) => [...prev, optimistic]);
    }
    setFavoriteBusy(true);
    try {
      if (wasFavorite) {
        await unsaveFavoriteByExactMatch(title, coords);
      } else {
        await saveFavoritePlace({
          title,
          address,
          coordinates: coords,
        });
      }
      // Reconcile with server ids when available.
      setFavoritePlaces(await listFavoritePlaces());
    } catch {
      // Rollback optimistic flip.
      setFavoritePlaces(snapshot);
    } finally {
      setFavoriteBusy(false);
    }
  }, [
    pendingPlace,
    pendingPlaceTitle,
    user?.id,
    favoriteBusy,
    pendingIsFavorite,
    favoritePlaces,
  ]);

  /** Dismiss the confirm card (used by both Cancel and Add buttons). */
  function dismissConfirmCard() {
    setPendingPlace(null);
    setPendingPlaceTitle('');
    setConfirmKeyboardHeight(0);
    pendingPlaceSourceRef.current = null;
    placedFraming.current = undefined;
  }

  const [paywallTrigger, setPaywallTrigger] = useState<TranslationKey | undefined>(undefined);
  const [paywallVisible, setPaywallVisible] = useState(false);
  const [paywallShowRestore, setPaywallShowRestore] = useState(true);
  const openPaywall = useCallback((trigger?: TranslationKey, opts?: { showRestore?: boolean }) => {
    if (!PAID_CONTENT_ENABLED) return;
    setPaywallTrigger(trigger);
    setPaywallShowRestore(opts?.showRestore ?? true);
    setPaywallVisible(true);
  }, []);

  const { lifecycle: meetTimeEditorLifecycle,
    meetTimeEditor,
    setMeetTimeEditor,
    persistMeetTime,
    openMeetTimePicker,
    openAndroidMeetDate,
  } = useMeetTimeEditor({
    groupId,
    destinations,
    departureDate: group?.departureDate,
    canEditItinerary,
    meetRedMin,
    setMeetRedMin,
    refresh,
    showOperationFailure,
    t,
  });
  // Freeze the route overlay's scroll while a stop is being drag-reordered so
  // the two vertical gestures never fight. Auto-scroll still works via ref.
  const [routeDragPreview, setRouteDragPreview] = useState<React.ReactNode>(null);
  const [routeScrollEnabled, setRouteScrollEnabled] = useState(true);
  const [routeOverlayOpenComplete, setRouteOverlayOpenComplete] = useState(false);
  const routeScrollRef = useRef<ScrollView>(null);
  const routeScrollYRef = useRef(0);
  const routeScrollViewportHeightRef = useRef(0);
  const handleRouteDragAutoScroll = useCallback((deltaY: number) => {
    const nextY = Math.max(0, routeScrollYRef.current + deltaY);
    routeScrollYRef.current = nextY;
    routeScrollRef.current?.scrollTo({ y: nextY, animated: false });
  }, []);

  const routeGatheringPointCount = useMemo(
    () => openForRouteEditor.filter((destination) => destination.kind !== 'accommodation').length,
    [openForRouteEditor],
  );
  const scrollRouteTourTarget = useCallback(async (target: string): Promise<void> => {
    const settleRouteScroll = () => new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    });
    // The route sheet owns the scroll container.  A zero scroll exposes the
    // header/top actions; accommodation is measured against the route viewport.
    if (target === 'routeMode' || target === 'routeDate' || target === 'routeTripDetails'
      || target === 'routeFavorites' || target === 'routeImport') {
      routeScrollYRef.current = 0;
      routeScrollRef.current?.scrollTo({ y: 0, animated: false });
      await settleRouteScroll();
      return;
    }
    if (target === 'routeAccommodation') {
      const targetNode = tourTargetRefs.current.routeAccommodation;
      const scrollNode = routeScrollRef.current;
      if (!targetNode || !scrollNode) return;
      const measureInWindow = (node: unknown) => new Promise<{
        y: number;
        height: number;
      } | null>((resolve) => {
        const measurable = node as {
          measureInWindow?: (callback: (x: number, y: number, width: number, height: number) => void) => void;
        };
        if (typeof measurable.measureInWindow !== 'function') {
          resolve(null);
          return;
        }
        measurable.measureInWindow((_x, y, _width, height) => resolve({ y, height }));
      });
      const [targetRect, containerRect] = await Promise.all([
        measureInWindow(targetNode),
        measureInWindow(scrollNode),
      ]);
      if (!targetRect || !containerRect) return;
      const nextY = routeTourScrollOffset({
        currentOffset: routeScrollYRef.current,
        targetPageY: targetRect.y,
        targetHeight: targetRect.height,
        containerPageY: containerRect.y,
        viewportHeight: routeScrollViewportHeightRef.current || containerRect.height,
      });
      routeScrollYRef.current = nextY;
      scrollNode.scrollTo({ y: nextY, animated: false });
      await settleRouteScroll();
    }
  }, []);
  const { lifecycle: routeReorderTourLifecycle,
    tourActive: routeTourActive,
    step: routeTourStep,
    targetRect: routeTourTargetRect,
    onNext: onRouteTourNext,
    onPrev: onRouteTourPrev,
    canGoPrev: routeTourCanGoPrev,
    transitioning: routeTourTransitioning,
    completing: routeTourCompleting,
    reevaluate: reevaluateRouteTour,
  } = useRouteReorderTour({
    routeOverlayOpenComplete,
    isLeader: !!isLeader,
    canEditItinerary,
    gatheringPointCount: routeGatheringPointCount,
    accountId: user?.id ?? null,
    accountPreferences: user?.preferences ?? null,
    measureTarget: measureTourTarget,
    scrollToTarget: scrollRouteTourTarget,
  });

  // #154: each route-sheet open silently syncs once (ref survives Strict Mode remount).
  // Generation invalidates in-flight completions after close/reopen (#151 Sol P1).
  const routeOpenSyncSessionRef = useRef<'idle' | 'started' | 'done'>('idle');
  const routeOpenSyncGenerationRef = useRef(0);
  /** Route list interaction: drag handles / multi-select / hidden (default drag). */
  const [routeInteractionMode, setRouteInteractionMode] = useState<
    'drag' | 'select' | 'none'
  >('drag');
  const [routeSelectedIds, setRouteSelectedIds] = useState<string[]>([]);
  const routeOpenLifecycle = (
    <MapRouteOpenResource
      overlay={overlay}
      routeOpenSyncGenerationRef={routeOpenSyncGenerationRef}
      routeOpenSyncSessionRef={routeOpenSyncSessionRef}
      setRouteInteractionMode={setRouteInteractionMode}
      setRouteSelectedIds={setRouteSelectedIds}
      syncFromDatabase={syncFromDatabase}
    />
  );

  const incomingArrivalHandlerRef = useRef<() => void>(() => undefined);
  const { lifecycle: carouselSelectionLifecycle,
    selectedIndex,
    setSelectedIndex,
    travelMode: carouselTravelMode,
    setTravelMode: setCarouselTravelMode,
    selectedDestination,
    handleScrollBeginDrag,
    handleMomentumEnd,
  } = useCarouselSelection({
    destinations,
    windowWidth,
    carouselRef,
    mapRef,
    obliqueLocate,
  });

  // --- Journey navigation + Live Activity ----------------------------------
  // Device location depends on navigation's power policy and is declared below.
  // Commands read this bridge at tap time, after the current render has settled.
  const navigationStartSampleRef = useRef<LocationSample | null>(null);
  const homePreviewStop = selectedDestination && !selectedDestination.closedAt
    ? selectedDestination : nextOrderedDestination(openDestinations) ?? null;
  const radiusStopId = navigationSessionState.session?.status === 'active'
    ? navigationSessionState.session.destinationId : homePreviewStop?.id;
  const radiusKey = user?.id && groupId ? `hither.home.arrivalRadius:${user.id}:${groupId}` : null;
  const homeRadii = homeRadiusDraft?.key === radiusKey ? homeRadiusDraft.values : EMPTY_HOME_RADII;
  const localArrivalRadiusM = d6Enabled
    ? (radiusStopId ? homeRadii[radiusStopId] ?? 50 : 50)
    : Math.max(ARRIVAL_RADIUS_MIN_M, Math.min(ARRIVAL_RADIUS_MAX_M, arrivalRadiusM));
  const getNavigationOrigin = useCallback(() => {
    const fix = navigationStartSampleRef.current;
    return fix && canEvaluateSynchronizedArrival({
      sampledAt: fix.timestamp, now: Date.now(), accuracyM: fix.accuracy, radiusM: localArrivalRadiusM,
    }) ? fix.coordinates : undefined;
  }, [localArrivalRadiusM]);
  const homeTravel = useD6TravelMode({
    enabled: d6Enabled,
    foreground: mapFocused,
    fallbackMode: carouselTravelMode,
    setFallbackMode: setCarouselTravelMode,
    canSetOverride: canEditItinerary,
    journeyKey: groupId ? `${groupId}:${myScopeId ?? 'team'}` : undefined,
    activeJourneyId: navigationSessionState.session?.status === 'active'
      ? navigationSessionState.session.id : navigationSessionState.loading ? undefined : null,
    target: destinations.find(stop => stop.id === navigationSessionState.session?.destinationId) ?? homePreviewStop,
    serverTimeOffsetMs,
    memberCount: members.filter(member => !member.solo && (member.subgroupId ?? null) === (myScopeId ?? null)).length,
    selfUserId: user?.id,
    sharingEnabled: preferencesReady && sharingEnabled,
    origin: d6Enabled ? d6TravelOrigin(navigationStartSampleRef.current, Date.now()) : undefined,
    showModeEtas: homeStopEditor === 'transport',
  });
  const { travelMode, setTravelMode } = homeTravel;
  const homeMeetAt = homePreviewStop?.meetAt;
  const homeMeetRedMinutes = homePreviewStop?.meetRedMinutes ?? meetRedMin ?? 10;
  const { nearMeeting: homeNearMeeting, lifecycle: homeMeetingClock } = useNearMeeting(homeMeetAt, d6Enabled && mapFocused, homeMeetRedMinutes);
  const navigationStartAuthorized = useRef(false);
  useFocusEffect(useCallback(() => {
    let probe: Promise<NavigationStartLocation> | null = null;
    const refreshAvailability = () => {
      navigationStartAuthorized.current = false;
      const next = isForegroundUi() ? getNavigationStartLocation(() => null) : null;
      probe = next;
      void next?.then(result => {
        if (probe === next) navigationStartAuthorized.current = result.kind === 'available';
      }, () => undefined);
    };
    const unsubscribe = subscribeForegroundUi(refreshAvailability);
    refreshAvailability();
    return () => {
      unsubscribe();
      probe = null;
      navigationStartAuthorized.current = false;
    };
  }, []));
  const getStartLocation = useCallback((): NavigationStartLocation | Promise<NavigationStartLocation> => {
    if (navigationStartAuthorized.current && isForegroundUi()) {
      return { kind: 'available', fix: navigationStartSampleRef.current };
    }
    return getNavigationStartLocation(() => navigationStartSampleRef.current);
  }, []);
  const {
    lifecycle: journeyNavigationLifecycle,
    navigationStoppedLocally,
    journeyActive,
    navTarget,
    navTargetId,
    sharedTargetId,
    pendingLeaderTargetId,
    activePoint,
    journeyBusy,
    openExternalNavigation,
    startNavigation,
    requestTeamEnd,
    hasRequestedEnd,
    stopNavigation,
    stopRemovedDestination,
    refreshStartFrame,
  } = useJourneyNavigation({
    state,
    actorId: user?.id,
    groupId,
    // The command lane is scoped: a subgroup leader may start/end only their
    // subgroup session, using the scoped destination list below.
    isLeader: canEditItinerary,
    destinations,
    navigationDestinations: destinations,
    reorderDestinations: allScopedDestinations,
    selectedDestination,
    fromCoords: undefined,
    getFromCoords: getNavigationOrigin,
    getStartLocation,
    arrivalRadiusM: localArrivalRadiusM,
    refresh,
    t,
    mapRef,
    carouselRef,
    setSelectedIndex,
    onOperatorStartConfirm: (dest, eventId) => {
      const fix = latestLocationSampleRef.current;
      if (fix && canEvaluateSynchronizedArrival({ sampledAt: fix.timestamp,
        now: Date.now(), accuracyM: fix.accuracy, radiusM: localArrivalRadiusM })
        && distanceMeters(fix.coordinates, dest.coordinates) < localArrivalRadiusM) return;
      void notifyJourneyOperator('start', dest.id, eventId, t).catch(() => undefined);
    },
    onOperatorPauseConfirm: (dest, eventId) => {
      void notifyJourneyOperator('pause', dest.id, eventId, t).catch(() => undefined);
    },
    onLocalSessionIdChange: setLocalNavigationSessionId,
    // Prefer live session. Only fall back to legacy journey_status while the
    // first fetch is still in flight (undefined), so a cold-start member still
    // enters flock nav as soon as the active session row is available.
    navigationSession: navigationSessionState.loading
      && !navigationSessionState.session
      ? undefined
      : navigationSessionState.session,
    startSession: navigationSessionState.start,
    refreshNavigationSession: navigationSessionState.refresh,
    travelMode,
    onOptimisticGathering: applyOptimisticGathering,
    hasPendingTeamOperation: openOperations.some(op => op.entityType === 'active_gathering'
      && (op.actorId ?? op.payload.actorId) === user?.id && op.status !== 'conflict'),
  });

  const localNavigationArrived = Boolean(navTarget && myCompletedDestinationIds.has(navTarget.id));
  const effectiveNavigationActive = Boolean(journeyActive && navTarget && !navigationStoppedLocally);
  const footprintOwner = useMemo(() => effectiveNavigationActive && !localNavigationArrived && navTarget && groupId && user?.id
    ? { userId: user.id, groupId, destinationId: navTarget.id } : null,
  [effectiveNavigationActive, localNavigationArrived, navTarget, groupId, user?.id]);
  const liveFootprintDots = useSyncExternalStore(subscribeFootprints, () => liveFootprints(footprintOwner));
  const liveFootprintRouteLegs = useSyncExternalStore(subscribeFootprints, () => liveFootprintRoutes(footprintOwner));
  const selfRoutePointsRef = useRef<readonly Coordinates[] | undefined>(undefined);
  const routeFixKey = effectiveNavigationActive && !localNavigationArrived
    ? [navTarget?.id, navTarget?.coordinates.latitude, navTarget?.coordinates.longitude].join('|') : '';
  const foregroundLocation = foregroundLocationConfiguration({
    navigationActive: effectiveNavigationActive || (d6Enabled && homeNearMeeting),
    highAccuracy: d6Enabled || highAccuracy, sharingEnabled: preferencesReady && sharingEnabled,
    hasMembership: members.some(member => member.userId === user?.id), appState: AppState.currentState,
  });
  const {
    deviceCoords,
    sourceHealthKind,
    deviceAccuracyM,
    deviceCoordsAcceptedAtMs,
    appState,
    refreshDeviceLocation,
    latestLocationSampleRef,
    lifecycle: deviceLocationLifecycle,
  } = useDeviceLocation({
    accessReady: preferencesReady && (state !== null || groupStateError === 'not_member'),
    groupId,
    highAccuracy: foregroundLocation.highAccuracy,
    powerMode: foregroundLocation.powerMode,
    teamNavigationActive: effectiveNavigationActive,
    navigationTargetKey: routeFixKey,
    sharingEnabled: preferencesReady && sharingEnabled,
    hasMembership: members.some(m => m.userId === user?.id),
    onIncomingSample: sample => {
      navigationStartSampleRef.current = sample;
      if (user?.id) recordMotionSample(user.id, sample);
      if (footprintOwner) {
        void recordFootprint(footprintOwner, sample).catch(() => undefined);
        if (selfRoutePointsRef.current && selfRoutePointsRef.current.length > 1) {
          void recordFootprintRoute(footprintOwner, selfRoutePointsRef.current).catch(() => undefined);
        }
      }
      incomingArrivalHandlerRef.current();
    },
  });
  const latestNavigationSample = preferencesReady && sharingEnabled ? latestLocationSampleRef.current : null;
  navigationStartSampleRef.current = latestNavigationSample;
  const navigationRouteOrigin = getNavigationOrigin();
  const progressSampledAt = latestNavigationSample
    ? Math.min(Date.now(), latestNavigationSample.timestamp) : deviceCoordsAcceptedAtMs;
  const navigationStartFrameLifecycle = (
    <MapNavigationStartFrameResource
      deviceCoords={navigationRouteOrigin ?? null}
      refreshStartFrame={refreshStartFrame}
    />
  );

  const reference = useMemo<MemberLocation | undefined>(
    () =>
      members.find((m) => m.userId === user?.id) ??
      members.find((m) => m.role === 'leader') ??
      members[0],
    [members, user?.id],
  );
  const fromCoords = deviceCoords ?? reference?.coordinates ?? undefined;
  const numericDistance = fromCoords && navTarget ? distanceMeters(fromCoords, navTarget.coordinates) : undefined;

  // Lock MapView initialRegion to the first available center so GPS churn
  // does not rewrite GroupMap prop identity on every sample.
  const [mapInitialCenter, setMapInitialCenter] = useState<Coordinates | null>(
    fromCoords ?? null,
  );
  if (mapInitialCenter == null && fromCoords != null) setMapInitialCenter(fromCoords);

  // OTA-01: single authoritative team gathering projection for map / broadcast /
  // notification / passive surfaces. Personal ETA/mode/progress never write here.
  // Prefer live session; do not invent a synthetic active session from sharedTargetId
  // alone when session status is already terminal (avoids false en_route after End).
  const teamGatheringState = useMemo(
    () =>
      projectTeamGatheringState({
        journeyStatus: state?.group.journeyStatus,
        activeDestinationId: state?.group.activeDestinationId,
        journeyStartedAt: state?.group.journeyStartedAt,
        navigationSession: navigationSessionState.session
          ? {
              destinationId: navigationSessionState.session.destinationId,
              status: navigationSessionState.session.status,
              version: navigationSessionState.session.version,
              startedAt: navigationSessionState.session.startedAt,
            }
          : navigationSessionState.loading && sharedTargetId
            ? {
                // Optimistic path only while first session fetch is in flight.
                destinationId: sharedTargetId,
                status: 'active',
                version: 0,
                startedAt: state?.group.journeyStartedAt,
              }
            : null,
        destinations: destinations.map((d) => ({
          id: d.id,
          order: d.order,
          closedAt: d.closedAt,
        })),
      }),
    [
      destinations,
      navigationSessionState.loading,
      navigationSessionState.session,
      sharedTargetId,
      state?.group.activeDestinationId,
      state?.group.journeyStartedAt,
      state?.group.journeyStatus,
    ],
  );

  const navigationAckRef = useRef<string | null>(null);
  const privacyHydratedUserRef = useRef<string | null>(null);

  const sharingHydrationLifecycle = (
    <MapSharingHydrationResource
      preferencesReady={preferencesReady}
      user={user}
      privacyHydratedUserRef={privacyHydratedUserRef}
      setSharingEnabled={setSharingEnabled}
    />
  );

  const [sharingApplying, setSharingApplying] = useState(false);
  const handleSharingEnabledChange = useCallback(async (enabled: boolean) => {
    if (!user?.id) return false;
    if (enabled) {
      await AsyncStorage.removeItem('pref.journeyBackgroundExplained');
      const granted = await requestLocationPermission();
      if (!granted) return false;
    }
    setSharingEnabled(enabled);
    const pendingWrite = rememberLocationSharing(user.id, enabled).then(() => null, error => error);
    if (!enabled) {
      await stopBackgroundJourney().catch(() => undefined);
      await purgeLocationOutbox().catch(() => undefined);
      if (navigationSessionState.session) {
        await navigationSessionState.ack('sharing_disabled', {
          source: 'settings_privacy_switch',
        }).catch(() => undefined);
      }
    }
    try {
      const writeError = await pendingWrite;
      if (writeError) throw writeError;
      await syncLocationSharing(user.id);
      return true;
    } catch {
      await diagnostics.write({
        event: 'diagnostic_error',
        errorCode: 'privacy_sync_failed',
        success: false,
      }).catch(() => undefined);
      // Local consent wins while offline; recovery retries the durable intent.
      Alert.alert(t('settings.locationSharingSyncFailed'));
      return false;
    }
  }, [setSharingEnabled, navigationSessionState, user?.id, t]);
  const handleSharingEnabledChangeAnimated = useCallback(() => {
    if (sharingApplying) return;
    const nextEnabled = !sharingEnabled;
    const copy = locationSharingConfirmCopy(nextEnabled);
    confirmAction({
      title: t(copy.titleKey),
      message: t(copy.bodyKey),
      destructive: copy.destructive,
    }, () => {
      void (async () => {
        setSharingApplying(true);
        try {
          await handleSharingEnabledChange(nextEnabled);
        } finally {
          setSharingApplying(false);
        }
      })();
    });
  }, [handleSharingEnabledChange, sharingApplying, sharingEnabled, t]);

  const navigationAckLifecycle = (
    <MapNavigationAckResource
      isLeader={isLeader}
      navigationSessionState={navigationSessionState}
      navigationAckRef={navigationAckRef}
      sharingEnabled={sharingEnabled}
    />
  );

  // Prefer local prefs (available before inPassiveMode is derived below) so
  // passive mode can skip MapKit work without a temporal dead zone.
  const mapRoutesEnabled = effectiveNavigationActive && !localNavigationArrived && (d6Enabled || !(preferencesReady && passiveCompanionMode));
  const { selfRoute, memberRoutes, selfRouteGeneration, lifecycle: mapKitRouteLifecycle } = useMapKitRoutes({
    selfCoordinates: navigationRouteOrigin,
    members: [], // Member routes are already disabled by this hook; no peer-coordinate cloning.
    gathering: mapRoutesEnabled && sharingEnabled ? activePoint : null,
    travelMode,
    highAccuracy: mapRoutesEnabled && (d6Enabled || highAccuracy),
    arrivalRadiusM: localArrivalRadiusM,
    foregroundActive: foregroundUi,
    onSelfRoute: route => {
      if (footprintOwner && route && route.points.length > 1) {
        void recordFootprintRoute(footprintOwner, route.points).catch(() => undefined);
      }
    },
  });
  selfRoutePointsRef.current = selfRoute?.points;
  const filteredLiveFootprints = useMemo(
    () => filterFootprintTrail(liveFootprintDots, {
      referenceRoutes: liveFootprintRouteLegs,
      referenceRoute: selfRoute?.points,
    }),
    [liveFootprintDots, liveFootprintRouteLegs, selfRoute?.points],
  );

  // Foreground arrival: tools slider is the product geofence (30/50/100/300).
  // Session rows default to 50 m and must not shrink a user-chosen 300 m.
  const foregroundArrivalRef = useRef<{ key: string; state: ArrivalState; sampledAtMs: number | null } | null>(null);
  const foregroundAckRef = useRef<string | null>(null);
  const autoArrivalMarkedRef = useRef<string | null>(null);
  const arrivalFeedbackShownRef = useRef<string | null>(null);
  /** In-flight complete-stop dest ids — ignore re-entry until settled (SUG-2). */
  const completingDestIdsRef = useRef<Set<string>>(new Set());
  const [arrivalCelebrateDestId, setArrivalCelebrateDestId] = useState<string | null>(null);
  const homeCelebration = useSharedValue(0);
  const playHomeCelebration = useCallback(() => {
    const fadeMs = 220;
    homeCelebration.set(withSequence(
      withTiming(1, { duration: fadeMs }),
      withDelay(PERSONAL_ARRIVAL_CELEBRATE_MS - 2 * fadeMs, withTiming(0, { duration: fadeMs }), ReduceMotion.Never),
    ));
  }, [homeCelebration]);
  const [requestingStartDestId, setRequestingStartDestId] = useState<string | null>(null);

  /** Keep the legacy carousel card in place through its completion animation. */
  const startArrivalCardExit = useCallback((
    destination: Destination,
    indexAtStart = 0,
  ) => {
    if (!isForegroundUi()) return;
    const started = beginArrivalCardExit(
      arrivalExitRecordsRef.current,
      destination.id,
      Date.now(),
      indexAtStart,
    );
    if (!started) return; // idempotent — no double exit / ghost
    if (d6Enabled) playHomeCelebration();
    setArrivalExitRecords((prev) => {
      const next = new Map(prev);
      next.set(destination.id, started);
      return next;
    });
    setArrivalExitSnapshots((prev) => {
      const next = new Map(prev);
      next.set(destination.id, destination);
      return next;
    });
    // Replace any personal-arrival timer so it cannot clear completion feedback.
    cancelCelebrateClearTimer(celebrateClearTimersRef.current, destination.id);
    setArrivalCelebrateDestId(destination.id);
    armCelebrateClearTimer(
      celebrateClearTimersRef.current,
      destination.id,
      ARRIVAL_EFFECT_HOLD_MS,
      () => {
        setArrivalCelebrateDestId((cur) => (cur === destination.id ? null : cur));
      },
    );

    const clearTimers = () => {
      const list = arrivalExitTimersRef.current.get(destination.id);
      if (list) {
        for (const t of list) clearTimeout(t);
        arrivalExitTimersRef.current.delete(destination.id);
      }
    };
    clearTimers();
    const timers: ReturnType<typeof setTimeout>[] = [];
    timers.push(
      setTimeout(() => {
        setArrivalExitRecords((prev) => {
          const cur = prev.get(destination.id);
          if (!cur) return prev;
          const next = new Map(prev);
          next.set(destination.id, { ...cur, phase: 'exit' });
          return next;
        });
      }, ARRIVAL_EFFECT_HOLD_MS),
    );
    timers.push(
      setTimeout(() => {
        setArrivalExitRecords((prev) => {
          const next = new Map(prev);
          next.delete(destination.id);
          return next;
        });
        setArrivalExitSnapshots((prev) => {
          const next = new Map(prev);
          next.delete(destination.id);
          return next;
        });
        arrivalExitTimersRef.current.delete(destination.id);
      }, ARRIVAL_EFFECT_HOLD_MS + ARRIVAL_CARD_EXIT_MS),
    );
    arrivalExitTimersRef.current.set(destination.id, timers);
  }, [d6Enabled, playHomeCelebration]);

  // Detect newly completed stops → start hold/exit (not historical closed on mount).
  const knownClosedDestIdsRef = useRef<Set<string> | null>(null);
  /**
   * Full visible carousel order (open + hold/exit). Open-only ranks collide when
   * a second card closes while the first is still exiting (#149 Sol r3).
   */
  const nextStopPromptInputRef = useRef({ allScopedDestinations, dailyAccommodations, groupId, canEditItinerary, meetRedMin, t });
  nextStopPromptInputRef.current = { allScopedDestinations, dailyAccommodations, groupId, canEditItinerary, meetRedMin, t };
  const promptAfterStopCompleted = useCallback((completed: Destination) => {
    const input = nextStopPromptInputRef.current;
    if (!input.canEditItinerary || !input.groupId) return;
    void promptNextStopTime({ completed, destinations: input.allScopedDestinations, dailyAccommodations: input.dailyAccommodations,
      groupId: input.groupId, redMinutes: input.meetRedMin, t: input.t });
  }, []);
  const arrivalCardsLifecycle = (
    <MapArrivalCardsResource
      allScopedDestinations={allScopedDestinations}
      arrivalExitContextRef={arrivalExitContextRef}
      arrivalExitContext={arrivalExitContext}
      arrivalExitTimersRef={arrivalExitTimersRef}
      celebrateClearTimersRef={celebrateClearTimersRef}
      setArrivalExitRecords={setArrivalExitRecords}
      setArrivalExitSnapshots={setArrivalExitSnapshots}
      setArrivalCelebrateDestId={setArrivalCelebrateDestId}
      knownClosedDestIdsRef={knownClosedDestIdsRef}
      state={state}
      groupId={groupId}
      loading={loading}
      prevVisibleDestOrderRef={prevVisibleDestOrderRef}
      uiVisible={uiVisible}
      openDestinations={openDestinations}
      startArrivalCardExit={startArrivalCardExit}
      onStopClosed={promptAfterStopCompleted}
      arrivalExitRecords={arrivalExitRecords}
    />
  );


  // Wired after promptCompleteAfterArrival is defined (see below).
  const afterPersonalArrivalRef = useRef<
    (destination: Destination, opts?: { promptComplete?: boolean }) => void
  >(() => undefined);

  const arrivalSubmitInFlight = useRef(new Set<string>());
  /** Manual undo suppresses auto-arrival until the member leaves and re-enters. */
  const manualUndoSuppressedRef = useRef(new Map<string, BackgroundManualUndoMarker>());
  const automaticArrivalRetryAt = useRef(0);
  /**
   * Resolve the session for the current destination/scope once, and reuse it
   * for arrivals, undo, completion, and any terminal command.  A local Start
   * alias is intentionally preferred while it is present: the server may
   * still expose the previous session for the same destination during an
   * offline restart.  useJourneyNavigation clears that alias after the Start
   * is acknowledged or settled, allowing a later remote session to win.
   */
  const resolveCurrentNavigationSessionId = useCallback((destination: Destination): string | null => {
    if (navigationStoppedLocally || hasRequestedEnd(destination.id)
      || sharedTargetId !== destination.id) return null;
    // A Start tap is visible before its local receipt/session alias commits.
    // Do not bind arrivals to the previous local/server session in that gap.
    if (journeyBusy && pendingLeaderTargetId === destination.id) return null;
    if (localNavigationSessionId && navTarget?.id === destination.id) {
      return localNavigationSessionId;
    }
    const session = navigationSessionState.session;
    if (session?.status === 'active'
      && session.destinationId === destination.id
      && (session.scopeSubgroupId ?? null) === (destination.subgroupId ?? null)) {
      return session.id;
    }
    return null;
  }, [localNavigationSessionId, navTarget?.id, journeyBusy, pendingLeaderTargetId,
    navigationSessionState.session, navigationStoppedLocally, sharedTargetId, hasRequestedEnd]);
  // Prefer the local Start operation as the stable identity while its server
  // session alias is hydrating; adding the server id must not reset an undo
  // suppression inside the same trip.
  const arrivalSessionKey = navTarget
    ? resolveCurrentNavigationSessionId(navTarget) ?? 'local'
    : localNavigationSessionId ?? navigationSessionId ?? 'local';
  const arrivalContext = `${groupId ?? ''}:${user?.id ?? ''}:${myScopeId ?? 'main'}:${arrivalSessionKey}`;
  const automaticArrivalEnabledRef = useRef(false);
  automaticArrivalEnabledRef.current = journeyActive && sharingEnabled;
  const arrivalContextRef = useRef(arrivalContext);
  arrivalContextRef.current = arrivalContext;
  const foregroundUndoHydrationRef = useRef<{ key: string; pending: boolean }>({ key: '', pending: false });
  const foregroundUndoHydrationSequenceRef = useRef(0);
  const foregroundUndoMutationSequenceRef = useRef(0);
  const currentArrivalNavigationSessionId = navTarget
    ? resolveCurrentNavigationSessionId(navTarget)
    : null;
  // Include the destination separately from arrivalContext: a local route
  // can change cards before a server session id exists.
  const foregroundUndoHydrationKey = `${arrivalContext}:${navTarget?.id ?? ''}:${currentArrivalNavigationSessionId ?? ''}`;


  const commitPersonalArrival = useCallback(async (destination: Destination, targetUserId: string, arrivedAt: string, automatic = false) => {
    if (!groupId || !user?.id) return;
    // The route can paint the tap before SQLite saves its Start. Wait for the
    // bound session instead of emitting a sessionless arrival into that gap.
    if (pendingLeaderTargetId === destination.id && !resolveCurrentNavigationSessionId(destination)) return;
    const context = arrivalContext;
    const stillCurrent = () => mapMountedRef.current && arrivalContextRef.current === context;
    const key = `${context}:${destination.id}:${targetUserId}`;
    if (arrivalSubmitInFlight.current.has(key)) return;
    arrivalSubmitInFlight.current.add(key);
    try {
      const access = automatic ? await captureLocationAccess(groupId, true) : null;
      if (automatic && (!access || !isLocationAccessCurrent(access))) {
        if (!stillCurrent()) return;
        if (autoArrivalMarkedRef.current === destination.id) autoArrivalMarkedRef.current = null;
        automaticArrivalRetryAt.current = Date.now() + 60_000;
        return;
      }
      if (!stillCurrent() || (automatic && !automaticArrivalEnabledRef.current)) return;
      const sessionId = resolveCurrentNavigationSessionId(destination);
      if (automatic && !sessionId) return;
      setLocalActionError(null);
      const operation = automatic ? await enqueueAutomaticArrival({
        groupId, actorId: user.id, destination, navigationSessionId: sessionId!, navigationSessionAliases: arrivalSessionScope, sampledAtMs: Date.parse(arrivedAt),
      }) : await enqueueArrival({ groupId, actorId: user.id, userId: targetUserId, destination, arrivedAt,
        occurredAt: arrivedAt,
        navigationSessionId: resolveCurrentNavigationSessionId(destination),
        // Arrival never completes a gathering stop.  Completion is an
        // explicit leader action, including a one-person subgroup.
        completeSolo: false });
      if (stillCurrent() && targetUserId === user.id && effectiveArrivalForOperation(operation)?.arrived !== false) afterPersonalArrivalRef.current(destination, { promptComplete: false });
      // The receipt is durable now. Transport failure must not undo the local
      // arrival or keep the button busy while offline; outbox state owns errors.
      void syncArrival(operation)
        .then(async status => {
          if (status !== 'acked') return;
          if (!stillCurrent()) return;
          await Promise.all([
            loadGatheringWorkflow().catch(() => undefined),
            refresh().catch(() => undefined),
          ]);
        })
        .catch(() => undefined);
    } catch (error) {
      if (!stillCurrent()) return;
      if (automatic && autoArrivalMarkedRef.current === destination.id) {
        autoArrivalMarkedRef.current = null;
        // A persistent disk/privacy-store error must not alert on every GPS fix.
        automaticArrivalRetryAt.current = Date.now() + 60_000;
      }
      setArrivalCelebrateDestId(cur => cur === destination.id ? null : cur);
      if (arrivalFeedbackShownRef.current === destination.id) arrivalFeedbackShownRef.current = null;
      if (!(error instanceof Error && error.name === 'ArrivalSyncConflict')) {
        setLocalActionError({ title: t('arrival.failedTitle'), message: arrivalErrorMessage(error, t), destinationId: destination.id });
      }
    } finally {
      arrivalSubmitInFlight.current.delete(key);
    }
  }, [arrivalContext, arrivalSessionScope, groupId, user?.id, pendingLeaderTargetId, loadGatheringWorkflow, refresh, t, resolveCurrentNavigationSessionId]);

  const evaluateForegroundArrival = useCallback(() => {
    // Raw fixes stay current while stationary without forcing a map rerender.
    // The same reducer runs immediately when a new target is synchronized.
    const fix = latestLocationSampleRef.current;
    const deviceCoords = fix?.coordinates;
    const deviceAccuracyM = fix?.accuracy;
    const deviceCoordsAcceptedAtMs = fix?.timestamp ?? null;
    if (!mapFocused || !sharingEnabled || !isForegroundLocationState(appState)
      || !canEvaluateSynchronizedArrival({ sampledAt: deviceCoordsAcceptedAtMs,
        now: Date.now(), accuracyM: deviceAccuracyM, radiusM: localArrivalRadiusM })) return;
    // Auto-arrive while navigating (shared flock session or local path plan).
    // tools slider radius is authoritative (e.g. 300 m).
    if (!journeyActive || !navTarget || !deviceCoords) {
      foregroundArrivalRef.current = null;
      return;
    }
    if (!currentArrivalNavigationSessionId) return;
    if (foregroundUndoHydrationRef.current.pending
      && foregroundUndoHydrationRef.current.key === foregroundUndoHydrationKey) return;
    if (myCompletedDestinationIds.has(navTarget.id)) {
      return;
    }
    const serverSession = navigationSessionState.session;
    const session = serverSession?.destinationId === navTarget.id
      && (serverSession.scopeSubgroupId ?? null) === (navTarget.subgroupId ?? null)
      && (serverSession.id === currentArrivalNavigationSessionId
        || serverSession.requestId === currentArrivalNavigationSessionId) ? serverSession : null;
    const key = synchronizedArrivalTargetKey(session?.id, navTarget, localArrivalRadiusM);
    if (session?.id && foregroundAckRef.current && !foregroundAckRef.current.startsWith(`${session.id}:`)) {
      foregroundAckRef.current = null;
    }
    if (!session) {
      foregroundAckRef.current = null;
    }
    const straightM = distanceMeters(deviceCoords, navTarget.coordinates);
    const suppressionKey = `${arrivalSessionKey}:${navTarget.id}:${user?.id ?? ''}`;
    const fallbackUndo = arrivalOperations
      .filter(op => op.operationType === 'record_arrival'
        && op.entityId === navTarget.id
        && (op.actorId ?? op.payload.actorId) === user?.id
        && op.payload.actorId === user?.id
        && op.payload.userId === user?.id
        && String(op.payload.navigationSessionId ?? op.payload.sessionId ?? '') === (currentArrivalNavigationSessionId ?? '')
        && op.payload.arrived === false)
      .sort((a, b) => {
        const aTime = typeof a.payload.occurredAt === 'string' ? Date.parse(a.payload.occurredAt) : Number.NaN;
        const bTime = typeof b.payload.occurredAt === 'string' ? Date.parse(b.payload.occurredAt) : Number.NaN;
        return (Number.isFinite(aTime) ? aTime : a.createdAt)
          - (Number.isFinite(bTime) ? bTime : b.createdAt);
      })
      .at(-1);
    const manualUndo = manualUndoSuppressedRef.current.get(suppressionKey)
      ?? (fallbackUndo ? {
        actorId: user?.id ?? '',
        groupId: groupId ?? '',
        destinationId: navTarget.id,
        navigationSessionId: currentArrivalNavigationSessionId ?? '',
        operationId: fallbackUndo.id,
        occurredAt: typeof fallbackUndo.payload.occurredAt === 'string'
          ? fallbackUndo.payload.occurredAt
          : new Date(fallbackUndo.createdAt).toISOString(),
        suppressed: true,
      } satisfies BackgroundManualUndoMarker : null);
    if (manualUndo?.suppressed) {
      const leftRadius = straightM > localArrivalRadiusM;
      if (!leftRadius) return;
      foregroundUndoMutationSequenceRef.current += 1;
      const releasedUndo = { ...manualUndo, suppressed: false };
      manualUndoSuppressedRef.current.set(suppressionKey, releasedUndo);
      void releaseBackgroundManualUndo(releasedUndo);
      foregroundArrivalRef.current = null;
    } else if (manualUndo) {
      // A released marker is intentionally hydrated so it wins over an old
      // outbox row, but it must not block a legitimate re-entry. Keep it in
      // memory so the fallback outbox scan cannot resurrect that old undo.
    }
    if (foregroundArrivalRef.current?.key === key
      && foregroundArrivalRef.current.sampledAtMs === deviceCoordsAcceptedAtMs) return;
    const previous = foregroundArrivalRef.current?.key === key
      ? foregroundArrivalRef.current.state
      : createArrivalState(straightM);
    // Accuracy-aware reducer is authoritative — do not OR a bare distance
    // check (low-accuracy samples inside radius must not auto-arrive alone).
    const next = reduceArrival(
      previous,
      {
        distanceM: straightM,
        accuracyM: deviceAccuracyM,
      },
      { radiusM: localArrivalRadiusM },
    );
    const arrivedNow = next.status === 'arrived';
    foregroundArrivalRef.current = {
      key,
      state: next,
      sampledAtMs: deviceCoordsAcceptedAtMs!,
    };
    // The arrival RPC updates navigation_member_states transactionally.
    // A separate arrived ACK could commit before the durable arrival operation.
    const ackStatus = next.status === 'arriving' ? 'arriving' : null;
    const ackKey = session && ackStatus ? `${session.id}:${ackStatus}` : null;
    if (session && ackStatus && ackKey && foregroundAckRef.current !== ackKey) {
      foregroundAckRef.current = ackKey;
      void navigationSessionState.ack(ackStatus, {
        source: 'foreground_arrival_reducer',
        distanceM: straightM,
        accuracyM: deviceAccuracyM,
        consecutiveFixes: next.consecutiveFixes,
      }).catch(() => {
        if (foregroundAckRef.current === ackKey) foregroundAckRef.current = null;
      });
    }
    if (arrivedNow && user?.id && autoArrivalMarkedRef.current !== navTarget.id
      && Date.now() >= automaticArrivalRetryAt.current) {
      // One automatic attempt per destination; manual retry remains available after rejection.
      autoArrivalMarkedRef.current = navTarget.id;
      void commitPersonalArrival(navTarget, user.id, new Date(deviceCoordsAcceptedAtMs!).toISOString(), true);
    }
    if (!arrivedNow) autoArrivalMarkedRef.current = null;
  }, [
    mapFocused,
    sharingEnabled,
    appState,
    commitPersonalArrival,
    journeyActive,
    pendingLeaderTargetId,
    loadGatheringWorkflow,
    localArrivalRadiusM,
    myCompletedDestinationIds,
    arrivalSessionKey,
    navTarget,
    navigationSessionState.ack,
    navigationSessionState.session,
    navigationSessionState.memberState?.localStatus,
    isLeader,
    patchLocalArrival,
    arrivalOperations,
    currentArrivalNavigationSessionId,
    foregroundUndoHydrationKey,
    user?.id,
  ]);
  incomingArrivalHandlerRef.current = evaluateForegroundArrival;
  const foregroundArrivalLifecycle = (
    <MapForegroundArrivalResource
      foregroundArrivalRef={foregroundArrivalRef}
      foregroundAckRef={foregroundAckRef}
      autoArrivalMarkedRef={autoArrivalMarkedRef}
      automaticArrivalRetryAt={automaticArrivalRetryAt}
      arrivalFeedbackShownRef={arrivalFeedbackShownRef}
      manualUndoSuppressedRef={manualUndoSuppressedRef}
      foregroundUndoHydrationRef={foregroundUndoHydrationRef}
      foregroundUndoHydrationKey={foregroundUndoHydrationKey}
      groupId={groupId}
      user={user}
      navTarget={navTarget}
      currentArrivalNavigationSessionId={currentArrivalNavigationSessionId}
      setArrivalCelebrateDestId={setArrivalCelebrateDestId}
      arrivalContext={arrivalContext}
      arrivalSessionKey={arrivalSessionKey}
      foregroundUndoHydrationSequenceRef={foregroundUndoHydrationSequenceRef}
      foregroundUndoMutationSequenceRef={foregroundUndoMutationSequenceRef}
      incomingArrivalHandlerRef={incomingArrivalHandlerRef}
      arrivalOperations={arrivalOperations}
      evaluateForegroundArrival={evaluateForegroundArrival}
    />
  );
  const initialJourneyRef = useRef<{
    key: string;
    distanceM: number;
    source: DistanceSource;
    startCoords: NonNullable<typeof deviceCoords>;
  } | null>(null);
  const lastRouteDistanceRef = useRef<number | undefined>(undefined);
  const departedStartRef = useRef(false);
  /** GPS at last route sample — local estimate between throttled route results (#145). */
  /** Sticky presentation across GPS/route gaps + monotonic progress max (#145). */
  const presentationStickyRef = useRef<{
    key: string | null;
    progressMax: number | null;
    distanceM: number | null;
    etaSeconds: number | null;
    progress: number | null;
  }>({
    key: null,
    progressMax: null,
    distanceM: null,
    etaSeconds: null,
    progress: null,
  });
  const [progressMaxSticky, setProgressMaxSticky] = useState<number | null>(null);
  const [lastValidPresentation, setLastValidPresentation] = useState<{
    distanceM: number | null;
    etaSeconds: number | null;
    progress: number | null;
    travelMode: TravelMode;
  }>({ distanceM: null, etaSeconds: null, progress: null, travelMode });
  const [initialDistanceM, setInitialDistanceM] = useState<number | undefined>();
  const [distanceSource, setDistanceSource] = useState<DistanceSource | undefined>();
  const [progressDepartedStart, setProgressDepartedStart] = useState(false);
  const backgroundPermissionDeniedRef = useRef<string | null>(null);
  const backgroundStartedKeyRef = useRef<string | null>(null);
  const showLocationPermissionAlert = useCallback(
    (
      title = t('location.permissionTitle'),
      body = t('location.permissionBody'),
    ) => {
      Alert.alert(
        title,
        body,
        [
          { text: t('common.cancel'), style: 'cancel' },
          {
            text: t('location.openSettings'),
            onPress: () => void Linking.openSettings().catch(() => undefined),
          },
        ],
      );
    },
    [t],
  );

  // State mirrors of journey refs so personal-progress memo recomputes cleanly.
  const [journeyStartCoords, setJourneyStartCoords] = useState<
    NonNullable<typeof deviceCoords> | null
  >(null);
  const [lastRouteDistanceM, setLastRouteDistanceM] = useState<number | undefined>();
  const [backgroundPermissionsPreparedFor, setBackgroundPermissionsPreparedFor] =
    useState<string | null>(null);
  const backgroundPermissionPrepareInFlightRef = useRef<string | null>(null);
  const backgroundPermissionAttemptedRef = useRef<string | null>(null);

  // Journey progress baseline (foreground only) — separate from GPS ownership.
  const publishJourneyBaseline = useMapJourneyProgressPublication();
  const journeyBaselineInput = {
    journeyActive,
    groupId,
    navTarget,
    initialJourneyRef,
    lastRouteDistanceRef,
    departedStartRef,
    presentationStickyRef,
    setInitialDistanceM,
    setDistanceSource,
    setProgressDepartedStart,
    setJourneyStartCoords,
    setLastRouteDistanceM,
    setProgressMaxSticky,
    setLastValidPresentation,
    travelMode,
    navigationSessionState,
    state,
    deviceCoords,
    selfRoute,
    deviceAccuracyM,
    selfRouteGeneration,
  } satisfies MapJourneyBaselineInput;
  const journeyBaselineLifecycle = (
    <MapJourneyBaselineResource
      input={journeyBaselineInput}
      publishBaseline={publishJourneyBaseline}
    />
  );

  const backgroundEtaRef = useRef<{ etaToPinSeconds?: number; etaTargetAtMs?: number; etaSampledAtMs?: number; lastEtaDistanceM?: number; personalArrivalAtMs?: number; personalArrivalSequence?: number; personalArrivalCorrectionAtMs?: number; personalArrived?: boolean }>({});
  const backgroundJourneyWantedRef = useRef<string | null>(null);
  const backgroundSharingScope = preferencesReady && sharingEnabled && groupId && user?.id
    && members.some(member => member.userId === user.id) ? `${user.id}:${groupId}` : null;
  backgroundJourneyWantedRef.current = backgroundSharingScope;
  /**
   * Single foreground/background GPS owner:
   * - App active → foreground watch (useDeviceLocation); background task STOPPED.
   * - App background → allDay group presence, or denser journey profile.
   * Avoid overlapping GPS consumers; device measurements determine actual energy savings.
   */
  const backgroundLocationLifecycle = (
    <MapBackgroundLocationResource
      backgroundSharingScope={backgroundSharingScope}
      groupId={groupId}
      backgroundStartedKeyRef={backgroundStartedKeyRef}
      backgroundPermissionAttemptedRef={backgroundPermissionAttemptedRef}
      setBackgroundPermissionsPreparedFor={setBackgroundPermissionsPreparedFor}
      appState={appState}
      backgroundPermissionDeniedRef={backgroundPermissionDeniedRef}
      sharingEnabled={sharingEnabled}
      backgroundPermissionsPreparedFor={backgroundPermissionsPreparedFor}
      backgroundPermissionPrepareInFlightRef={backgroundPermissionPrepareInFlightRef}
      effectiveNavigationActive={effectiveNavigationActive}
      language={language}
      backgroundJourneyWantedRef={backgroundJourneyWantedRef}
      navTarget={navTarget}
      myScopeId={myScopeId}
      deviceCoords={deviceCoords}
      resolveCurrentNavigationSessionId={resolveCurrentNavigationSessionId}
      pendingLeaderTargetId={pendingLeaderTargetId}
      highAccuracy={highAccuracy}
      travelMode={travelMode}
      localArrivalRadiusM={localArrivalRadiusM}
      canEditItinerary={canEditItinerary}
      members={members}
      sessionEligibleMembers={sessionEligibleMembers}
      initialJourneyRef={initialJourneyRef}
      user={user}
      activeDestinationArrivals={activeDestinationArrivals}
      state={state}
      lastValidPresentation={lastValidPresentation}
      lastRouteDistanceM={lastRouteDistanceM}
      colors={colors}
      membership={membership}
      journeyStartCoords={journeyStartCoords}
      progressDepartedStart={progressDepartedStart}
      progressMaxSticky={progressMaxSticky}
      backgroundEtaRef={backgroundEtaRef}
      selfRoute={selfRoute}
      mapFocused={mapFocused}
      preferencesReady={preferencesReady}
      localNavigationSessionId={localNavigationSessionId}
      journeyActive={journeyActive}
      navigationSessionId={navigationSessionId}
      hasNavigationSession={hasNavigationSession}
      navigationStoppedLocally={navigationStoppedLocally}
      showLocationPermissionAlert={showLocationPermissionAlert}
      baselineInput={journeyBaselineInput}
      publishBaseline={publishJourneyBaseline}
    />
  );

  useMountEffect(() => () => void stopBackgroundJourney());

  const trackingModeLifecycle = (
    <MapTrackingModeResource
      sharingEnabled={sharingEnabled}
      appState={appState}
      effectiveNavigationActive={effectiveNavigationActive}
      highAccuracy={highAccuracy}
    />
  );

  const lastFittedRouteRef = useRef<string | null>(null);
  const routeCameraLifecycle = (
    <MapRouteCameraResource
      allowAutoFit={!d6Enabled || !homeDetail}
      activePoint={activePoint}
      travelMode={travelMode}
      lastFittedRouteRef={lastFittedRouteRef}
      selfRoute={selfRoute}
      mapRef={mapRef}
      deviceCoords={deviceCoords}
    />
  );
  const { lifecycle: stragglerReportingLifecycle,
    stragglers,
  } = useStragglerReporting({
    navigationActive: effectiveNavigationActive,
    fromCoords,
    group,
    groupId,
    isLeader,
    state,
    user,
  });

  // Organizer exception center — leader-only derived list (no second source of truth).
  const exceptionArrivedUserIds = useMemo(() => {
    const ids = new Set<string>();
    const pointId =
      navigationSessionState.session?.destinationId
      ?? activePoint?.id
      ?? null;
    if (pointId) {
      for (const entry of activeDestinationArrivals) {
        if (entry.destinationId === pointId) ids.add(entry.userId);
      }
    }
    return ids;
  }, [
    members,
    activeDestinationArrivals,
    navigationSessionState.session?.destinationId,
    activePoint?.id,
  ]);
  const {
    exceptions: organizerExceptions,
    lifecycle: organizerLifecycle,
  } = useOrganizerExceptions({
    enabled: !!isLeader,
    groupId,
    groupState: state,
    gatheringPoint: activePoint ?? null,
    navigationSessionId: navigationSessionState.session?.id ?? null,
    stragglers,
    arrivedUserIds: exceptionArrivedUserIds,
    leaderUserId: user?.id,
  });

  // OTA-09: coordination request lifecycle — independent of navigation start.
  const coordination = useCoordinationRequests({
    groupId,
    userId: user?.id,
    enabled: !!groupId && !isDemoGroup(groupId),
  });

  const {
    requests: startRequests, seen: inboxSeen, markSeen: markInboxSeen,
    removeRequest: removeStartRequest, lifecycle: memberInboxLifecycle,
  } = useMemberInbox(groupId && !isDemoGroup(groupId) ? groupId : null, user?.id);
  const memberInbox = useMemo(() => projectMemberInbox({
    startRequests,
    destinationRequests: sortGatherRequestsFifo(gatherPointRequests),
    notices: organizerExceptions,
    coordination: coordination.requests,
    memberIds: new Set(members.map(member => member.userId)),
    userId: user?.id,
    isLeader,
    seen: inboxSeen,
  }), [startRequests, gatherPointRequests, organizerExceptions, coordination.requests, members, user?.id, isLeader, inboxSeen]);
  const openMemberInbox = useCallback((actorId: string) => {
    const member = memberInbox.byMember.get(actorId);
    if (!member?.count) return;
    lightTap();
    setMemberInboxSelection({ groupId, viewerId: user?.id, actorId });
    markInboxSeen(member.entries.flatMap(entry => {
      const id = inboxNoticeId(entry);
      return id && !inboxSeen[id] ? [id] : [];
    }));
  }, [groupId, memberInbox, inboxSeen, markInboxSeen, user?.id]);

  // Same metric as locked initial (route stays route; never silent straight fallback).
  const liveDistance =
    distanceSource != null
      ? sameMetricDistance(
          distanceSource,
          selfRoute?.distanceMeters,
          deviceCoords && navTarget
            ? distanceMeters(deviceCoords, navTarget.coordinates)
            : numericDistance,
          lastRouteDistanceRef.current,
        )
      : selfRoute?.distanceMeters ?? numericDistance;

  const movedFromStartM =
    deviceCoords && initialJourneyRef.current
      ? distanceMeters(initialJourneyRef.current.startCoords, deviceCoords)
      : 0;

  const gatedProgress =
    liveDistance != null && initialDistanceM != null
      ? gatedJourneyProgress({
          initialM: initialDistanceM,
          currentM: liveDistance,
          arrivalRadiusM: localArrivalRadiusM,
          movedFromStartM,
          hasDepartedStart: departedStartRef.current || progressDepartedStart,
        })
      : undefined;

  // Sticky "left start" so stepping back toward the pin does not snap to 0%.
  const journeyDepartedLifecycle = (
    <MapJourneyDepartedResource
      input={{
        gatedProgress,
        departedStartRef,
        progressDepartedStart,
        setProgressDepartedStart,
      }}
      baselineInput={journeyBaselineInput}
      publishBaseline={publishJourneyBaseline}
    />
  );
  const liveMembers = members.filter(m => (m.subgroupId ?? null) === (navTarget?.subgroupId ?? null));
  const liveMemberArrived = liveMembers.map(m => activeDestinationArrivals.some(a => a.destinationId === navTarget?.id && a.userId === m.userId));
  const liveGathered = navTarget ? liveMemberArrived.filter(Boolean).length : undefined;
  const personalArrivalEventSnapshot = navTarget && user?.id
    ? personalArrivalEvent(remoteArrivals, arrivalOperations, user.id, navTarget.id, arrivalSessionScope, remoteArrivalCorrections)
    : undefined;
  const personalArrivalAtMs = personalArrivalEventSnapshot?.atMs;
  const personalArrivalSequence = personalArrivalEventSnapshot?.sequence;
  const personalArrivalCorrectionAtMs = personalArrivalEventSnapshot?.correctionAtMs;
  // Near the pin, force 100% even if MapKit route distance still lags.
  const liveProgress =
    localNavigationArrived
      ? 1
      : gatedProgress?.progress;

  /**
   * Freshness clock: single timeout to the stale threshold while navigation is
   * active — not a permanent 5s polling loop on MapScreen (spec: no extra poll).
   */
  const [progressClockMs, setProgressClockMs] = useState(() => Date.now());
  const PERSONAL_PROGRESS_STALE_MS = locationStaleAfterMs(foregroundLocation.highAccuracy, foregroundLocation.powerMode);
  const progressDeadlineLifecycle = (
    <MapProgressDeadlineResource
      journeyActive={journeyActive}
      navTarget={navTarget}
      deviceCoordsAcceptedAtMs={deviceCoordsAcceptedAtMs}
      latestLocationSampleRef={latestLocationSampleRef}
      setProgressClockMs={setProgressClockMs}
      PERSONAL_PROGRESS_STALE_MS={PERSONAL_PROGRESS_STALE_MS}
    />
  );

  /**
   * Shared local personal progress — single derivation for gathering card,
   * My Progress (passive), and Live Activity. Backend upload cadence is
   * independent and must not block these surfaces.
   */
  const learnedWalkingSpeedMps = useSyncExternalStore(
    subscribeWalkingPace,
    () => getLearnedWalkingSpeedMps(user?.id),
    () => DEFAULT_WALKING_SPEED_MPS,
  );
  const travelEtaSample = homeTravel.etaSample?.targetId === navTarget?.id ? homeTravel.etaSample : null;
  const progressSurfaces = usePersonalProgressSurfaces({
    resetKey: journeyActive && groupId && navTarget
      ? `${groupId}:${navTarget.id}:${navigationSessionState.session?.id ?? state?.group.journeyStartedAt ?? ''}`
      : null,
    foregroundActive: foregroundUi,
    deviceCoords,
    sampledAtMs: progressSampledAt ?? undefined,
    targetCoords: navTarget?.coordinates,
    initialDistanceM,
    startCoords: journeyStartCoords,
    walkingSpeedMps: learnedWalkingSpeedMps,
    // Same-render sticky: gatedProgress.departed may flip before state commits.
    hasDepartedStart: progressDepartedStart || Boolean(gatedProgress?.departed),
    travelMode,
    routeEtaSeconds: selfRoute?.expectedTravelTimeSeconds ?? travelEtaSample?.seconds,
    etaAnchorGps: selfRoute ? undefined : travelEtaSample?.from,
    routeDistanceM: selfRoute?.distanceMeters,
    distanceSource: distanceSource ?? null,
    lastRouteDistanceM,
    previousProgressMax: progressMaxSticky,
    lastValidDistanceM: lastValidPresentation.distanceM,
    lastValidEtaSeconds: lastValidPresentation.etaSeconds,
    lastValidEtaTravelMode: lastValidPresentation.travelMode,
    lastValidProgress: lastValidPresentation.progress,
    routeResultGeneration: selfRouteGeneration,
    // Personal check-in / auto-arrive — not team stop completion.
    arrived: localNavigationArrived,
    // Team terminal: stop closed by leader (closedAt), not personal arrival.
    completed: Boolean(
      navTarget && teamCompletedDestinationIds.has(navTarget.id),
    ),
    arrivalRadiusM: localArrivalRadiusM,
    // Age from single stale-threshold clock while journey is active.
    sampleAgeMs:
      progressSampledAt != null
        ? Math.max(0, progressClockMs - progressSampledAt)
        : null,
    staleAfterMs: PERSONAL_PROGRESS_STALE_MS,
    fallbackDistanceM: liveDistance,
    fallbackEtaSeconds:
      selfRoute?.expectedTravelTimeSeconds
      ?? (liveDistance != null ? etaSecondsFor(liveDistance, travelMode, learnedWalkingSpeedMps) : null),
    fallbackProgress: liveProgress ?? null,
  });
  const { personalProgress } = progressSurfaces;

  const approachNoticeLifecycle = (
    <MapApproachNoticeResource
      journeyActive={journeyActive}
      navTarget={navTarget}
      personalProgress={personalProgress}
      initialDistanceM={initialDistanceM}
      localArrivalRadiusM={localArrivalRadiusM}
      localNavigationArrived={localNavigationArrived}
      navigationSessionState={navigationSessionState}
    />
  );

  // Stick presentation: monotonic progress max + last-valid distance/ETA (#145).
  const journeyStickyLifecycle = (
    <MapJourneyStickyResource
      input={{
        journeyActive,
        navTarget,
        groupId,
        navigationSessionState,
        state,
        presentationStickyRef,
        personalProgress,
        setProgressMaxSticky,
        lastValidPresentation,
        travelMode,
        setLastValidPresentation,
      }}
      baselineInput={journeyBaselineInput}
      publishBaseline={publishJourneyBaseline}
    />
  );

  // Both presentation surfaces consume the same orchestration output.
  const personalDistanceM = progressSurfaces.gatheringCard.distanceMeters;
  backgroundEtaRef.current = { etaToPinSeconds: personalProgress.etaToPinSeconds ?? undefined,
    etaTargetAtMs: progressSurfaces.liveActivityPayload.etaTargetAtMs ?? undefined,
    etaSampledAtMs: progressSurfaces.liveActivityPayload.etaSampledAtMs ?? undefined,
    lastEtaDistanceM: personalDistanceM ?? undefined, personalArrivalAtMs, personalArrivalSequence, personalArrivalCorrectionAtMs, personalArrived: localNavigationArrived };
  const personalEtaSeconds = progressSurfaces.gatheringCard.etaSeconds;
  const personalProgressRatio = progressSurfaces.gatheringCard.progress;

  // OTA-01 ticket 02: team surface + personal overlay (personal never rewrites team).
  const teamSurfaceView = useMemo(() => {
    return overlayPersonalOnTeamState(teamGatheringState, {
      userId: user?.id ?? '',
      travelMode,
      etaSeconds: personalEtaSeconds ?? null,
      location: deviceCoords
        ? { latitude: deviceCoords.latitude, longitude: deviceCoords.longitude }
        : null,
      arrived: personalProgress.arrived || localNavigationArrived,
      progress: personalProgressRatio ?? null,
      distanceMeters: personalDistanceM ?? null,
    });
  }, [
    teamGatheringState,
    user?.id,
    travelMode,
    personalEtaSeconds,
    deviceCoords,
    personalProgress.arrived,
    localNavigationArrived,
    personalProgressRatio,
    personalDistanceM,
  ]);

  // OTA-07: wait for prefs hydrate so returning passive users do not flash full chrome.
  const inPassiveMode = !d6Enabled && preferencesReady && passiveCompanionMode;
  // Dense MapScreen chrome only after prefs ready and not in passive presentation.
  const showDenseChrome = preferencesReady && (d6Enabled || !passiveCompanionMode);

  // OTA-07: same team phase + user progress as full UI; presentation only.
  // journeyGoing follows team projection, not personal ETA/progress.
  const passiveModel = useMemo(
    () =>
      buildPassiveCompanionModel({
        mode: inPassiveMode ? 'passive' : 'full',
        loading: loading && !state,
        errorMessage: groupStateError,
        destinations: destinations.map((d) => ({ id: d.id, title: d.title })),
        currentPointId:
          teamSurfaceView.team.activePointId
          ?? teamSurfaceView.team.nextPendingPointId
          ?? (navTarget ?? activePoint ?? selectedDestination)?.id
          ?? null,
        currentPointTitle: (navTarget ?? activePoint ?? selectedDestination)?.title ?? null,
        journeyGoing: teamSurfaceView.team.journeyPhase === 'en_route',
        personalProgress:
          teamSurfaceView.personal?.progress
          ?? personalProgressRatio
          ?? liveProgress
          ?? null,
        personallyArrived:
          teamSurfaceView.personal?.arrived
          ?? personalProgress.arrived
          ?? localNavigationArrived,
        personalFreshness: personalProgress.freshness,
      }),
    [
      inPassiveMode,
      loading,
      state,
      groupStateError,
      destinations,
      teamSurfaceView,
      navTarget,
      activePoint,
      selectedDestination,
      personalProgressRatio,
      personalProgress.arrived,
      personalProgress.freshness,
      liveProgress,
      localNavigationArrived,
    ],
  );

  const exitPassiveCompanionMode = useCallback(() => {
    // Display preference only — no consent/payment/vote/safety side effects.
    setPassiveCompanionMode(false);
  }, [setPassiveCompanionMode]);

  // Start the lock-screen Live Update as soon as navigation is active. GPS
  // baseline hydration can lag behind the session start; a route/straight-line
  // distance is sufficient for the initial Android notification and is
  // replaced by the locked baseline on the next render.
  const liveActivityBaselineM = initialDistanceM ?? liveDistance ?? numericDistance;
  // Preference (liveActivityEnabled) ≠ entitlement (store + Premium session).
  const liveActivityAllowed = liveActivityEnabled && (liveActivityEffective || isPro);
  const meetCountdownTarget = !effectiveNavigationActive && d6Enabled && homeNearMeeting && homePreviewStop?.meetAt
    ? homePreviewStop : undefined;
  const liveActivityTarget = navTarget ?? meetCountdownTarget;
  const meetCountdownActive = Boolean(meetCountdownTarget && !effectiveNavigationActive);
  const liveActivityScope = useMemo(
    () => JSON.stringify([groupId, liveActivityTarget?.id ?? navTargetId, meetCountdownActive ? 'meet_countdown' : currentArrivalNavigationSessionId]),
    [groupId, liveActivityTarget?.id, navTargetId, meetCountdownActive, currentArrivalNavigationSessionId],
  );
  const liveActivityStartState = liveActivityAvailability?.scope === liveActivityScope ? liveActivityAvailability.state : 'inactive';
  const navTargetSubgroup = liveActivityTarget?.subgroupId ?? myScopeId ?? null;
  const { homeEligible, homeArrived, homeMemberFaces } = useMemo(() => {
    const eligible = sessionEligibleMembers.filter(member => !member.solo
      && (member.subgroupId ?? null) === navTargetSubgroup);
    const arrivedIds = new Set<string>();
    if (navTarget?.id && activeDestinationArrivals.length > 0) {
      const eligibleIds = new Set(eligible.map(member => member.userId));
      for (let i = 0; i < activeDestinationArrivals.length; i += 1) {
        const arrival = activeDestinationArrivals[i]!;
        if (arrival.destinationId === navTarget.id && eligibleIds.has(arrival.userId)) {
          arrivedIds.add(arrival.userId);
        }
      }
    }
    const faces = eligible.map(member => {
      const avatar = displayMemberAvatar(member.avatar, member.userId, member.avatarColor);
      return {
        id: member.userId,
        emoji: avatar.emoji,
        color: avatar.color ?? '#DCE5EF',
        arrived: arrivedIds.has(member.userId),
      };
    });
    faces.sort((a, b) => Number(b.arrived) - Number(a.arrived));
    return { homeEligible: eligible, homeArrived: arrivedIds.size, homeMemberFaces: faces };
  }, [sessionEligibleMembers, navTargetSubgroup, navTarget?.id, activeDestinationArrivals]);
  const homeAllArrived = Boolean(navTarget && homeEligible.length > 0 && homeArrived >= homeEligible.length);
  const homeStop = effectiveNavigationActive || homeAllArrived ? navTarget ?? homePreviewStop : homePreviewStop;
  const homePhase: D6Journey = !homeStop ? 'empty' : homeAllArrived ? 'arrived' : effectiveNavigationActive ? 'going' : 'ready';
  const homeAnyArrived = useMemo(() => {
    if (!effectiveNavigationActive || !homeStop) return false;
    if (localNavigationArrived || personalProgress.arrived || homeArrived > 0) return true;
    if (deviceCoords && sharingEnabled && distanceMeters(deviceCoords, homeStop.coordinates) <= localArrivalRadiusM) {
      return true;
    }
    return homeEligible.some(member =>
      member.coordinates != null && distanceMeters(member.coordinates, homeStop.coordinates) <= localArrivalRadiusM,
    );
  }, [effectiveNavigationActive, homeStop, localNavigationArrived, personalProgress.arrived, homeArrived, deviceCoords, sharingEnabled, localArrivalRadiusM, homeEligible]);
  const liveActivityMembers = d6Enabled ? homeEligible : liveMembers;
  const homeSelf = displayMemberAvatar(user?.avatar, user?.id ?? '', user?.avatarColor);
  const homeMeetTimeMs = liveActivityTarget?.meetAt ? Date.parse(liveActivityTarget.meetAt) : NaN;
  const liveActivityLifecycle = React.createElement(LiveActivityRuntime, {
    onAvailabilityChange: state => setLiveActivityAvailability({ scope: liveActivityScope, state }),
    active: navigationStoppedLocally ? false : !preferencesReady ? undefined : !liveActivityAllowed ? false
      : (effectiveNavigationActive || meetCountdownActive) ? true
      : navigationSessionState.loading || navigationSessionState.error || loading || groupStateError ? undefined : false,
    allArrived: d6Enabled && preferencesReady && liveActivityAllowed && !navigationStoppedLocally && homeAllArrived,
    state: {
    phase: meetCountdownActive ? 'meetCountdown' : undefined,
    meetTimeMs: Number.isFinite(homeMeetTimeMs) ? homeMeetTimeMs : null,
    dayColorHex: liveActivityTarget ? homeColor(liveActivityTarget.day) : undefined,
    selfFace: { emoji: homeSelf.emoji, colorHex: homeSelf.color, arrived: localNavigationArrived },
    memberColors: liveActivityMembers.map(member => displayMemberAvatar(member.avatar, member.userId, member.avatarColor).color ?? ''),
    groupName: membership?.group.name ?? '',
    destinationId: liveActivityTarget?.id,
    personalArrived: localNavigationArrived,
    personalArrivalAtMs,
    personalArrivalSequence,
    personalArrivalCorrectionAtMs,
    navigationSessionId: meetCountdownActive ? undefined : (currentArrivalNavigationSessionId ?? undefined),
    status: meetCountdownActive ? 'meet_countdown' : navigationSessionState.session ? 'active' : undefined,
    gatheringTitle: liveActivityTarget?.title ?? membership?.group.name,
    distanceMeters: progressSurfaces.liveActivityPayload.distanceMeters ?? undefined,
    sampledAtMs: progressSurfaces.liveActivityPayload.etaSampledAtMs ?? undefined,
    etaTargetAtMs: progressSurfaces.liveActivityPayload.etaTargetAtMs ?? undefined,
    etaSeconds: progressSurfaces.liveActivityPayload.etaSeconds ?? undefined,
    gatheringCoordinates: liveActivityTarget?.coordinates,
    progress: progressSurfaces.liveActivityPayload.progress ?? undefined,
    gatheredCount: d6Enabled && navTarget ? homeArrived : liveGathered,
    memberCount: liveActivityMembers.length,
    accentHex: accent,
    travelMode,
    memberEmojis: liveActivityMembers.map(member => displayMemberAvatar(member.avatar, member.userId, member.avatarColor).emoji),
    memberArrived: d6Enabled
      ? liveActivityMembers.map(member => activeDestinationArrivals.some(arrival => arrival.destinationId === navTarget?.id && arrival.userId === member.userId))
      : liveMemberArrived,
    destinationEmoji: liveActivityTarget?.emoji ?? undefined,
    language,
  },
    session: groupId && liveActivityTarget && (d6Enabled || liveActivityBaselineM != null) ? {
    groupId,
    navigationSessionId: meetCountdownActive ? undefined : (currentArrivalNavigationSessionId ?? undefined),
    destinationId: liveActivityTarget.id,
    initialDistanceM: meetCountdownActive ? 0 : (liveActivityBaselineM == null ? 0 : Math.max(1, liveActivityBaselineM)),
    travelMode,
  } : undefined,
    liveActivitiesEnabled: liveActivityAllowed,
  });

  const locateMe = useCallback(() => {
    void runUiAction(
      'map.locate_me',
      async (token) => {
        lightTap();
        const go = (coords: NonNullable<typeof deviceCoords>) => {
          // Settings toggle: flat top-down vs 30° oblique (Apple-Maps-style).
          if (obliqueLocate) mapRef.current?.focusOblique(coords);
          else mapRef.current?.centerOn(coords);
        };
        // Instant feedback from last known fix — don't wait on GPS / network.
        if (deviceCoords) go(deviceCoords);
        const fresh = await refreshDeviceLocation().catch(() => null);
        if (!token.isCurrent()) return;
        if (fresh) go(fresh);
        else if (!deviceCoords) return;
        void refresh();
      },
      { screen: 'Map' },
    );
  }, [refresh, refreshDeviceLocation, deviceCoords, obliqueLocate]);

  const [refreshingLocations, setRefreshingLocations] = useState(false);
  const [refreshCooldownUntil, setRefreshCooldownUntil] = useState(0);

  useMountEffect(() => {
    const remove = notifications.addForegroundListener((data) => {
      if (data.category !== 'location_refresh') return;
      // The server ledger is the source of truth. Recover all pending groups
      // with one foreground GPS fix, then ACK each exact requested_at version.
      void recoverPendingLocationRefreshes();
    });
    return remove;
  });

  const permissionRecoveryLifecycle = (
    <MapPermissionRecoveryResource
      appState={appState}
      backgroundPermissionDeniedRef={backgroundPermissionDeniedRef}
      showLocationPermissionAlert={showLocationPermissionAlert}
      t={t}
      groupId={groupId}
    />
  );

  const refreshAllLocations = useCallback(async () => {
    if (!groupId || refreshingLocations) return;
    setRefreshingLocations(true);
    try {
      const result = await refreshTeamLocations({
        exchange: isDemoGroup(groupId) ? undefined : async options => {
          const result = await syncGroup({ groupId, refresh: options });
          return { pulled: await applyRecoverySnapshot(result.recovery), request: result.refreshRequest,
            acknowledgedIds: result.acknowledgedIds };
        },
        pull: () => refresh('poll_manual_refresh'),
        uploadSelf: () => refreshDeviceLocation({ requireUpload: true }),
        requestPeers: () => requestGroupLocationRefresh(groupId),
        getAcknowledgedRecipientIds: requestedAt => getGroupLocationRefreshAcknowledgements(groupId, requestedAt),
        getMembers: () => membersRef.current,
        serverTimeOffsetMs,
        cooling: refreshCooldownUntil > Date.now() || isDemoGroup(groupId),
      });
      if (result.cooldownUntil != null) setRefreshCooldownUntil(result.cooldownUntil);
    } finally {
      setRefreshingLocations(false);
    }
  }, [groupId, refreshingLocations, refresh, applyRecoverySnapshot, refreshDeviceLocation, refreshCooldownUntil, serverTimeOffsetMs]);

  const fitAllMembers = useCallback(() => {
    void runUiAction(
      'map.fit_all_members',
      () => {
        lightTap();
        mapRef.current?.fitToMembers();
      },
      { screen: 'Map' },
    );
  }, []);

  const biasCenter = deviceCoords ?? selectedDestination?.coordinates;
  const biasRegion = useMemo<MapRegion | undefined>(() => {
    return biasCenter ? {
        latitude: biasCenter.latitude,
        longitude: biasCenter.longitude,
        latitudeDelta: 0.08,
        longitudeDelta: 0.08,
      } : undefined;
  }, [biasCenter?.latitude, biasCenter?.longitude]);

  const closeSearch = useCallback(() => {
    setSearchVisible(false);
  }, []);

  const openCoordinateDestination = useCallback(() => {
    closeSearch();
    if (canEditItinerary && shouldBlockNewDestination({
      isPro,
      openCount: countOpenDestinations(allScopedDestinations),
      extraCredits: extraPointCredits,
    })) {
      openPaywall('paywall.triggerDestinations');
      return;
    }
    setCoordSheetInitial(deviceCoords ?? undefined);
    setCoordSheetVisible(true);
  }, [closeSearch, canEditItinerary, isPro, allScopedDestinations, extraPointCredits, openPaywall, deviceCoords]);

  // Followers submit durable, actionable requests instead of plain-text commands.
  const notifyLeaderPlace = useCallback(
    async (
      items: GatherPointRequestItem[],
      source: 'search' | 'kml' | 'longpress',
      scopeId: string | undefined = myScopeId,
    ): Promise<boolean> => {
      if (!groupId) return false;
      const label = items.length === 1
        ? items[0].title
        : t('map.placesCount', { count: items.length });
      const result = await runUiAction(
        'map.destination_suggest',
        async (token) => {
          try {
            const requestId = await submitGatherPointRequest(groupId, scopeId, items);
            if (!token.isCurrent()) return false;
            logEvent('destination_suggest', { source, label });
            const queued = (await getCoreOperationOutbox().listByGroup(groupId)).find(op =>
              op.operationType === 'submit_gather_point_request' && op.entityId === requestId);
            if (d6Enabled) return true;
            if (queued && queued.status !== 'acked') {
              showAppNotice({ id: `suggestion-saved:${requestId}`, title: t('gatherRequest.savedTitle'), message: t('coreData.requestSaved') });
            } else {
              Alert.alert(t('gatherRequest.sentTitle'), t('gatherRequest.sentBody'));
            }
            return true;
          } catch (e) {
            logError('destination_suggest_failed', e, { source });
            if (token.isCurrent()) {
              showOperationFailure(t('map.setFailedTitle'), getOperationErrorMessage(e));
            }
            throw e;
          }
        },
        {
          screen: 'Map',
          suppressBanner: true,
          onError: (kind) => {
            if (kind === 'timeout') {
              showOperationFailure(t('map.setFailedTitle'), t('interaction.timeout'));
            }
          },
        },
      );
      return result === true;
    },
    [groupId, myScopeId, t, d6Enabled],
  );

  const tripDayForAdd = useCallback(
    () =>
      resolveAddDay(
        routeDepartureDate,
        routeTripDays,
      ),
    [
      routeDepartureDate,
      routeTripDays,
      group?.departureDate,
      group?.tripDays,
    ],
  );

  const handleSearchPick = useCallback(
    async (place: PlaceResult) => {
      if (!canEditItinerary) {
        await notifyLeaderPlace([{
          title: place.name,
          address: place.address,
          coordinates: place.coordinates,
          day: null,
        }], 'search');
        return;
      }
      pendingPlaceSourceRef.current = 'search';
      setPendingPlace(place);
      setPendingPlaceTitle(place.name);
      // Search-pick camera: neighborhood zoom (must not regress with long-press fix).
      cameraOnSearchPick(mapRef.current, place.coordinates, obliqueLocate);
    },
    [canEditItinerary, notifyLeaderPlace, tripDayForAdd, obliqueLocate],
  );

  const handlePickDestination = useCallback(async (place: PlaceResult, placement?: 'firstStop'): Promise<boolean> => {
    if (!groupId) return false;
    const addDay = placement ? tripDayForAdd() : null;
    const placeSource = pendingPlaceSourceRef.current ?? 'search';
    if (!canEditItinerary) {
      return notifyLeaderPlace([{
        title: place.name,
        address: place.address,
        coordinates: place.coordinates,
        day: addDay,
      }], 'search');
    }
    {
      const openCount = countOpenDestinations(allScopedDestinations);
      if (shouldBlockNewDestination({
        isPro,
        openCount,
        extraCredits: extraPointCredits,
      })) {
        openPaywall('paywall.triggerDestinations');
        return false;
      }
    }
    const result = await runUiAction(
      'map.destination_add',
      async (token) => {
        try {
          await addDestination(
            groupId,
            {
              title: place.name,
              address: place.address,
              coordinates: place.coordinates,
              day: addDay,
              providerPlaceId: place.providerPlaceId,
              ...(placement ? { placement } : {}),
            },
            myScopeId,
          );
          if (!token.isCurrent()) return false;
          logEvent('destination_add', { source: placeSource, day: addDay });
          // Long-press success: fit self + dest (or single-point fallback).
          // Search success: keep neighborhood center on the new pin (no regression).
          if (placeSource === 'longpress') {
            cameraAfterSuccessfulAdd(
              mapRef.current,
              place.coordinates,
              deviceCoords ?? null,
              obliqueLocate,
            );
          } else {
            if (obliqueLocate) {
              mapRef.current?.focusOblique(place.coordinates, {
                zoom: PLACE_ZOOM,
                altitude: PLACE_ALTITUDE,
              });
            } else {
              mapRef.current?.centerOn(place.coordinates, {
                zoom: PLACE_ZOOM,
                altitude: PLACE_ALTITUDE,
              });
            }
          }
          // addDestination resolves only after durable local persistence. A
          // disconnected refresh must not leave Add enabled for a second insert.
          void refresh().catch(() => undefined);
          return true;
        } catch (e) {
          logError('destination_add_failed', e, { source: placeSource });
          if (token.isCurrent()) {
            showOperationFailure(t('map.setFailedTitle'), getOperationErrorMessage(e));
          }
          throw e;
        }
      },
      {
        screen: 'Map',
        suppressBanner: true,
        onError: (kind) => {
          if (kind === 'timeout') {
            showOperationFailure(t('map.setFailedTitle'), t('interaction.timeout'));
          }
        },
      },
    );
    return result === true;
  }, [
    groupId,
    canEditItinerary,
    notifyLeaderPlace,
    isPro,
    destinations.length,
    obliqueLocate,
    allScopedDestinations,
    extraPointCredits,
    myScopeId,
    refresh,
    openPaywall,
    t,
    tripDayForAdd,
    deviceCoords,
  ]);

  const handleKmlImport = useCallback(async (items: KmlPlacemark[], onProgress: (done: number) => void) => {
    if (!groupId) return;
    const addDay = null;
    const importScopeId = kmlScopeId;
    const canEditImportScope = importScopeId ? isMySubgroupLeader : isLeader;
    // BUG-15: non-editors notify captain with place names instead of writing itinerary.
    if (!canEditImportScope) {
      await notifyLeaderPlace(items.map((item) => ({
        title: item.name,
        coordinates: { latitude: item.latitude, longitude: item.longitude },
        day: addDay,
      })), 'kml', importScopeId);
      onProgress(items.length);
      return;
    }
    // Validate full batch before any DB I/O; single atomic mutation (#152).
    const normalized = normalizeImportBatch(items);
    onProgress(0);
    try {
      await addDestinationsBatch(groupId, normalized, {
        day: addDay,
        subgroupId: importScopeId,
      });
      onProgress(normalized.length);
    } catch (e) {
      if (e instanceof KmlImportError) throw e;
      throw new KmlImportError('persistence', 'persistence', e instanceof Error ? e.message : String(e));
    }
    logEvent('kml_import', { count: normalized.length, day: addDay });
    // Clear any open route draft and pull the committed scope so the current
    // sheet and the next open both render the same server projection.
    await syncFromDatabase();
    await refreshKmlQuota();
    if (d6Enabled) kmlAfterDismiss.current = 'itinerary';
  }, [
    groupId,
    canEditItinerary,
    notifyLeaderPlace,
    myScopeId,
    kmlScopeId,
    isMySubgroupLeader,
    isLeader,
    syncFromDatabase,
    refreshKmlQuota,
    tripDayForAdd,
    d6Enabled,
  ]);

  const handleLongPressCoordinate = useCallback(
    (coordinates: { latitude: number; longitude: number }) => {
      mediumTap();
      // Same confirm card for leaders and members: editable name, then Add.
      // Members only notify the leader when they tap Add (handlePickDestination).
      // One neighborhood zoom (same scale as search pick) so the pin is confirmable.
      placedFraming.current = { coordinates, band: addVisibleBand.current };
      cameraOnLongPress(mapRef.current, coordinates, obliqueLocate, addVisibleBand.current);
      const defaultName = t('map.droppedPin');
      const place: PlaceResult = {
        id: `drop-${coordinates.latitude.toFixed(5)}-${coordinates.longitude.toFixed(5)}-${Date.now()}`,
        name: defaultName,
        coordinates,
      };
      pendingPlaceSourceRef.current = 'longpress';
      setPendingPlace(place);
      setPendingPlaceTitle(defaultName);
    },
    [t, obliqueLocate],
  );

  const handleCoordinateDestination = useCallback(
    async (input: CoordinateDestinationInput) => {
      if (!groupId) return;
      const addDay = null;
      if (!canEditItinerary) {
        const ok = await notifyLeaderPlace([{
          title: input.title,
          coordinates: input.coordinates,
          day: addDay,
        }], 'search');
        // Keep coordinate sheet open on failure so the user can retry.
        if (!ok) throw new Error(t('map.setFailedMsg'));
        return;
      }
      {
        const openCount = countOpenDestinations(allScopedDestinations);
        if (shouldBlockNewDestination({
          isPro,
          openCount,
          extraCredits: extraPointCredits,
        })) {
          const message = t('operationError.quota');
          Alert.alert(t('map.setFailedTitle'), message);
          throw new Error(message);
        }
      }
      const result = await runUiAction(
        'map.destination_add_coords',
        async (token) => {
          try {
            await addDestination(
              groupId,
              {
                title: input.title,
                coordinates: input.coordinates,
                day: addDay,
              },
              myScopeId,
            );
            if (!token.isCurrent()) return false;
            logEvent('destination_add', { source: 'coordinates', day: addDay });
            if (obliqueLocate) {
              mapRef.current?.focusOblique(input.coordinates, {
                zoom: PLACE_ZOOM,
                altitude: PLACE_ALTITUDE,
              });
            } else {
              mapRef.current?.centerOn(input.coordinates, {
                zoom: PLACE_ZOOM,
                altitude: PLACE_ALTITUDE,
              });
            }
            void refresh().catch(() => undefined);
            return true;
          } catch (e) {
            logError('destination_add_failed', e, { source: 'coordinates' });
            if (token.isCurrent()) {
              showOperationFailure(t('map.setFailedTitle'), getOperationErrorMessage(e));
            }
            throw e;
          }
        },
        {
          screen: 'Map',
          suppressBanner: true,
          onError: (kind) => {
            if (kind === 'timeout') {
              showOperationFailure(t('map.setFailedTitle'), t('interaction.timeout'));
            }
          },
        },
      );
      // Only close CoordinateDestinationSheet when the task returns true.
      if (result !== true) {
        throw new Error(t('map.setFailedMsg'));
      }
    },
    [
      groupId,
      canEditItinerary,
      notifyLeaderPlace,
      isPro,
      allScopedDestinations,
      extraPointCredits,
      obliqueLocate,
      myScopeId,
      refresh,
      t,
    ],
  );

  const handleGatherPointRequest = useCallback(async (requestId: string, approve: boolean) => {
    if (resolvingGatherRequestId) return;
    setResolvingGatherRequestId(requestId);
    const removedSnapshot = gatherPointRequests.find((row) => row.id === requestId);
    setGatherPointRequests((prev) => prev.filter((row) => row.id !== requestId));
    try {
      await resolveGatherPointRequestResilient(requestId, approve, {
        groupId: groupId ?? undefined,
      });
      logEvent('gather_request_resolve', { approve, requestId });
      // Refresh is best-effort: approval already committed if we got here.
      try {
        await Promise.all([loadGatheringWorkflow(), refresh()]);
      } catch (refreshError) {
        logError('gather_request_refresh_failed', refreshError, { requestId, approve });
      }
    } catch (error) {
      logError('gather_request_resolve_failed', error, { requestId, approve });
      if (removedSnapshot) {
        setGatherPointRequests(prev => prev.some(row => row.id === requestId) ? prev : [...prev, removedSnapshot]);
      }
      void loadGatheringWorkflow().catch(() => undefined);
      Alert.alert(
        t('map.setFailedTitle'),
        getOperationErrorMessage(error),
      );
    } finally {
      setResolvingGatherRequestId(null);
    }
  }, [
    gatherPointRequests,
    groupId,
    loadGatheringWorkflow,
    refresh,
    resolvingGatherRequestId,
    setGatherPointRequests,
    t,
  ]);

  const handleMemberInboxRequest = useCallback(async (
    entry: Extract<MemberInboxEntry, { kind: 'start' | 'destination' }>, approve: boolean,
  ) => {
    if (resolvingGatherRequestId) return;
    if (entry.kind === 'destination') {
      await handleGatherPointRequest(entry.request.id, approve);
      return;
    }
    setResolvingGatherRequestId(entry.request.id);
    try {
      await resolveGatheringStart(entry.request.id, approve);
      removeStartRequest(entry.request.id);
      if (approve) void refresh().catch(error => logError('start_request_refresh_failed', error));
    } catch (error) {
      logError('start_request_resolve_failed', error, { requestId: entry.request.id });
      showOperationFailure(t('map.setFailedTitle'), getOperationErrorMessage(error));
    } finally {
      setResolvingGatherRequestId(null);
    }
  }, [handleGatherPointRequest, refresh, removeStartRequest, resolvingGatherRequestId, t]);

  const { promptCompleteAfterArrival, runCompleteGatheringStop } = useGatheringCompletion({
    onStopCompleted: promptAfterStopCompleted,
    groupId,
    user,
    canEditItinerary,
    pendingLeaderTargetId,
    resolveCurrentNavigationSessionId,
    arrivalContext,
    mapMountedRef,
    arrivalContextRef,
    allScopedDestinations,
    completingDestIdsRef,
    sessionEligibleMembers,
    activeDestinationArrivals,
    refreshLocalSnapshot,
    t,
    routeDraft,
    prevVisibleDestOrderRef,
    startArrivalCardExit,
    stopRemovedDestination,
    navigationSessionState,
    refresh,
    loadGatheringWorkflow,
    loadHistory,
    members,
  });

  // Shared arrive feedback: center check animation (1.6s) + haptic.
  // Complete-stop is scheduled only when opts.promptComplete is true — callers
  // must wait for the arrival write to succeed before setting that flag.
  // Leader skips the plain 「已抵達」Alert.
  afterPersonalArrivalRef.current = (destination, opts) => {
    const alreadyShown = arrivalFeedbackShownRef.current === destination.id;
    if (!alreadyShown) {
      arrivalFeedbackShownRef.current = destination.id;
      setArrivalCelebrateDestId(destination.id);
      if (d6Enabled) playHomeCelebration();
      alertBuzz();
      // Tracked so startArrivalCardExit can cancel this before the 3.2s hold.
      armCelebrateClearTimer(
        celebrateClearTimersRef.current,
        destination.id,
        PERSONAL_ARRIVAL_CELEBRATE_MS,
        () => {
          setArrivalCelebrateDestId((cur) => (cur === destination.id ? null : cur));
        },
      );
    }
    const COMPLETE_PROMPT_DELAY_MS = 1_600 + 1_000;
    const feedbackContext = arrivalContext;
    if (!d6Enabled && opts?.promptComplete) {
      // includeSelf only on this post-write path (arrival RPC already succeeded).
      armCelebrateClearTimer(celebrateClearTimersRef.current, `completion:${destination.id}`,
        alreadyShown ? 0 : COMPLETE_PROMPT_DELAY_MS, () => {
          if (mapMountedRef.current && arrivalContextRef.current === feedbackContext) {
            promptCompleteAfterArrival(destination, { includeSelf: true });
          }
        });
      return;
    }

    // The immediate check/haptic confirms the durable local arrival. The
    // committed event owns the shared app notice; an additional Alert here
    // would overlap that same arrival's Realtime/push presentation.
  };

  const requestLeaderStart = useCallback((destination: Destination) => {
    if (!groupId || requestingStartDestId) return;
    setRequestingStartDestId(destination.id);
    void requestGatheringStart(groupId, destination.id)
      .then(() => {
        if (d6Enabled) {
          setHomeAsked(destination.id);
          return;
        }
        Alert.alert(
          t('gathering.requestStartSentTitle'),
          t('gathering.requestStartSentBody'),
        );
      })
      .catch(() => {
        showOperationFailure(t('map.setFailedTitle'), t('command.sendFailed'));
      })
      .finally(() => setRequestingStartDestId(null));
  }, [groupId, requestingStartDestId, t, d6Enabled, showOperationFailure]);

  const handleArrival = useCallback((destination: Destination, targetUserId: string, arrived: boolean) => {
    // Correction is intentionally narrower than the active-session self
    // arrival path: only the main-team leader may correct a completed main
    // stop, and correction carries a null arrivedAt (it is not an invented
    // personal arrival timestamp).
    const isCompletedMainHistory = isLeader && destination.subgroupId == null && destination.closedAt != null;
    const isActiveSelfUndo = !arrived
      && targetUserId === user?.id
      && journeyActive
      && navTarget?.id === destination.id;
    if (!isCompletedMainHistory && !isActiveSelfUndo) return;
    const memberName = members.find((m) => m.userId === targetUserId)?.name;
    confirmAction({
      title: t(arrived ? 'arrival.markTitle' : 'arrival.undoTitle'),
      message: memberName ? `${memberName} · ${destination.title}` : destination.title,
      confirmLabel: t('common.confirm'),
      cancelLabel: t('common.cancel'),
      destructive: !arrived,
    }, () => {
      void (async () => {
        try {
          const sessionId = isCompletedMainHistory
            ? destination.closedBySessionId
              ?? destinationArrivals.find((row) =>
                row.destinationId === destination.id && row.userId === targetUserId
                  && typeof row.navigationSessionId === 'string')?.navigationSessionId
              ?? resolveCurrentNavigationSessionId(destination)
            : resolveCurrentNavigationSessionId(destination);
          if (!sessionId) throw new Error('arrival_correction_session_missing');
          const undoOccurredAt = new Date().toISOString();
          let operation: CoreOperation | void;
          if (isCompletedMainHistory) {
            operation = await correctDestinationArrival({
              destinationId: destination.id,
              targetUserId,
              arrived,
              sessionId,
            });
          } else {
            operation = await setDestinationArrivalAt(destination.id, targetUserId, false, null, sessionId);
          }
          // The correction is another ordered durable intent. Deleting earlier
          // receipts here could remove prerequisites while they are in flight.
          patchLocalArrival(destination.id, targetUserId, arrived, null, sessionId);
          if (isActiveSelfUndo && !arrived && targetUserId === user?.id) {
            const marker: BackgroundManualUndoMarker = {
              actorId: user.id,
              groupId: groupId ?? '',
              destinationId: destination.id,
              navigationSessionId: sessionId,
              operationId: operation?.id ?? null,
              occurredAt: typeof operation?.payload.occurredAt === 'string'
                ? operation.payload.occurredAt
                : undoOccurredAt,
              suppressed: true,
            };
            foregroundUndoMutationSequenceRef.current += 1;
            manualUndoSuppressedRef.current.set(`${arrivalSessionKey}:${destination.id}:${targetUserId}`, marker);
            // The ordered outbox undo is the durable authority if marker storage fails.
            await rememberBackgroundManualUndo(marker).catch(() => undefined);
            if (autoArrivalMarkedRef.current === destination.id) {
              autoArrivalMarkedRef.current = null;
            }
            if (arrivalFeedbackShownRef.current === destination.id) {
              arrivalFeedbackShownRef.current = null;
            }
          }
          await loadGatheringWorkflow().catch(() => undefined);
        } catch (error) {
          setLocalActionError({ title: t('arrival.failedTitle'), message: arrivalErrorMessage(error, t), destinationId: destination.id });
        }
      })();
    });
  }, [arrivalSessionKey, correctDestinationArrival, destinationArrivals, groupId, isLeader, journeyActive, loadGatheringWorkflow, members, navTarget?.id, patchLocalArrival, resolveCurrentNavigationSessionId, setDestinationArrivalAt, t, user?.id]);

  const submitArrivalWithTimestamp = useCallback((destination: Destination, targetUserId: string, arrivedAt: string | null) => {
    void commitPersonalArrival(destination, targetUserId, arrivedAt ?? new Date().toISOString());
  }, [commitPersonalArrival]);

  const handleDeleteHistory = useCallback((item: VisitedWaypoint) => {
    confirmAction({
      title: t('history.deleteTitle'),
      message: item.name,
      confirmLabel: t('common.delete'),
      destructive: true,
    }, () => {
      void deleteVisitedWaypoint(item.id)
        .then(loadHistory)
        .catch((error) => Alert.alert(
          t('map.setFailedTitle'),
          getOperationErrorMessage(error),
        ));
    });
  }, [loadHistory, t]);
  const {
    codeCopied,
    copyCode,
    goHomeCreateOrJoin,
    inviteBlockedForAnonymousLeader,
    openProfile,
    promptAnonymousLeaderRegistration,
    shareCode,
  } = useGroupActions({
    group,
    isAnonymous,
    members,
    navigation,
    role,
    setOverlay,
    t,
  });

  const setRouteDraftDestinations = routeDraft.setDestinations;
  const handleMergedBack = useCallback(() => {
    // Leave wipes subgroup-scoped UI: itinerary draft list, team pill scope.
    setRouteDraftDestinations(null);
    setViewingScope('main');
  }, [setRouteDraftDestinations, setViewingScope]);
  const { lifecycle: subgroupActionsLifecycle,
    subgroups,
    pendingInvites,
    sentInvites,
    handleAcceptInvite,
    handleDeclineInvite,
    handleInvite,
    doSelfSplit,
    doSelfMerge,
    createSubgroup,
  } = useSubgroupActions({
    groupId,
    userName: user?.name,
    members,
    allSubgroups: state?.subgroups,
    mySubgroupId: myScopeId,
    refresh,
    t,
    onMergedBack: handleMergedBack,
  });

  // ponytail: TEMPORARY test helper — archives every current gathering point to
  // 歷史行程 (record + delete, like a real arrival) and ends navigation, so the
  // history screen can be exercised without physically walking to each stop.
  // Remove once history testing is done.
  const archiveAllForTest = useCallback(async () => {
    if (!groupId) return;
    mediumTap();
    try {
      for (const dest of destinations) {
        // Best-effort archive (mirrors the real arrival flow) — if the
        // visited_waypoints table isn't migrated yet, still drop the stop so
        // the itinerary clears; history just won't populate until it exists.
        try {
          await recordVisitedWaypoint(groupId, dest.title, dest.coordinates);
        } catch (recordErr) {
          logError('history_record_failed', recordErr, { groupId, dest: dest.id });
        }
        await deleteDestination(groupId, dest.id, resolveCurrentNavigationSessionId(dest));
      }
      await stopNavigation();
      refresh();
    } catch (e) {
      Alert.alert(t('subgroup.failed'), e instanceof Error ? e.message : undefined);
    }
  }, [groupId, destinations, stopNavigation, refresh, t, resolveCurrentNavigationSessionId]);

  const openFeedback = useCallback(() => {
    void runUiAction(
      'map.open_feedback',
      async (token) => {
        if (!token.isCurrent()) return;
        setOverlay('feedback');
      },
      { screen: 'Map' },
    );
  }, []);
  const {
    assignD6Accommodation,
    deleteD6Destinations,
    mutateD6Accommodation,
    unsetD6Accommodation,
    updateD6TripDetails,
    flushRouteDraft,
    handleDelete,
    handleDeleteMany,
    handleReorder,
    handleUpdateEmojiColor,
    handleUpdateTripDetails,
    openKmlImportForScope,
  } = useItineraryMutations({
    canEditD6Trip: canEditHomeTrip,
    allTripDestinations: state?.destinations,
    allScopedDestinations,
    canEditItinerary,
    destinations,
    group,
    groupId,
    isWorkflowContextCurrent,
    markLeaderRevoked,
    navTargetId,
    rawDestinations,
    refresh,
    refreshKmlQuota,
    refreshLocalSnapshot,
    resolveCurrentNavigationSessionId,
    routeDepartureDate,
    routeDraft,
    routeEditorServerDestinations,
    routeTripDays,
    serverDailyAccommodations,
    setKmlScopeId,
    setKmlVisible,
    setRouteSelectedIds,
    showOperationFailure,
    stopRemovedDestination,
    t,
    workflowContext,
  });
  const {
    confirmLeave,
    confirmResetPrefs,
    confirmSignOut,
  } = useAccountActions({
    groupId,
    isLeader,
    leaveGroup,
    navigation,
    reevaluateRouteTour,
    setAddPlaceTourLocalDone,
    signOut,
    t,
    updateProfile,
    user,
    voluntaryLeaveRef,
  });

  const { lifecycle: memberPresenceLifecycle, flock, mySoloActive, myStatusKind, statusMenuItems, applyPresenceMacroKind, openAndroidStatusSheet, mySubgroupId } = useMemberPresence({
    groupId,
    t,
    uiVisible,
    members,
    user,
    activePoint,
    memberRoutes,
    travelMode,
    navTarget,
    activeDestinationArrivals,
    myScopeId,
    sharingEnabled,
    handleSharingEnabledChange,
  });

  // ⋯ next to avatar: open Settings directly (home / leave live in Settings personal).
  const openSettingsFromSheet = useCallback(() => {
    void runUiAction(
      'map.open_settings',
      () => {
        setSettingsOpen(true);
      },
      { screen: 'Map' },
    );
  }, []);

  // Co-members I could still pull into my team — anyone not me and not already
  // in my subgroup.
  const invitable = useMemo(
    () => flock.filter((f) => f.userId !== user?.id && f.subgroupId !== mySubgroupId),
    [flock, user?.id, mySubgroupId],
  );

  const topFlockMemo = useMemo(
    () => flock.filter((f) => !f.subgroupId),
    [flock],
  );

  const confirmKickMember = useCallback(
    (target: { userId: string; name: string }) => {
      if (!groupId || !isLeader || target.userId === user?.id) return;
      confirmAction(
        {
          title: t('group.kickTitle'),
          message: t('group.kickMsg', { name: target.name }),
          confirmLabel: t('group.kickConfirm'),
          cancelLabel: t('common.cancel'),
          destructive: true,
        },
        () => {
          void runUiAction(
            'map.kick_member',
            async (token) => {
              try {
                await kickGroupMember(groupId, target.userId);
                if (!token.isCurrent()) return;
                await refresh();
              } catch (e) {
                logError('kick_member_failed', e, { groupId, userId: target.userId });
                if (!token.isCurrent()) return;
                Alert.alert(t('group.kickFailed'));
              }
            },
            { screen: 'Map' },
          );
        },
      );
    },
    [groupId, isLeader, user?.id, t, refresh],
  );

  // One flock row, shared by the main list and the subgroup cards.
  // Display: name + "角色 · 距離/狀態 · 最後更新". Solo is NOT on the card.
  const renderFlockRow = useCallback((f: (typeof flock)[number], last: boolean) => {
    const isMe = f.userId === user?.id;
    return (
      <FlockRow
        key={f.userId}
        userId={f.userId}
        name={f.name}
        avatar={f.avatar}
        color={f.color}
        isLeader={f.isLeader}
        solo={f.solo}
        subgroupId={f.subgroupId}
        dist={f.dist}
        arrived={f.arrived}
        lastUpdated={f.lastUpdated ?? undefined}
        sharingEnabled={f.sharingEnabled}
        locationTrackingMode={f.locationTrackingMode}
        locationSource={f.locationSource}
        locationNavigationSessionId={f.locationNavigationSessionId}
        serverTimeOffsetMs={serverTimeOffsetMs}
        syncFailed={Boolean(groupStateError)}
        isMe={isMe}
        canKick={isLeader && !isMe && !f.isLeader}
        last={last}
        styles={styles}
        t={t}
        accent={accent}
        onSelfMerge={doSelfMerge}
        onSelfSplit={doSelfSplit}
        inboxCount={memberInbox.byMember.get(f.userId)?.count ?? 0}
        onOpenInbox={() => openMemberInbox(f.userId)}
        onKick={() => confirmKickMember({ userId: f.userId, name: f.name })}
      />
    );
  }, [user?.id, t, doSelfMerge, doSelfSplit, styles, accent, isLeader, confirmKickMember, serverTimeOffsetMs, groupStateError, memberInbox, openMemberInbox]);

  // Floating chrome rides just above the sheet's live top edge; its baseline
  // follows the sheet's animated gap to the screen bottom. At full the map
  // chrome is omitted so no Liquid Glass surface sits in an animated opacity
  // ancestor; leaving full mounts it again.
  const recenterStyle = useAnimatedStyle(() => ({
    bottom: heightSV.value + sheetBottomOffset(heightSV.value, detents, insets.bottom) + 12,
  }));
  const atFull = detent === detents.length - 1;
  // Camera insets stay peek-only. Live detent must not move the map.
  const peekSheetH = detents[0];
  const bottomPad = peekSheetH + sheetBottomOffset(peekSheetH, detents, insets.bottom);
  const chromeStage = atFull ? 'full' : detent === 0 ? 'peek' : 'stage1';
  const chromeBottomOffset = atFull
    ? 0
      : (detent === 0
        ? bottomPad
        : detents[1] + sheetBottomOffset(detents[1], detents, insets.bottom)) + 12;
  const carouselFallback = fontLayout.s(160, 140);
  const topPad =
    destinations.length > 0
      ? insets.top + 8 + (carouselHeight > 0 ? carouselHeight : carouselFallback)
      : insets.top + 8;
  const { recenterVisible } = mapKitChromeLayout({
    safeArea: insets,
    topChrome: topPad,
    horizontalInset: gatherCardHorizontalInset(windowWidth),
    windowHeight,
    bottomChrome: chromeBottomOffset,
    stage: chromeStage,
  });

  // Sheet "下一站" is the first ordered active stop — not the carousel card
  // or current navigation target the user may be viewing.
  const nextStop = useMemo(
    () => nextOrderedDestination(destinations),
    [destinations],
  );
  const nextStopTitle = nextStop?.title;
  const nextStopDistLabel = useMemo(() => {
    if (!uiVisible || !nextStop || !fromCoords) return null;
    return formatDistance(distanceMeters(fromCoords, nextStop.coordinates));
  }, [uiVisible, nextStop, fromCoords]);

  const sheetHeader = useMemo(() => {
    /* Fixed button roles (never swap meanings across screens):
       - Group name → switch group
       - ⋯ → open Settings directly
       - Avatar → personal account only
       - Search → place search only
    */
    const actions = (
      <>
        {!pendingPlace ? (
          <View
            ref={(n) => setTourTargetRef('search', n)}
            collapsable={false}
          >
          <NativeGlassButton
            systemImage="magnifyingglass"
            foregroundColor="#fff"
            size={46}
            style={styles.headerIconBtn}
            accessibilityLabel={t('map.searchA11y')}
            testID="map-search"
            onPress={() => setSearchVisible(true)}
          />
          </View>
        ) : (
          <View style={styles.headerIconSlot} />
        )}
        <View
          ref={(n) => setTourTargetRef('settings', n)}
          collapsable={false}
        >
        <NativeGlassButton
          systemImage="gearshape"
          foregroundColor="#fff"
          size={46}
          style={styles.headerIconBtn}
          accessibilityLabel={t('map.overlaySettings')}
          testID="map-settings"
          onPress={openSettingsFromSheet}
        />
        </View>
        <Pressable
          ref={(n) => setTourTargetRef('avatar', n)}
          collapsable={false}
          style={[styles.headerAvatar, {
            backgroundColor: user
              ? (displayMemberAvatar(user.avatar, user.id, user.avatarColor).color ?? accent)
              : accent,
          }]}
          onPress={openProfile}
          accessibilityRole="button"
          accessibilityLabel={t('profile.title')}
          testID="map-profile"
        >
          {user ? (
            <HitherText typeRole="emoji" style={styles.headerAvatarEmoji}>
              {displayMemberAvatar(user.avatar, user.id, user.avatarColor).emoji}
            </HitherText>
          ) : (
            <Text style={styles.headerAvatarText}>
              {'?'}
            </Text>
          )}
        </Pressable>
      </>
    );

    // Header is stable across detents (same tree / height) so peek↔mid spring
    // never remeasures detents mid-flight (avoids hitch + reverse settle).
    // Peek: others' avatars only. Solo: no「成員」label — spacer keeps actions right.
    const others = flock.filter((f) => f.userId !== user?.id);

    return (
      <View style={styles.sheetHeaderBlock}>
        <View style={styles.sheetTitleRow}>
          <View
            style={styles.peekAvatarStack}
            accessibilityLabel={others.length > 0 ? t('map.tabMembers') : undefined}
          >
            {others.slice(0, 6).map((f, i) => (
              <View
                key={`peek-av-${f.userId}`}
                style={[
                  styles.peekStackAv,
                  {
                    backgroundColor: f.color,
                    borderColor: 'rgba(255,255,255,0.9)',
                    marginLeft: i === 0 ? 0 : -14,
                    zIndex: 10 - i,
                  },
                ]}
              >
                <HitherText typeRole="emoji" style={styles.peekStackEmoji}>
                  {displayMemberAvatar(f.avatar, f.userId).emoji}
                </HitherText>
              </View>
            ))}
            {others.length > 6 ? (
              <View style={[styles.peekStackAv, styles.peekStackMore, { marginLeft: -14, zIndex: 0 }]}>
                <Text style={styles.peekStackInitial}>+{others.length - 6}</Text>
              </View>
            ) : null}
          </View>
          <View style={styles.peekActions}>{actions}</View>
        </View>
      </View>
    );
  }, [
    styles, t, pendingPlace, user, accent, openProfile, openSettingsFromSheet, flock,
  ]);

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
  }, []);
  const openHistoryOverlay = useCallback(() => setOverlay('history'), []);
  const openCustomQuickCommand = useCallback((slot = 0) => {
    setCustomSlot(typeof slot === 'number' ? slot : 0);
    setOverlay('custom');
  }, []);
  const destinationAfterSettings = useRef<'create' | 'join' | 'home' | 'paywall' | null>(null);
  const openAfterSettings = useCallback((destination: NonNullable<typeof destinationAfterSettings.current>) => {
    destinationAfterSettings.current = destination;
    setSettingsOpen(false);
  }, []);
  const openPaywallCb = useCallback(() => openAfterSettings('paywall'), [openAfterSettings]);
  const handleSettingsDismissComplete = useCallback(() => {
    setSettingsPresented(false);
    const destination = destinationAfterSettings.current;
    destinationAfterSettings.current = null;
    if (destination === 'create') navigation.push('Auth', { role: 'leader' });
    else if (destination === 'join') navigation.push('MyTeams');
    else if (destination === 'home') goHomeCreateOrJoin();
    else if (destination === 'paywall') openPaywall();
  }, [goHomeCreateOrJoin, navigation, openPaywall]);

  const selectSheetPane = useCallback((key: SheetPaneKey) => {
    if (key === selectedSection) return;
    setSelectedSection(key);
  }, [selectedSection]);

  // Reanimated sheet height never enters Yoga. measureInWindow on tab nodes
  // still reports peek layout (Y near the bottom). Snap Stage Two targets to
  // the live mid chrome so the hole sits on 成員/路線/工具/商店, not 精準定位.
  const measureSheetTourTarget = useCallback(
    async (id: TourTargetId) => {
      const rect = await measureTourTarget(id);
      if (!rect || !isSheetTourTarget(id)) return rect;
      const mid = detents.length > 1 ? detents[1] : detents[0];
      return snapTourRectY(
        rect,
        expectedSheetChromeTop({
          windowHeight,
          sheetHeight: mid,
          headerHeight: sheetHeaderH,
        }),
      );
    },
    [measureTourTarget, detents, windowHeight, sheetHeaderH],
  );

  const collapseActiveCardForExpandedSheet = useCallback(() => {
    const activeDestination = destinations[selectedIndex];
    if (activeDestination) collapseCard(activeDestination.id);
  }, [collapseCard, destinations, selectedIndex]);

  const setSheetMid = useCallback(() => {
    // Stage Two = mid detent (index 1 when available).
    const midIndex = detents.length > 1 ? 1 : 0;
    if (midIndex > 0) collapseActiveCardForExpandedSheet();
    setDetent(midIndex);
    heightSV.value = detents[midIndex] ?? detents[0];
  }, [collapseActiveCardForExpandedSheet, detents, heightSV]);

  // Expanded cards must never render underneath an expanded sheet. Collapse
  // to Peek and reveal the larger card in the same event.
  const toggleGatheringCard = useCallback((id: string) => {
    const expanded = isCardExpanded(id);
    if (expanded) {
      toggleCard(id);
      return;
    }
    if (detent === 0) {
      expandCard(id);
      return;
    }
    setDetent(0);
    expandCard(id);
    heightSV.value = withSpring(
      detents[0],
      { stiffness: 320, damping: 29, mass: 1 },
    );
  }, [detent, detents, expandCard, heightSV, isCardExpanded]);

  const handleSheetIndexChange = useCallback((nextIndex: number) => {
    if (nextIndex > 0) collapseActiveCardForExpandedSheet();
    setDetent(nextIndex);
  }, [collapseActiveCardForExpandedSheet]);

  // Single tour destination: plan, expand, availability, and measured refs must match.
  // Prefer shared navigation target when it is on the carousel; else selected card.
  const tourDestinationId = useMemo(() => {
    const ids = destinations.map((d) => d.id);
    return pickTourDestinationId({
      destinationIds: ids,
      selectedIndex,
      preferredId: sharedTargetId ?? null,
    });
  }, [destinations, selectedIndex, sharedTargetId]);

  const tourDestination = useMemo(
    () => destinations.find((d) => d.id === tourDestinationId) ?? destinations[0] ?? null,
    [destinations, tourDestinationId],
  );

  // Mirror the *tour* card's control visibility so steps never describe missing chrome.
  const tourControlAvailability = useMemo(() => {
    const dest = tourDestination;
    if (!dest) {
      return { navCommandVisible: false, personalArriveVisible: false };
    }
    const { flockNavigatingThis } = deriveCardNavFlags({
      destId: dest.id,
      isLeader,
      sharedTargetId,
      pendingLeaderTargetId,
      journeyBusy,
    });
    const navCmd = resolveNavCommand({
      isLeader,
      personallyArrived: myCompletedDestinationIds.has(dest.id),
      flockNavigatingThis,
    });
    return {
      navCommandVisible: navCmd.kind !== 'hidden',
      personalArriveVisible: false,
    };
  }, [
    tourDestination,
    navigationSessionState.session?.destinationId,
    destinations,
    isLeader,
    sharedTargetId,
    pendingLeaderTargetId,
    journeyBusy,
    myCompletedDestinationIds,
    user?.id,
  ]);

  const [tourReduceMotion, setTourReduceMotion] = useState(false);
  useMountEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled?.().then((enabled) => {
      if (mounted) setTourReduceMotion(Boolean(enabled));
    });
    const sub = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setTourReduceMotion,
    );
    return () => {
      mounted = false;
      // RN returns { remove } on modern; older returns remove function.
      if (sub && typeof (sub as { remove?: () => void }).remove === 'function') {
        (sub as { remove: () => void }).remove();
      }
    };
  });

  const onTourActiveChange = useCallback(
    (active: boolean, destinationId: string | null) => {
      if (!active || !destinationId) return;
      const ids = destinations.map((d) => d.id);
      const idx = tourDestinationIndex(ids, destinationId);
      if (idx !== selectedIndex) {
        setSelectedIndex(idx);
        // Snap carousel so measured refs attach to the same card as the plan.
        requestAnimationFrame(() => {
          carouselRef.current?.scrollTo?.({ x: idx * windowWidth, animated: false });
        });
      }
    },
    [destinations, selectedIndex, setSelectedIndex, windowWidth],
  );

  const { lifecycle: groupFeatureTourLifecycle,
    tourActive,
    step: tourStep,
    targetRect: tourTargetRect,
    onNext: onTourNext,
    onPrev: onTourPrev,
    canGoPrev: tourCanGoPrev,
    transitioning: tourTransitioning,
    completing: tourCompleting,
    placementRect: tourPlacementRect,
  } = useGroupFeatureTour({
    groupId,
    destinationCount: destinations.length,
    passiveMode: inPassiveMode,
    denseChrome: showDenseChrome && !d6Enabled,
    isLeader: !!isLeader,
    accountPreferences: user?.preferences ?? null,
    accountId: user?.id ?? null,
    expandCard,
    pauseAutoCollapse,
    resumeAutoCollapse,
    tourDestinationId,
    selectedDestinationId: selectedDestination?.id ?? null,
    setSheetMid,
    selectSheetPane,
    measureTarget: measureSheetTourTarget,
    navCommandVisible: tourControlAvailability.navCommandVisible,
    personalArriveVisible: tourControlAvailability.personalArriveVisible,
    onTourActiveChange,
  });
  const { lifecycle: storeEntitlementsLifecycle,
    handleEntitlementActivated,
    openPaywallForLiveActivity,
    refreshStoreEntitlements,
  } = useStoreEntitlements({
    groupId,
    isAnonymous,
    isPro,
    openPaywall,
    refreshEntitlement,
    setExtraPointCredits,
    setLiveActivityEffective,
    syncFromDatabase,
  });

  const membersPaneBody = useMemo(() => (
    <MembersPane
      accent={accent}
      applyPresenceMacroKind={applyPresenceMacroKind}
      flock={flock}
      fontBucket={fontBucket}
      handleAcceptInvite={handleAcceptInvite}
      handleDeclineInvite={handleDeclineInvite}
      handleSharingEnabledChangeAnimated={handleSharingEnabledChangeAnimated}
      highAccuracy={highAccuracy}
      myStatusKind={myStatusKind}
      mySubgroupId={mySubgroupId}
      openAndroidStatusSheet={openAndroidStatusSheet}
      openCoordination={isLeader ? () => { lightTap(); setOverlay('coordination'); } : undefined}
      pendingInvites={pendingInvites}
      refreshAllLocations={refreshAllLocations}
      refreshCooldownUntil={refreshCooldownUntil}
      refreshingLocations={refreshingLocations}
      renderFlockRow={renderFlockRow}
      sentInvites={sentInvites}
      setHighAccuracy={setHighAccuracy}
      setInviteSheetOpen={setInviteSheetOpen}
      setOverlay={setOverlay}
      sharingApplying={sharingApplying}
      sharingEnabled={sharingEnabled}
      statusMenuItems={statusMenuItems}
      styles={styles}
      subgroups={subgroups}
      t={t}
      topFlockMemo={topFlockMemo}
    />
  ), [
    t, styles, refreshingLocations, refreshAllLocations, refreshCooldownUntil, accent, highAccuracy,
    setHighAccuracy, pendingInvites, fontBucket, handleAcceptInvite, handleDeclineInvite,
    subgroups, topFlockMemo, renderFlockRow, flock, mySubgroupId, sentInvites,
    applyPresenceMacroKind, openAndroidStatusSheet, myStatusKind, statusMenuItems, isLeader,
    sharingEnabled, handleSharingEnabledChangeAnimated, sharingApplying,
  ]);

  const routeMainDestinations = useMemo(
    () => (state?.destinations ?? []).filter((destination) => destination.subgroupId == null),
    [state?.destinations],
  );
  const routeSubgroupDestinations = useMemo(
    () => myScopeId
      ? (state?.destinations ?? []).filter((destination) => destination.subgroupId === myScopeId)
      : [],
    [myScopeId, state?.destinations],
  );
  const routeScopeStorageKey = user?.id && groupId
    ? `hither.routeScopeCollapse.v1:${user.id}:${groupId}`
    : null;
  const [routeScopeExpanded, setRouteScopeExpanded] = useState<Record<string, boolean>>(
    (): Record<string, boolean> => (myScopeId ? { main: false, subgroup: true } : { main: true }),
  );
  const routeScopePreferenceLifecycle = (
    <MapRouteScopePreferenceResource
      myScopeId={myScopeId}
      routeScopeStorageKey={routeScopeStorageKey}
      setRouteScopeExpanded={setRouteScopeExpanded}
    />
  );
  const toggleRouteScope = useCallback((scopeKey: string) => {
    setRouteScopeExpanded((current) => {
      const next = { ...current, [scopeKey]: !current[scopeKey] };
      if (routeScopeStorageKey) void AsyncStorage.setItem(routeScopeStorageKey, JSON.stringify(next)).catch(() => undefined);
      return next;
    });
  }, [routeScopeStorageKey]);
  const routeDailyByDate = useMemo(
    () => Object.fromEntries(
      dailyAccommodations.map((d) => [
        d.stayDate,
        { id: d.id, stayDate: d.stayDate, title: d.title, coordinates: d.coordinates },
      ]),
    ),
    [dailyAccommodations],
  );
  const renderRouteScope = useCallback(({
    scopeKey,
    title,
    destinations: scopeDestinations,
    canEdit,
    scopeId,
  }: {
    scopeKey: 'main' | 'subgroup';
    title: string;
    destinations: Destination[];
    canEdit: boolean;
    scopeId?: string;
  }) => {
    const expanded = canEdit
      || (routeScopeExpanded[scopeKey] ?? (scopeKey === 'subgroup' || !myScopeId));
    const count = countOpenDestinations(scopeDestinations);
    return (
      <View
        key={scopeKey}
        testID={scopeKey === 'main' ? 'map-reorder-action-card' : `route-scope-${scopeKey}`}
        style={styles.routeScopeBlock}
      >
        <Pressable
          style={styles.routeScopeHeader}
          testID={`route-scope-toggle-${scopeKey}`}
          onPress={canEdit ? undefined : () => toggleRouteScope(scopeKey)}
          disabled={canEdit}
          accessibilityRole={canEdit ? undefined : 'button'}
          accessibilityState={{ expanded, disabled: canEdit }}
        >
          <Text style={styles.routeScopeTitle}>{title}</Text>
          <Text style={styles.routeScopeCount}>{count}</Text>
          {!canEdit ? (
            <Ionicons
              name={expanded ? 'chevron-up' : 'chevron-down'}
              size={18}
              color={glass.textTertiary}
            />
          ) : null}
        </Pressable>
        {expanded ? (canEdit ? (
          <View style={styles.reorderActionCard}>
            <AmicroButton
              icon="pencil-outline"
              activeIcon="checkmark"
              active={editButtonActive}
              activeOnPress
              resetAfterComplete={false}
              color={accent}
              activeColor={accent}
              size={48}
              label={t('map.stopsReorder', { count })}
              labelColor="#fff"
              accessibilityLabel={t('map.stopsReorder', { count })}
              testID={scopeKey === 'main' ? 'map-edit-itinerary' : 'map-edit-itinerary-subgroup'}
              style={styles.reorderActionPressable}
              onPress={() => {
                lightTap();
                if (!routeDraft.openEditor(scopeId, scopeDestinations)) return;
                setEditButtonActive(true);
              }}
              onAnimationComplete={() => setOverlay('route')}
            />
          </View>
        ) : (
          <View style={styles.routeScopeContent}>
            <DestinationReorderList
              groupId={groupId ?? undefined}
              destinations={openDestinationsForReorder(scopeDestinations)}
              canReorder={false}
              showTripDetails={false}
              tripDays={routeTripDays}
              departureDate={routeDepartureDate}
              onImport={() => { void openKmlImportForScope(scopeId); }}
              favoritePlaces={favoritePlaces}
              onPickFavorite={(favorite, day) => {
                void notifyLeaderPlace([{
                  title: favorite.title,
                  address: favorite.address,
                  coordinates: favorite.coordinates,
                  day,
                }], 'search', scopeId);
              }}
              onDeleteFavorite={user?.id ? (favorite) => {
                const snapshot = favoritePlaces;
                setFavoritePlaces((prev) => prev.filter((item) => item.id !== favorite.id));
                void unsaveFavoritePlace(favorite.id).catch(() => setFavoritePlaces(snapshot));
              } : undefined}
              colors={dark}
              emptyLabel={t('settings.noDestinations')}
              dailyByDate={routeDailyByDate}
              accountId={user?.id}
            />
          </View>
        )) : null}
      </View>
    );
  }, [
    accent,
    dark,
    editButtonActive,
    setEditButtonActive,
    favoritePlaces,
    groupId,
    myScopeId,
    notifyLeaderPlace,
    openDestinationsForReorder,
    openKmlImportForScope,
    routeDepartureDate,
    routeTripDays,
    group?.departureDate,
    group?.tripDays,
    routeDailyByDate,
    routeScopeExpanded,
    styles,
    t,
    toggleRouteScope,
    user?.id,
  ]);
  const routePaneBody = useMemo(() => (
    <RoutePane
      canEditItinerary={canEditItinerary}
      destinations={destinations}
      extraPointCredits={extraPointCredits}
      isLeader={isLeader}
      isMySubgroupLeader={isMySubgroupLeader}
      myScopeId={myScopeId}
      nextStopDistLabel={nextStopDistLabel}
      nextStopTitle={nextStopTitle}
      openHistoryOverlay={openHistoryOverlay}
      renderRouteScope={renderRouteScope}
      routeMainDestinations={routeMainDestinations}
      routeSubgroupDestinations={routeSubgroupDestinations}
      setOverlay={setOverlay}
      styles={styles}
      subgroups={subgroups}
      t={t}
    />
  ), [
    t, styles, nextStopTitle, nextStopDistLabel, destinations.length,
    openHistoryOverlay, isLeader, canEditItinerary, openForRouteEditor,
    groupId, routeTripDays, routeDepartureDate, group, dailyAccommodations,
    editButtonActive, extraPointCredits, subgroups, renderRouteScope, routeMainDestinations,
    routeSubgroupDestinations, myScopeId, isMySubgroupLeader,
  ]);

  // ─── 工具：同行者模式入口 → 定位分享 → 抵達距離 → 快捷指令 ─────────
  // Premium (isPro) or store LA entitlement both hide the locked deep-link.
  const liveActivityUnlocked = liveActivityEffective || isPro;
  const handleToolsLiveActivityChange = useCallback((next: boolean) => {
    if (!next) {
      void setLiveActivityEnabled(false);
      return;
    }
    if (!liveActivityUnlocked) {
      void setLiveActivityEnabled(false);
      openPaywallForLiveActivity();
      return;
    }
    void setLiveActivityEnabled(true);
  }, [liveActivityUnlocked, openPaywallForLiveActivity, setLiveActivityEnabled]);
  const toolsPaneBody = useMemo(() => (
    <ToolsPane
      accent={accent}
      arrivalRadiusM={arrivalRadiusM}
      dark={dark}
      groupId={groupId}
      handleToolsLiveActivityChange={handleToolsLiveActivityChange}
      isLeader={isLeader}
      liveActivityEnabled={liveActivityEnabled}
      liveActivityUnlocked={liveActivityUnlocked}
      openCustomQuickCommand={openCustomQuickCommand}
      setArrivalRadiusM={setArrivalRadiusM}
      setOverlay={setOverlay}
      setPassiveCompanionMode={setPassiveCompanionMode}
      styles={styles}
      t={t}
    />
  ), [
    styles, t, groupId, isLeader, dark, openCustomQuickCommand, accent,
    arrivalRadiusM, setArrivalRadiusM, setPassiveCompanionMode,
    liveActivityEnabled, liveActivityUnlocked, handleToolsLiveActivityChange,
  ]);

  const storePaneBody = useMemo(() => (
    <StorePane
      groupId={groupId}
      groupName={membership?.group.name ?? null}
      isAnonymous={!!isAnonymous}
      personalPremiumActive={premiumProjection.personalPremiumActive}
      accent={accent}
      t={t}
      highlightProductCode={storeHighlightProduct}
      onHighlightConsumed={() => setStoreHighlightProduct(null)}
      onRequireRegistration={() => {
        lightTap();
        setOverlay('account');
      }}
      onEntitlementChanged={() => {
        void refreshStoreEntitlements();
      }}
      onOpenSubscribe={() => openPaywall(undefined, { showRestore: false })}
    />
  ), [
    groupId, membership?.group.name, isAnonymous, premiumProjection.personalPremiumActive, accent, t,
    storeHighlightProduct, refreshStoreEntitlements, openPaywall,
  ]);

  const sheetPaneOptions = useMemo<SheetPaneTabOption[]>(
    () => [
      { key: 'members', label: t('map.tabMembers'), badge: memberInbox.total > 0
        ? { count: memberInbox.total, accessibilityLabel: t('memberInbox.tabBadge', { count: memberInbox.total }) }
        : undefined },
      { key: 'route', label: t('map.tabRoute') },
      { key: 'tools', label: t('map.tabTools') },
      ...(STORE_ENABLED ? [{ key: 'store' as const, label: t('map.tabStore') }] : []),
    ],
    [t, memberInbox.total],
  );

  const sheetChildren = useMemo(() => (
    <>
      <View
        style={styles.sheetPaneToggleWrap}
        ref={(n) => setTourTargetRef('stageTwoPlacement', n)}
        collapsable={false}
        testID="tour-stage-two-placement"
      >
        <SheetPaneTabs
          options={sheetPaneOptions}
          selectedSection={selectedSection}
          onChange={selectSheetPane}
          onTabNode={(key, node) => {
            const targetId =
              key === 'members'
                ? 'paneMembers'
                : key === 'route'
                  ? 'paneRoute'
                  : key === 'tools'
                    ? 'paneTools'
                    : 'paneStore';
            setTourTargetRef(targetId, node);
          }}
        />
      </View>

      <View testID="sheet-pane-content-area">
        <View
          style={selectedSection === 'members' ? undefined : styles.sheetPaneHidden}
          pointerEvents={selectedSection === 'members' ? 'auto' : 'none'}
          collapsable={false}
        >
          {membersPaneBody}
        </View>
        <View
          style={selectedSection === 'route' ? undefined : styles.sheetPaneHidden}
          pointerEvents={selectedSection === 'route' ? 'auto' : 'none'}
          collapsable={false}
        >
          {routePaneBody}
        </View>
        <View
          style={selectedSection === 'tools' ? undefined : styles.sheetPaneHidden}
          pointerEvents={selectedSection === 'tools' ? 'auto' : 'none'}
          collapsable={false}
        >
          {toolsPaneBody}
        </View>
        {STORE_ENABLED ? (
          <View
            style={selectedSection === 'store' ? undefined : styles.sheetPaneHidden}
            pointerEvents={selectedSection === 'store' ? 'auto' : 'none'}
            collapsable={false}
          >
            {storePaneBody}
          </View>
        ) : null}
      </View>
    </>
  ), [
    styles, accent, selectedSection, sheetPaneOptions, selectSheetPane,
    membersPaneBody, routePaneBody, toolsPaneBody, storePaneBody,
  ]);

  const zh = language === 'zh';
  const homeError = localActionError?.message;
  const homeScopeChanges = useRef({ groupId, scope: myScopeId, userId: user?.id });
  homeScopeChanges.current = { groupId, scope: myScopeId, userId: user?.id };
  const homeStatusColor = D6_MEMBER_STATUS_COLORS[getD6MemberStatus(myStatusKind, sharingEnabled)];
  const homeSubgroupColors = useMemo(() => new Map(
    getD6SubgroupPresentation(subgroups).map(({ subgroup, color }) => [subgroup.id, color]),
  ), [subgroups]);

  const dismissHomeDetail = useCallback((dismissal: StopDetailDismissal) => {
    setHomeDetailSheet(current => current && !current.dismissal ? { ...current, dismissal } : current);
  }, []);
  const closeHomeDetail = () => dismissHomeDetail({ kind: 'close' });
  const focusHomePane = useCallback((pane: D6Pane | null) => {
    setHomePane(pane);
    setHomeSelection(null);
    setHomeSplit(null);
    dismissHomeDetail({ kind: 'close' });
    setLocalActionError(null);
    if (pane === 'itinerary') void syncFromDatabase().catch(() => undefined);
    if (pane === 'team') void refreshAllLocations().catch(() => undefined);
  }, [dismissHomeDetail, syncFromDatabase, refreshAllLocations]);
  const d6FocusRef = useRef(focusHomePane);
  d6FocusRef.current = focusHomePane;
  const showTeamInvite = Boolean(route.params?.showTeamInvite && preferencesReady && state);
  const clearTeamInvite = useCallback(() => navigation.setParams({ showTeamInvite: undefined }), [navigation]);

  const openHomeSettings = (page: SettingsPage) => {
    setHomeSettingsPage(page);
    setSettingsOpen(true);
  };
  const openHomeAdd = (day: number = homeSelectedDay, kind: 'stop' | 'accommodation' = 'stop') => {
    focusHomePane(null);
    dismissConfirmCard();
    homeAddFlow.open({ day, stay: kind === 'accommodation' && canEditHomeTrip, placement: { kind: 'last' } });
  };
  const dismissHomeAdd = (dismissal: HomeAddDismissal) => {
    Keyboard.dismiss();
    homeAddFlow.dismiss(dismissal);
  };
  const closeHomeAdd = () => dismissHomeAdd('close');
  const stageHomeDrop = (coords: Coordinates) => {
    if (homeAdd?.dismissal) return;
    if (homeDetailSheet) {
      dismissHomeDetail({ kind: 'drop', coordinates: coords });
      return;
    }
    Keyboard.dismiss();
    if (!homeAdd) openHomeAdd();
    handleLongPressCoordinate(coords);
  };
  const finishHomeDetailDismiss = () => {
    setHomeDetailSheet(null);
    setHomeStopEditor(null);
    arrivalRadiusPreview.set(undefined);
    const dismissal = homeDetailSheet?.dismissal;
    if (dismissal?.kind === 'drop') {
      openHomeAdd();
      handleLongPressCoordinate(dismissal.coordinates);
    } else if (dismissal?.kind === 'arrival') {
      setArrivalDestination(dismissal.stop);
      setOverlay('arrival');
    }
  };
  const finishHomeAddDismiss = () => {
    const finished = homeAddFlow.finishDismiss();
    if (finished === 'store') {
      if (STORE_ENABLED) openHomeSettings('store');
    } else if (finished === 'close') {
      dismissConfirmCard();
      setLocalActionError(null);
    }
  };
  const stageHomePlace = (place: PlaceResult) => {
    pendingPlaceSourceRef.current = 'search';
    setPendingPlace(place);
    setPendingPlaceTitle(place.name);
    setLocalActionError(null);
    placedFraming.current = { coordinates: place.coordinates, band: addVisibleBand.current };
    cameraOnSearchPick(mapRef.current, place.coordinates, obliqueLocate, addVisibleBand.current);
  };
  const changeHomeAddBand = (band: VisibleBand | null) => {
    addVisibleBand.current = band;
    const placed = placedFraming.current;
    if (!band || !placed) return;
    if (placed.band && Math.abs(band.bottom - placed.band.bottom) < ADD_BAND_RECENTER_THRESHOLD) return;
    placedFraming.current = { coordinates: placed.coordinates, band };
    cameraOnSearchPick(mapRef.current, placed.coordinates, obliqueLocate, band);
  };
  const stageHomeCenter = () => {
    const center = mapCameraState.current.camera?.center
      ?? mapCameraState.current.region ?? homeStop?.coordinates ?? deviceCoords ?? mapInitialCenter;
    if (center) stageHomeDrop({ latitude: center.latitude, longitude: center.longitude });
  };
  const homeDayStops = homeAdd ? allScopedDestinations.filter(destination =>
    destination.day === homeAdd.day && !destination.closedAt && destination.kind !== 'accommodation'
  ).sort((left, right) => left.order - right.order) : [];
  const homeQuotaBlocked = canEditItinerary && Boolean(homeAdd && !homeAdd.stay) && shouldBlockNewDestination({
    isPro, openCount: countOpenDestinations(allScopedDestinations), extraCredits: extraPointCredits,
  });
  const homeMutationBusy = useRef(false);
  const commitHomePlace = async () => {
    if (!homeAdd || !pendingPlace || !groupId || !pendingPlaceTitle.trim() || homeMutationBusy.current) return;
    if (homeQuotaBlocked) { dismissHomeAdd('store'); return; }
    const context = homeScopeChanges.current;
    const isCurrent = () => mapMountedRef.current && context.groupId === homeScopeChanges.current.groupId
      && context.scope === homeScopeChanges.current.scope && context.userId === homeScopeChanges.current.userId;
    const place = pendingPlace;
    const title = pendingPlaceTitle.trim();
    const input = { title, coordinates: place.coordinates, address: place.address };
    homeMutationBusy.current = true;
    setConfirmPlaceBusy(true);
    setLocalActionError(null);
    try {
      let id: string | undefined;
      if (!canEditItinerary) {
        if (!await notifyLeaderPlace([{ ...input, day: homeAdd.day }], pendingPlaceSourceRef.current ?? 'search')) return;
      } else if (homeAdd.stay && canEditHomeTrip) {
        if (!await assignD6Accommodation(homeAdd.day, input)) return;
      } else {
        const placement = homeAdd.placement;
        id = await addDestination(groupId, {
          ...input,
          day: homeAdd.day,
          providerPlaceId: place.providerPlaceId,
          ...(placement.kind === 'first' ? { placement: 'firstStop' } : {}),
        }, myScopeId);
        if (id && homeAdd.emoji && isCurrent()) {
          try {
            await updateDestinationEmojiColor(groupId, id, { emoji: homeAdd.emoji });
          } catch (reason) {
            if (isCurrent()) showOperationFailure(t('map.setFailedTitle'), getOperationErrorMessage(reason));
          }
        }
        if (id && placement.kind === 'after' && isCurrent()) {
          const open = openDestinationsForReorder(allScopedDestinations);
          const at = open.findIndex(stop => stop.id === placement.stopId && stop.day === homeAdd.day);
          if (at >= 0) {
            const ordered = [...open];
            ordered.splice(at + 1, 0, { ...input, id, order: open.length, day: homeAdd.day });
            const updates = persistedReorderUpdates(ordered, ordered.map((stop, position) => ({
              id: stop.id, position, day: stop.day,
            })), routeDepartureDate);
            try {
              await reorderDestinations(groupId, updates);
            } catch (reason) {
              if (isCurrent()) showOperationFailure(t('map.setFailedTitle'), getOperationErrorMessage(reason));
            }
          }
        }
        void syncFromDatabase().catch(() => undefined);
      }
      if (isCurrent()) {
        closeHomeAdd();
        setHomeDay(homeAdd.day);
        const stayDate = homeAdd.stay ? dateForTripDay(homeDeparture, homeAdd.day) : null;
        setHomeFlashId(stayDate ? 'stay-date:' + localDayKey(stayDate) : id ?? null);
        setHomePane('itinerary');
      }
    } catch (error) {
      if (isCurrent()) showOperationFailure(t('map.setFailedTitle'), getOperationErrorMessage(error));
    } finally {
      homeMutationBusy.current = false;
      if (mapMountedRef.current) setConfirmPlaceBusy(false);
    }
  };
  const showHomeStop = (stop: Destination) => {
    if (homeAdd || homeDetailSheet?.dismissal) return;
    setHomePane(null);
    setHomeSelection(null);
    setHomeDetailSheet({ stop });
    setHomeStopEditor(null);
    arrivalRadiusPreview.set(undefined);
    setLocalActionError(null);
    setHomeSplit(null);
  };
  const onHomeStop = (stop: Destination) => {
    showHomeStop(stop);
    mapRef.current?.centerOn(stop.coordinates, { screenY: 0.18 });
  };
  const homeDetailLive = homeDetail ? allScopedDestinations.find(destination => destination.id === homeDetail.id) ?? homeDetail : null;
  const homeMapActions = useRef({ showHomeStop, stageHomeDrop, blankPress: () => {} });
  homeMapActions.current = {
    showHomeStop,
    stageHomeDrop,
    blankPress: () => { if (!homeAdd && (homePane || homeDetail)) focusHomePane(null); },
  };
  const onHomeMapStopPress = useCallback((stop: Destination) => homeMapActions.current.showHomeStop(stop), []);
  const onHomeMapBlankPress = useCallback(() => homeMapActions.current.blankPress(), []);
  const onHomeMapLongPress = useCallback((coords: Coordinates) => homeMapActions.current.stageHomeDrop(coords), []);
  const homeArrivalAreaStop = homeDetailLive
    && (homeStopEditor === 'radius' || (!effectiveNavigationActive && homeDetailLive.id === homeStop?.id))
    ? homeDetailLive : null;
  const homeArrivalAreaRadius = homeArrivalAreaStop ? homeRadii[homeArrivalAreaStop.id] ?? 50 : 50;
  const homeCommandCoordinates = homeCommand && sharingEnabled ? deviceCoords : null;
  const homeMapPresentation = useMemo(() => d6Enabled ? {
    currentStopId: homeStop?.id,
    dayColor: homeColor,
    subgroupColors: homeSubgroupColors,
    onStopPress: onHomeMapStopPress,
    onBlankPress: onHomeMapBlankPress,
    arrivalArea: homeArrivalAreaStop ? {
      coordinates: homeArrivalAreaStop.coordinates,
      radius: homeArrivalAreaRadius,
      radiusPreview: arrivalRadiusPreview,
      color: homeColor(homeArrivalAreaStop.day),
    } : undefined,
    command: homeCommand && homeCommandCoordinates ? { coordinates: homeCommandCoordinates, text: homeCommand } : undefined,
  } : undefined, [d6Enabled, homeStop?.id, homeColor, homeSubgroupColors, onHomeMapStopPress, onHomeMapBlankPress,
    homeArrivalAreaStop, homeArrivalAreaRadius, arrivalRadiusPreview, homeCommand, homeCommandCoordinates]);
  const homeDaily = homeDetailLive ? dailyAccommodations.find(stay =>
    stay.id === homeDetailLive.id || stay.sourceDestinationId === homeDetailLive.id) : undefined;
  const onHomeStopRadius = (meters?: number) => {
    if (!homeDetailLive || !canEditItinerary || !radiusKey) return;
    const next = { ...homeRadii };
    if (meters == null) delete next[homeDetailLive.id];
    else next[homeDetailLive.id] = meters;
    setHomeRadiusDraft({ key: radiusKey, values: next });
    arrivalRadiusPreview.set(undefined);
    void AsyncStorage.setItem(radiusKey, JSON.stringify(next)).catch(error =>
      showOperationFailure(t('map.setFailedTitle'), getOperationErrorMessage(error)));
  };
  const changeHomeStop = async (change: () => Promise<boolean | void>, close?: 'editor' | 'card') => {
    if (homeMutationBusy.current) return false;
    homeMutationBusy.current = true;
    setHomeStopBusy(true);
    setLocalActionError(null);
    try {
      if ((await change()) === false) return false;
      if (mapMountedRef.current && close === 'editor') setHomeStopEditor(null);
      if (mapMountedRef.current && close === 'card') closeHomeDetail();
      return true;
    } catch (error) {
      if (mapMountedRef.current) showOperationFailure(t('map.setFailedTitle'), getOperationErrorMessage(error));
      return false;
    } finally {
      homeMutationBusy.current = false;
      if (mapMountedRef.current) setHomeStopBusy(false);
    }
  };
  const homeSuggestions = useMemo(() => {
    const pending = gatherPointRequests.filter(request => (request.subgroupId ?? null) === (myScopeId ?? null) && request.status === 'pending');
    if (!pending.length) return EMPTY_HOME_SUGGESTIONS;
    return pending.map(request => {
      const member = members.find(m => m.userId === request.requesterId);
      const avatar = displayMemberAvatar(member?.avatar, request.requesterId, member?.avatarColor);
      return { id: request.id, title: request.items[0]?.title ?? t('map.placesCount', { count: request.items.length }),
        avatar: avatar.emoji, avatarColor: avatar.color };
    });
  }, [gatherPointRequests, members, myScopeId, t]);
  const goHomeJourney = () => {
    setLocalActionError(null);
    if (!homeStop) { openHomeAdd(); return; }
    if (homePhase === 'arrived') {
      if (canEditItinerary) void runCompleteGatheringStop(homeStop, false);
      return;
    }
    if (!canEditItinerary) { requestLeaderStart(homeStop); return; }
    void startNavigation(homeStop, Math.max(0, destinations.indexOf(homeStop)));
  };
  const d6HomeDistance = homeStop && deviceCoords && sharingEnabled ? distanceMeters(deviceCoords, homeStop.coordinates) : null;
  const rawD6HomeEta = homeTravel.etaSeconds ?? (d6HomeDistance != null ? etaSecondsFor(d6HomeDistance, travelMode, learnedWalkingSpeedMps) : null);
  const d6HomeEta = rawD6HomeEta != null && d6HomeDistance != null
    ? clampEtaToPhysicalBound(rawD6HomeEta, d6HomeDistance, 0)
    : rawD6HomeEta;
  const d6MapStops = useMemo(() => {
    if (!d6Enabled || !homeStop) return d6Enabled ? EMPTY_DESTINATIONS : mapDestinations;
    const ordered = openDestinationsForReorder(allScopedDestinations).filter(stop => stop.day != null && stop.id !== homeStop.id);
    return [homeStop, ...ordered.filter(stop => (stop.day ?? 0) > (homeStop.day ?? 0)
      || (stop.day === homeStop.day && stop.order > homeStop.order)).slice(0, 3)];
  }, [d6Enabled, homeStop, allScopedDestinations, mapDestinations]);
  const reviewFootprints = (stop: Destination) => {
    if (!user?.id || !groupId) return;
    focusHomePane(null);
    setFootprintReview({ stop, points: null });
    void readFootprints({ userId: user.id, groupId, destinationId: stop.id }).then(points => {
      setFootprintReview(current => current?.stop.id === stop.id ? { stop, points } : current);
      if (points.length > 1) mapRef.current?.fitRoute(points);
      else mapRef.current?.centerOn(stop.coordinates);
    }, () => setFootprintReview(current => current?.stop.id === stop.id ? { stop, points: [] } : current));
  };
  const footprintReviewCard = footprintReview ? (
    <D6FootprintReview stop={footprintReview.stop} zh={zh} displayFont={d6DisplayFont} loading={footprintReview.points == null}
      summary={footprintReview.points
        ? summarizeFootprints(footprintReview.points, footprintReview.stop.coordinates, localArrivalRadiusM, footprintReview.stop.closedAt)
        : null}
      replaySpeed={footprintReview.points && footprintReview.points.length > 1
        ? footprintReplaySpeed(footprintReview.points[footprintReview.points.length - 1].t - footprintReview.points[0].t) : null}
      onExit={() => setFootprintReview(null)} />
  ) : undefined;
  const homeSelectionActions = homeSelection && homePane === 'itinerary' ? (
    <View style={d6MapStyles.selectionActions}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('common.cancel')} testID="d6-route-selection-cancel"
        style={d6MapStyles.selectionCancel} onPress={homeSelection.onCancel}>
        <Ionicons name="close" size={24} color="#fff" />
      </Pressable>
      <View style={d6MapStyles.selectionGroup}>
        <Pressable accessibilityRole="button" accessibilityLabel={zh ? '移到待排' : 'Move to unscheduled'} testID="d6-route-selection-pool"
          accessibilityState={{ disabled: !homeSelection.canAct }}
          style={[d6MapStyles.selectionPill, d6MapStyles.selectionSoft, !homeSelection.canAct && d6MapStyles.selectionDisabled]} disabled={!homeSelection.canAct} onPress={homeSelection.onPool}>
          <Ionicons name="file-tray-outline" size={19} color="#fff" />
          <Text style={d6ChromeStyles.text}>{zh ? '待排' : 'Unscheduled'}{homeSelection.count ? ` ${homeSelection.count}` : ''}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={t('common.delete')} testID="d6-route-selection-delete"
          accessibilityState={{ disabled: !homeSelection.canAct }}
          style={[d6MapStyles.selectionPill, d6MapStyles.delete, !homeSelection.canAct && d6MapStyles.selectionDisabled]} disabled={!homeSelection.canAct} onPress={homeSelection.onDelete}>
          <Ionicons name="trash-outline" size={19} color="#fff" />
          <Text style={d6ChromeStyles.text}>{t('common.delete')}{homeSelection.count ? ` ${homeSelection.count}` : ''}</Text>
        </Pressable>
      </View>
    </View>
  ) : undefined;
  const homeFooter = homeSplit && homePane === 'team' ? (
    <View style={d6MapStyles.footer}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('common.cancel')} testID="d6-team-split-cancel" style={d6MapStyles.footerButton} disabled={homeSplitBusy} onPress={() => setHomeSplit(null)}><Text style={d6ChromeStyles.text}>{t('common.cancel')}</Text></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={t('d6.team.createSubgroupCount', { count: homeSplit.length })} testID="d6-team-split-create" style={[d6MapStyles.footerButton, d6ChromeStyles.primary, { backgroundColor: accent }]} disabled={homeSplitBusy || !user?.id || !homeSplit.includes(user.id)}
        onPress={() => {
          setHomeSplitBusy(true);
          void createSubgroup(homeSplit, user?.id).then(success => { if (success) setHomeSplit(null); })
            .catch(error => showOperationFailure(t('map.setFailedTitle'), getOperationErrorMessage(error)))
            .finally(() => setHomeSplitBusy(false));
        }}>
        <Text style={[d6ChromeStyles.text, { color: colors.accentText }]}>{t('d6.team.createSubgroupCount', { count: homeSplit.length })}</Text>
      </Pressable>
    </View>
  ) : undefined;

  const [homeActions] = useState(createHomeActions);
  const latestHomeActions: HomeActions = {
    journey: goHomeJourney,
    endJourney: () => homeStop ? requestTeamEnd(homeStop, Math.max(0, destinations.indexOf(homeStop))) : Promise.resolve(false),
    profile: () => openHomeSettings('root'),
    commands: () => {
      if (!groupId || commandSheet) return;
      const id = ++commandSequence.current;
      setCommandSheet(current => current ?? { id, groupId, phase: 'open' });
    },
    suggestion: (id, approve) => void handleGatherPointRequest(id, approve),
    openStop: onHomeStop,
    reviewStop: reviewFootprints,
    add: openHomeAdd,
    completeEarly: () => { if (homeStop) promptCompleteAfterArrival(homeStop); },
    manageArrivals: () => setOverlay('arrivalManage'),
    importKml: () => openKmlImportForScope(myScopeId),
    reorder: handleReorder,
    remove: deleteD6Destinations,
    tripDetails: updateD6TripDetails,
    accommodation: mutateD6Accommodation,
    locationRecovery: () => {
      if (!sharingEnabled) void handleSharingEnabledChange(true);
      else if (sourceHealthKind === 'permissionDenied') void Linking.openSettings();
      else void refreshDeviceLocation();
    },
    enableSharing: () => handleSharingEnabledChange(true),
    temporarilyLeave: doSelfSplit,
    teamSettings: () => openHomeSettings('team'),
    inviteTeam: () => setOverlay('invite'),
    acceptInvite: handleAcceptInvite,
    declineInvite: handleDeclineInvite,
    inviteToSubgroup: () => setInviteSheetOpen(true),
    leaveSubgroup: doSelfMerge,
    startSplit: () => setHomeSplit(user?.id ? [user.id] : []),
    toggleMember: id => setHomeSplit(current => current ? current.includes(id) ? current.filter(value => value !== id) : [...current, id] : [id]),
    locateMember: id => {
      const member = members.find(item => item.userId === id);
      if (!member?.coordinates || member.sharingEnabled === false) return;
      focusHomePane(null);
      mapRef.current?.centerOn(member.coordinates);
    },
    kickMember: confirmKickMember,
    openMemberInbox,
    applyPresence: applyPresenceMacroKind,
  };
  const [selfSample] = useState(createSelfSampleSource);
  const commitHomeActions = (view: View | null) => {
    homeActions.commit(view ? latestHomeActions : undefined);
    if (view) selfSample.publish(deviceCoordsAcceptedAtMs);
  };
  const { requests: coordinationRequests, respond: respondToCoordination, busyRequestId: coordinationBusyId,
    error: coordinationError } = coordination;
  const teamCoordination = useMemo(() => ({
    requests: coordinationRequests, respond: respondToCoordination, busyRequestId: coordinationBusyId, error: coordinationError,
  }), [coordinationRequests, respondToCoordination, coordinationBusyId, coordinationError]);
  const selectHomeDay = useCallback((day: number) => startTransition(() => setHomeDay(day)), []);
  const hasHistory = historyGroups.length > 0;
  const homeLegacyContent = useMemo(() => hasHistory || myScopeId ? <View style={d6MapStyles.secondary}>
    <Pressable accessibilityRole="button" style={d6ChromeStyles.softButton} onPress={() => setOverlay('history')}>
      <Text style={d6ChromeStyles.text}>{zh ? '歷史行程' : 'Journey history'}</Text>
    </Pressable>
    {myScopeId ? <Pressable accessibilityRole="button" style={d6ChromeStyles.softButton} onPress={() => setOverlay('route')}>
      <Text style={d6ChromeStyles.text}>{zh ? '主隊行程' : 'Main-team itinerary'}</Text>
    </Pressable> : null}
  </View> : null, [hasHistory, myScopeId, zh]);

  const mapScreenLifecycle = (<>
    {d6Enabled ? <>
      {homeMeetingClock}
      {homeAsked ? <HomeTransientNotice key={homeAsked} ms={4000} clear={() => setHomeAsked(null)} /> : null}
      {homeCommand ? <HomeTransientNotice key={homeCommand} ms={3200} clear={() => setHomeCommand(null)} /> : null}
      {radiusKey ? <HomeRadiusPreferences key={radiusKey} storageKey={radiusKey}
        onLoad={values => setHomeRadiusDraft(current => current?.key === radiusKey ? current : { key: radiusKey, values })} /> : null}
      {showTeamInvite ? <HomeChromeLinks kind="invitation" focus={d6FocusRef} onConsume={clearTeamInvite} /> : null}
      {mapFocused ? <HomeChromeLinks kind="activity" focus={d6FocusRef} /> : null}
    </> : null}
    <React.Fragment key="map-owner-journeyBaseline">{journeyBaselineLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-journeyDeparted">{journeyDepartedLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-journeySticky">{journeyStickyLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-backgroundLocation">{backgroundLocationLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-add-place-tour">{addPlaceTourLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-arrival-cards">{arrivalCardsLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-foreground-arrival">{foregroundArrivalLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-member-inbox">{memberInboxLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-accessLossLifecycle">{accessLossLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-routeOpenLifecycle">{routeOpenLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-arrivalOutboxLifecycle">{arrivalOutboxLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-pendingRefreshLifecycle">{pendingRefreshLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-cardWorkloadLifecycle">{cardWorkloadLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-kmlQuotaLifecycle">{kmlQuotaLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-confirmKeyboardLifecycle">{confirmKeyboardLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-accountPlacesLifecycle">{accountPlacesLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-navigationStartFrameLifecycle">{navigationStartFrameLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-sharingHydrationLifecycle">{sharingHydrationLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-navigationAckLifecycle">{navigationAckLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-trackingModeLifecycle">{trackingModeLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-routeCameraLifecycle">{routeCameraLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-progressDeadlineLifecycle">{progressDeadlineLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-approachNoticeLifecycle">{approachNoticeLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-permissionRecoveryLifecycle">{permissionRecoveryLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-routeScopePreferenceLifecycle">{routeScopePreferenceLifecycle}</React.Fragment>
  </>);
  const groupDataLifecycle = <React.Fragment key="map-screen-resources">
    <React.Fragment key="group-state">{groupStateLifecycle}</React.Fragment>
    <React.Fragment key="location-refresh">{locationRefreshLifecycle}</React.Fragment>
    <React.Fragment key="organizer">{organizerLifecycle}</React.Fragment>
    <React.Fragment key="route-draft">{routeDraft.lifecycle}</React.Fragment>
    <React.Fragment key="group-role">{groupRoleLifecycle}</React.Fragment>
    <React.Fragment key="route-tour">{routeReorderTourLifecycle}</React.Fragment>
    <React.Fragment key="group-tour">{groupFeatureTourLifecycle}</React.Fragment>
    <React.Fragment key="gathering-workflow">{gatheringWorkflowLifecycle}</React.Fragment>
    <React.Fragment key="visit-history">{visitHistoryLifecycle}</React.Fragment>
    <React.Fragment key="straggler-reporting">{stragglerReportingLifecycle}</React.Fragment>
    <React.Fragment key="coordination">{coordination.lifecycle}</React.Fragment>
    <React.Fragment key="subgroup-actions">{subgroupActionsLifecycle}</React.Fragment>
    <React.Fragment key="store-entitlements">{storeEntitlementsLifecycle}</React.Fragment>
    <React.Fragment key="gather-card-expansion">{gatherCardExpansionLifecycle}</React.Fragment>
    <React.Fragment key="pending-place">{pendingPlaceEntranceLifecycle}</React.Fragment>
    <React.Fragment key="meet-time">{meetTimeEditorLifecycle}</React.Fragment>
    <React.Fragment key="carousel">{carouselSelectionLifecycle}</React.Fragment>
    <React.Fragment key="member-presence">{memberPresenceLifecycle}</React.Fragment>
  </React.Fragment>;
  const screenLifecycle = <>
    <React.Fragment key="group-data-runtime">{groupDataLifecycle}</React.Fragment>
    <React.Fragment key="navigation-runtime">{navigationSessionState.lifecycle}</React.Fragment>
    <React.Fragment key="journey-runtime">{journeyNavigationLifecycle}</React.Fragment>
    <React.Fragment key="home-travel-mode">{homeTravel.lifecycle}</React.Fragment>
    {d6Enabled && sharingEnabled && sourceHealthKind === 'permissionDenied' ? <MapLocationPermissionNotice key={groupId} t={t} /> : null}
    {d6Enabled && effectiveNavigationActive && liveActivityAllowed && liveActivityStartState === 'unavailable'
      ? <MapLiveActivityNotice key={`${groupId}:${navTargetId}`} t={t} /> : null}
    <React.Fragment key="device-location-runtime">{deviceLocationLifecycle}</React.Fragment>
    <React.Fragment key="mapkit-routes-runtime">{mapKitRouteLifecycle}</React.Fragment>
    <React.Fragment key="map-owner-runtime">{mapScreenLifecycle}</React.Fragment>
    <React.Fragment key="live-activity-runtime">{liveActivityLifecycle}</React.Fragment>
    {state && groupId ? (
      <DepartureFlow
        key={`departure-flow:${groupId}`}
        groupId={groupId}
        userId={user?.id ?? null}
        canLead={canEditItinerary}
        scopeId={myScopeId ?? null}
        members={members}
        destinations={allScopedDestinations}
        dailyAccommodations={dailyAccommodations}
        departureDate={routeDepartureDate}
        tripDays={routeTripDays}
        session={navigationSessionState.session}
        defaultRedMinutes={meetRedMin}
        gatheringHeight={homeStop ? (carouselHeight || 88) : 52}
        t={t}
        departNow={(destination) => { void startNavigation(destination, Math.max(0, destinations.indexOf(destination))); }}
      />
    ) : null}
    {state && groupId ? (
      <AppIntentInbox
        key={`app-intents:${groupId}`}
        groupId={groupId}
        scopeId={myScopeId}
        language={language}
        isLeader={isLeader}
        canEditItinerary={canEditItinerary}
        phase={homePhase}
        stop={homeStop ?? null}
        openStops={openDestinations}
        atDestinationLimit={shouldBlockNewDestination({
          isPro, openCount: countOpenDestinations(allScopedDestinations), extraCredits: extraPointCredits,
        })}
        tripDay={tripDayForAdd()}
        departureDate={state.group.departureDate}
        defaultRedMinutes={meetRedMin}
        t={t}
        suggestPlace={place => notifyLeaderPlace([{
          title: place.name, address: place.address, coordinates: place.coordinates, day: tripDayForAdd(),
        }], 'search')}
        startJourney={stop => startNavigation(stop, Math.max(0, destinations.indexOf(stop)))}
        endJourney={homeActions.endJourney}
        onItineraryChange={() => void syncFromDatabase().catch(() => undefined)}
      />
    ) : null}
  </>;

  if (loading && !state) {
    // Passive mode must still offer switch-back during first load.
    if (inPassiveMode) {
      return <>{screenLifecycle}{(
        <View style={styles.flex}>
          <View style={styles.loading}>
            <WaveLoading color={accent} size="large" />
            <Text style={styles.loadingText}>{t('map.loading')}</Text>
          </View>
          <PassiveCompanionPanel
            model={passiveModel}
            accent={accent}
            groupId={groupId}
            isLeader={!!isLeader}
            navigationDestination={null}
            onSwitchBack={exitPassiveCompanionMode}
            onOpenExternalNavigation={openExternalNavigation}
            onConfigureCustom={openCustomQuickCommand}
          />
        </View>
      )}</>;
    }
    return <>{screenLifecycle}{(
      <View style={styles.loading}>
        <WaveLoading color={accent} size="large" />
        <Text style={styles.loadingText}>{t('map.loading')}</Text>
      </View>
    )}</>;
  }

  // OTA-04: offline cold start with no prior snapshot — clear empty outcome.
  // OTA-07: passive still mounts switch-back so users are never trapped.
  if (!state && (emptyLocalSnapshot || loadError)) {
    if (inPassiveMode) {
      return <>{screenLifecycle}{(
        <View style={styles.flex}>
          <View style={styles.loading}>
            <Text style={styles.loadingText}>{loadError?.kind === 'offline_transport' ? t('coreData.emptySnapshot') : loadError?.kind === 'unknown' ? t('coreData.loadFailed') : groupStateError ?? t('coreData.loadFailed')}</Text>
            {refreshing ? <MotionView enter="fade"><ActivityIndicator accessibilityRole="progressbar" color={accent} /></MotionView> : null}
            <Pressable
              disabled={refreshing}
              accessibilityState={{ disabled: refreshing, busy: refreshing }}
              onPress={() => { void refresh(); }}
              accessibilityRole="button"
              accessibilityLabel={t('interaction.retry')}
              style={{ marginTop: 16, paddingHorizontal: 16, paddingVertical: 10 }}
            >
              <Text style={[styles.loadingText, { color: accent }]}>
                {t('interaction.retry')}
              </Text>
            </Pressable>
          </View>
          <PassiveCompanionPanel
            model={passiveModel}
            accent={accent}
            groupId={groupId}
            isLeader={!!isLeader}
            navigationDestination={null}
            onSwitchBack={exitPassiveCompanionMode}
            onOpenExternalNavigation={openExternalNavigation}
            onConfigureCustom={openCustomQuickCommand}
          />
        </View>
      )}</>;
    }
    return <>{screenLifecycle}{(
      <View style={styles.loading}>
        <Text style={styles.loadingText}>{loadError?.kind === 'offline_transport' ? t('coreData.emptySnapshot') : loadError?.kind === 'unknown' ? t('coreData.loadFailed') : groupStateError ?? t('coreData.loadFailed')}</Text>
        {refreshing ? <MotionView enter="fade"><ActivityIndicator accessibilityRole="progressbar" color={accent} /></MotionView> : null}
        <Pressable
          disabled={refreshing}
          accessibilityState={{ disabled: refreshing, busy: refreshing }}
          onPress={() => { void refresh(); }}
          accessibilityRole="button"
          accessibilityLabel={t('interaction.retry')}
          style={{ marginTop: 16, paddingHorizontal: 16, paddingVertical: 10 }}
        >
          <Text style={[styles.loadingText, { color: accent }]}>
            {t('interaction.retry')}
          </Text>
        </Pressable>
      </View>
    )}</>;
  }

  const closeOverlay = () => setOverlay(null);
  const inviteMembersSheet = (
    <SheetErrorBoundary source="invite_members_sheet" visible={overlay === 'invite'} onClose={closeOverlay}>
    <InviteMembersOverlay
      accent={accent}
      codeCopied={codeCopied}
      copyCode={copyCode}
      group={group}
      inviteBlockedForAnonymousLeader={inviteBlockedForAnonymousLeader}
      overlay={overlay}
      promptAnonymousLeaderRegistration={promptAnonymousLeaderRegistration}
      setOverlay={setOverlay}
      shareCode={shareCode}
      styles={styles}
      t={t}
    />
    </SheetErrorBoundary>
  );

  const feedbackSheet = (
    <SheetErrorBoundary source="feedback_sheet" visible={overlay === 'feedback'} onClose={closeOverlay}>
    <FeedbackSheet
      visible={overlay === 'feedback'}
      fromSettings={settingsOpen}
      onClose={closeOverlay}
    />
    </SheetErrorBoundary>
  );

  const paywallSheet = (
    <SheetErrorBoundary source="paywall_sheet" visible={paywallVisible} onClose={() => setPaywallVisible(false)}>
    <PaywallSheet
      visible={paywallVisible}
      onClose={() => setPaywallVisible(false)}
      trigger={paywallTrigger}
      showRestore={paywallShowRestore}
      onUnlockingChange={setPurchaseUnlocking}
      onEntitlementActivated={handleEntitlementActivated}
    />
    </SheetErrorBoundary>
  );

  const kmlSheet = (
    <SheetErrorBoundary source="kml_import_sheet" visible={kmlVisible} onClose={() => setKmlVisible(false)}>
    <KmlImportSheet
      visible={kmlVisible}
      onClose={() => setKmlVisible(false)}
      onDismissComplete={() => {
        const destination = kmlAfterDismiss.current;
        kmlAfterDismiss.current = null;
        if (destination === 'itinerary') {
          closeHomeAdd();
          setHomePane('itinerary');
          setHomePoolFlashKey(key => key + 1);
        } else if (destination === 'paywall') openPaywall('paywall.triggerDestinations');
      }}
      currentCount={countOpenDestinations(kmlScopedDestinations)}
      remainingQuota={kmlRemainingQuota}
      canWrite={kmlScopeId ? isMySubgroupLeader : isLeader}
      extraCredits={extraPointCredits}
      isPro={isPro}
      onImport={handleKmlImport}
      onUpgrade={() => {
        setKmlVisible(false);
        kmlAfterDismiss.current = 'paywall';
      }}
    />
    </SheetErrorBoundary>
  );

  const routeTourOverlay = (
    <GroupFeatureTourOverlay
      visible={routeTourActive && overlay === 'route'}
      title={routeTourStep ? t(routeTourStep.titleKey) : ''}
      body={routeTourStep ? t(routeTourStep.bodyKey) : ''}
      ctaLabel={
        routeTourStep
          && routeTourStep === ROUTE_REORDER_TOUR_STEPS[ROUTE_REORDER_TOUR_STEPS.length - 1]
          ? t('tour.getStarted')
          : t('tour.next')
      }
      targetRect={routeTourTargetRect}
      onNext={onRouteTourNext}
      onPrev={onRouteTourPrev}
      canGoPrev={routeTourCanGoPrev}
      reduceMotion={tourReduceMotion}
      ctaDisabled={routeTourTransitioning || routeTourCompleting}
    />
  );

  const commandSheetId = commandSheet?.id;
  const closeCommandSheet = () => setCommandSheet(current => current && current.id === commandSheetId && current.phase === 'open'
    ? { ...current, phase: 'closing' } : current);
  const finishCommandSheet = () => setCommandSheet(current => current?.id === commandSheetId ? null : current);
  const closeRouteEditor = () => {
    setRouteScrollEnabled(true);
    setRouteOverlayOpenComplete(false);
    setEditButtonActive(false);
    setOverlay(null);
    void flushRouteDraft();
  };
  const memberInboxName = members.find(member => member.userId === memberInboxActorId)?.name ?? null;
  const closeMemberInbox = () => {
    setMemberInboxSelection(null);
    if (overlay === 'coordination') setOverlay(null);
  };
  const closeArrivalTime = () => {
    setArrivalDestination(null);
    setOverlay(null);
  };
  const closeCoordinateSheet = () => {
    setCoordSheetVisible(false);
    setCoordSheetInitial(undefined);
  };

  const settingsSubSheets = settingsPresented ? <>{inviteMembersSheet}{feedbackSheet}{paywallSheet}</> : null;
  const homeAddKmlSheet = homeAdd ? <>{kmlSheet}{settingsPresented ? null : paywallSheet}</> : null;
  const paywallNested = d6Enabled && (settingsPresented || homeAdd != null || overlay === 'route');

  return <>{screenLifecycle}{(
    <>
    <View ref={commitHomeActions} style={styles.flex}>
      <View collapsable={false}>
        {sharingEnabled && (sourceHealthKind === 'interrupted' || sourceHealthKind === 'permissionDenied') && (
          <MotionView enter="drop" exit="fade" accessibilityRole="alert" style={{ paddingHorizontal: 16, paddingVertical: 8, backgroundColor: '#6b3a20' }}>
            <Text style={{ color: '#fff' }}>{t(sourceHealthKind === 'permissionDenied' ? 'map.locationPermissionDenied' : 'map.locationInterrupted')}</Text>
          </MotionView>
        )}
      </View>
      {/* Passive mode unmounts the map to free GPU/native tiles; switch-back remounts. */}
      {!inPassiveMode ? (
        <GroupMap
          active={mapFocused}
          ref={mapRef}
          cameraState={mapCameraState}
          members={members}
          showsUserLocation={Platform.OS === 'ios'}
          gathering={d6Enabled ? homeStop ?? undefined : activePoint}
          destinations={d6MapStops}
          dailyAccommodations={d6Enabled ? undefined : mapDailyAccommodations}
          stayCalloutLabel={t('stay.defaultTitle')}
          pendingPlace={pendingPlace}
          currentUserId={user?.id}
          initialCenter={mapInitialCenter ?? undefined}
          // Pulse only while journey is active with a nav target (not paused
          // selection). Spec: stop when navigation ends.
          activeDestinationId={
            journeyActive && navTarget?.id ? navTarget.id : null
          }
          completedDestinationIds={teamCompletedDestinationIds}
          // Show the planned path for everyone while journey is live (leader
          // broadcast or local follower plan). When paused, keep a light path
          // to the selected card so ETA still makes sense.
          routePoints={selfRoute?.points}
          footprints={footprintReview ? footprintReview.points ?? undefined : footprintOwner ? filteredLiveFootprints : undefined}
          footprintReplay={footprintReview != null}
          selfCoordinates={deviceCoords}
          routeColor={accent}
          // Settled detent only (not heightSV) so we don't re-render the map
          // mid-drag; top tracks measured carousel card height.
          topOverlap={d6Enabled
            ? (adaptiveLayout.wide ? adaptiveLayout.mapSafePadding.top : adaptiveLayout.topEdge + (carouselHeight || 88))
            : topPad}
          bottomOverlap={d6Enabled
            ? (adaptiveLayout.wide ? adaptiveLayout.mapSafePadding.bottom : adaptiveLayout.bottomEdge + MAP_ISLAND_HEIGHT)
            : bottomPad}
          leftOverlap={d6Enabled && adaptiveLayout.wide ? adaptiveLayout.mapSafePadding.left : undefined}
          rightOverlap={d6Enabled && adaptiveLayout.wide ? adaptiveLayout.mapSafePadding.right : undefined}
          chromeStage={chromeStage}
          chromeBottomOffset={chromeBottomOffset}
          onLongPressCoordinate={d6Enabled ? onHomeMapLongPress : handleLongPressCoordinate}
          homePresentation={homeMapPresentation}
          onRequestGoHome={goHomeCreateOrJoin}
        />
      ) : (
        <View style={[styles.flex, { backgroundColor: '#0c0e12' }]} />
      )}
      {inPassiveMode ? (
        <PassiveCompanionPanel
          model={passiveModel}
          accent={accent}
          groupId={groupId}
          isLeader={!!isLeader}
          navigationDestination={navTarget ?? activePoint ?? selectedDestination ?? null}
          onSwitchBack={exitPassiveCompanionMode}
          onOpenExternalNavigation={openExternalNavigation}
          onConfigureCustom={openCustomQuickCommand}
        />
      ) : null}

      {!d6Enabled && uiVisible && showDenseChrome && !confirmCardReady && !atFull && (
      <Animated.View
        style={[styles.teamCapsuleWrap, recenterStyle]}
        pointerEvents={atFull ? 'none' : 'box-none'}
      >
        <View style={{ alignItems: 'flex-start' }}>
          <Pressable
            style={({ pressed }) => [styles.groupPill, pressed && styles.groupPillPressed]}
            accessibilityLabel={`${group?.name ?? 'Hithera'} · ${members.length}`}
            onPress={() => {
              if (myScopeId) {
                LayoutAnimation.configureNext(LayoutAnimation.Presets.spring);
                setViewingScope(prev => prev === 'sub' ? 'main' : 'sub');
              }
            }}
          >
            <SwiftUIGlassSurface
              shape="capsule"
              style={StyleSheet.absoluteFill}
              fallbackTintColor={Platform.OS === 'android' ? glass.pill : undefined}
            />
            <Text style={styles.groupPillText} numberOfLines={1}>
              {`${group?.avatar ?? '👥'} ${group?.name ?? 'Hithera'} · ${members.length}`}
            </Text>
          </Pressable>
        </View>
      </Animated.View>
      )}

      {!d6Enabled && uiVisible && showDenseChrome && !confirmCardReady && recenterVisible && (
      <Animated.View
        style={[styles.recenter, recenterStyle]}
        pointerEvents={atFull ? 'none' : 'auto'}
      >
        <MapRecenterControl
          onFitAll={fitAllMembers}
          onLocate={locateMe}
          fitAllLabel={t('map.fitAllA11y')}
          locateLabel={t('map.locateA11y')}
          style={styles.recenterCapsule}
        />
      </Animated.View>
      )}

      {d6Enabled && showDenseChrome ? <D6HomeChrome
            zh={zh}
            pane={homePane}
            onPaneChange={focusHomePane}
            stop={homeStop ?? null}
            phase={homePhase}
            canLead={canEditItinerary}
            travelMode={travelMode}
            distance={effectiveNavigationActive ? personalDistanceM ?? d6HomeDistance : d6HomeDistance}
            eta={effectiveNavigationActive ? personalEtaSeconds ?? d6HomeEta : d6HomeEta}
            arrived={homeArrived}
            total={homeEligible.length}
            memberFaces={homeMemberFaces}
            anyArrived={homeAnyArrived}
            asked={Boolean(homeStop && homeAsked === homeStop.id)}
            busy={journeyBusy || homeStopBusy || Boolean(requestingStartDestId)}
            progress={personalProgressRatio}
            reduceMotion={tourReduceMotion}
            lowPowerMode={powerState.lowPowerMode}
            thermalState={powerState.thermalState}
            displayFont={d6DisplayFont}
            marqueeEnabled={gatherCardTitleMarquee}
            marqueeSpeed={gatherCardMarqueeSpeed}
            selfEmoji={homeSelf.emoji}
            selfColor={homeSelf.color ?? '#F3C443'}
            statusColor={homeStatusColor}
            teamEmoji={group ? (group.avatar ?? avatarForGroup(group.id)) : '👥'}
            teamColor={group ? (group.avatarColor ?? avatarColorForGroup(group.id)) : accent}
            suspended={Boolean(homeDetailSheet && !homeDetailSheet.dismissal) || Boolean(homeAdd && homeAdd.dismissal !== 'close')}
            commandsPresented={commandSheet?.phase === 'open'}
            celebration={homeCelebration}
            onAction={homeActions.journey}
            onStop={homeActions.endJourney}
            onProfile={homeActions.profile}
            onCommands={homeActions.commands}
            onFit={fitAllMembers}
            onLocate={locateMe}
            onTopHeight={setCarouselHeight}
            error={homeDetail || overlay ? null : homeError}
            footer={homeFooter}
            floatingActions={homeSelectionActions}
            headerOverride={footprintReviewCard}
            itinerary={<D6RoutePane
              accent={accent}
              displayFont={d6DisplayFont}
              destinations={allScopedDestinations}
              dailyAccommodations={myScopeId ? EMPTY_DAILY_ACCOMMODATIONS : dailyAccommodations}
              departureDate={homeDeparture}
              tripDays={homeTripDays}
              selectedDay={homeSelectedDay}
              onSelectDay={selectHomeDay}
              activeDestinationId={homeStop?.id}
              canEdit={canEditItinerary}
              canEditDates={canEditHomeTrip}
              dayColors={dayColors}
              onDayColor={setDayColor}
              suggestions={canEditItinerary ? homeSuggestions : EMPTY_HOME_SUGGESTIONS}
              onSuggestion={homeActions.suggestion}
              onOpenStop={homeActions.openStop}
              onReviewStop={homeActions.reviewStop}
              onAdd={homeActions.add}
              onCompleteEarly={canEditItinerary && homePhase === 'going' && homeStop ? homeActions.completeEarly : undefined}
              onManageArrivals={canEditItinerary && destinations.length > 0 ? homeActions.manageArrivals : undefined}
              onImport={homeActions.importKml}
              onReorder={homeActions.reorder}
              onDelete={homeActions.remove}
              onTripDetails={homeActions.tripDetails}
              onAccommodation={homeActions.accommodation}
              onSelectionChange={setHomeSelection}
              flashId={homeFlashId}
              poolFlashKey={homePoolFlashKey}
              error={homeDetail ? null : homeError}
              legacyContent={homeLegacyContent}
            />}
            team={<D6MembersPane
                selfSample={selfSample}
                locationWarning={!sharingEnabled ? t('map.locationSharingStopped') : sourceHealthKind === 'permissionDenied'
                  ? t('map.locationNotStarted') : sourceHealthKind === 'interrupted' ? t('map.locationInterrupted')
                    : !deviceCoords ? t('locationUpdate.missing') : null}
                onLocationRecovery={homeActions.locationRecovery}
                accent={accent}
                onAccent="#fff"
                group={group}
                isNewTeam={members.length === 1 && isLeader}
                displayFont={d6DisplayFont}
                flock={flock}
                myUserId={user?.id}
                myStatusKind={myStatusKind}
                sharingEnabled={sharingEnabled}
                statusMenuItems={statusMenuItems}
                applyPresenceMacroKind={homeActions.applyPresence}
                onEnableSharing={homeActions.enableSharing}
                onTemporarilyLeave={homeActions.temporarilyLeave}
                mySubgroupId={mySubgroupId}
                subgroups={subgroups}
                pendingInvites={pendingInvites}
                sentInvites={sentInvites}
                coordination={teamCoordination}
                onOpenTeamSettings={homeActions.teamSettings}
                onInviteTeam={homeActions.inviteTeam}
                onAcceptInvite={homeActions.acceptInvite}
                onDeclineInvite={homeActions.declineInvite}
                onInviteToSubgroup={homeActions.inviteToSubgroup}
                onLeaveSubgroup={homeActions.leaveSubgroup}
                onStartSplit={homeActions.startSplit}
                selectedMemberIds={homeSplit}
                onToggleMember={homeActions.toggleMember}
                onLocateMember={homeActions.locateMember}
                onKickMember={isLeader ? homeActions.kickMember : undefined}
                memberInbox={memberInbox.byMember}
                onOpenMemberInbox={homeActions.openMemberInbox}
              />}
          /> : null}
      {d6Enabled && mapFocused && showDenseChrome ? (
        <>
          {homeAdd ? <SheetErrorBoundary key={homeAdd.id} source="d6_add_place" visible={!settingsPresented && !homeAdd.dismissal}
            onClose={closeHomeAdd} onDismiss={finishHomeAddDismiss}><D6AddPlace
            zh={zh}
            session={homeAdd}
            place={pendingPlace}
            title={pendingPlaceTitle}
            favoritePlaces={favoritePlaces}
            biasRegion={biasRegion}
            departureDate={homeDeparture}
            tripDays={homeTripDays}
            color={homeColor(homeAdd.day)}
            stops={homeDayStops}
            canEdit={canEditItinerary}
            canSetStay={canEditHomeTrip}
            quota={homeQuotaBlocked}
            favorite={pendingIsFavorite}
            favoriteBusy={favoriteBusy}
            busy={confirmPlaceBusy}
            sheetVisible={!settingsPresented && !homeAdd.dismissal}
            onSheetDismiss={finishHomeAddDismiss}
            nestedSheets={homeAddKmlSheet}
            error={homeError}
            onClose={closeHomeAdd}
            onCenter={stageHomeCenter}
            onPick={stageHomePlace}
            onClearPlace={dismissConfirmCard}
            onVisibleBand={changeHomeAddBand}
            onTitle={setPendingPlaceTitle}
            onDay={day => homeAddFlow.update(current => current.day === day ? current : { ...current, day, placement: { kind: 'last' } })}
            onPlacement={placement => homeAddFlow.update(current => ({ ...current, placement }))}
            onStay={stay => homeAddFlow.update(current => ({ ...current, stay }))}
            onEmoji={emoji => homeAddFlow.update(current => ({ ...current, emoji }))}
            onFavorite={() => void togglePendingFavorite()}
            onImport={() => openKmlImportForScope(myScopeId)}
            onCommit={() => void commitHomePlace()}
          /></SheetErrorBoundary> : null}
          {homeDetailLive && !homeAdd ? <SheetErrorBoundary source="d6_stop_card" visible={!homeDetailSheet?.dismissal}
            onClose={closeHomeDetail} onDismiss={finishHomeDetailDismiss}><D6StopCard
            visible={!homeDetailSheet?.dismissal}
            onDismiss={finishHomeDetailDismiss}
            stop={homeDetailLive}
            zh={zh}
            color={homeColor(homeDetailLive.day)}
            departureDate={homeDeparture}
            current={homeStop?.id === homeDetailLive.id}
            canEdit={canEditItinerary}
            canSetStay={canEditHomeTrip && homeDetailLive.day != null && !homeDetailLive.closedAt}
            stays={Boolean(homeDaily || homeDetailLive.kind === 'accommodation')}
            busy={homeStopBusy}
            displayFont={d6DisplayFont}
            edit={homeStopEditor}
            onEdit={edit => { setHomeStopEditor(edit); arrivalRadiusPreview.set(undefined); }}
            radius={homeRadii[homeDetailLive.id] ?? 50}
            radiusOverride={homeRadii[homeDetailLive.id]}
            radiusPreview={arrivalRadiusPreview}
            onRadius={onHomeStopRadius}
            travelMode={homeTravel.selectedMode}
            modeEtas={homeTravel.etaByMode}
            onMode={mode => { setTravelMode(mode); setHomeStopEditor(null); }}
            error={homeError}
            onTime={(value, reminder) => changeHomeStop(async () => {
              if (!groupId || !canEditItinerary) return false;
              await setDestinationMeetTime(homeDetailLive.id, value?.toISOString() ?? null, value ? reminder : null, groupId);
              await syncFromDatabase();
            }, 'editor')}
            onIcon={emoji => changeHomeStop(async () => {
              if (!groupId || !canEditItinerary) return false;
              await updateDestinationEmojiColor(groupId, homeDetailLive.id, { emoji });
              await syncFromDatabase();
            }, 'editor')}
            onStay={next => changeHomeStop(async () => {
              if (!next) {
                const regular = await unsetD6Accommodation(homeDetailLive, homeDaily);
                if (!regular) return false;
                if (mapMountedRef.current) {
                  setHomeDetailSheet(detail => detail?.stop.id === homeDetailLive.id ? { ...detail, stop: regular } : detail);
                }
                return true;
              }
              if (homeDetailLive.day == null) return false;
              const saved = await assignD6Accommodation(homeDetailLive.day, { title: homeDetailLive.title, address: homeDetailLive.address,
                coordinates: homeDetailLive.coordinates, sourceDestinationId: homeDetailLive.id });
              if (saved && mapMountedRef.current) setHomeStopEditor(null);
              return saved;
            })}
            onClose={closeHomeDetail}
            onMaps={() => {
              const { latitude, longitude } = homeDetailLive.coordinates;
              const mode = travelMode === 'transit' ? 'r' : travelMode === 'drive' ? 'd' : 'w';
              void Linking.openURL(`https://maps.apple.com/?daddr=${latitude},${longitude}&dirflg=${mode}`).catch(() => openExternalNavigation(homeDetailLive));
            }}
            onDelete={() => void changeHomeStop(async () => {
              const deleted = homeDaily
                ? await mutateD6Accommodation(homeDaily, 'delete')
                : await deleteD6Destinations([homeDetailLive.id]);
              if (deleted && mapMountedRef.current) {
                setHomeDay(homeDetailLive.day ?? homeSelectedDay);
                setHomePane('itinerary');
              }
              return deleted;
            }, 'card')}
            onHistory={homeDetailLive.closedAt ? () => dismissHomeDetail({ kind: 'arrival', stop: homeDetailLive }) : undefined}
          /></SheetErrorBoundary> : null}
        </>
      ) : null}

      {commandSheet ? <SheetErrorBoundary key={commandSheet.id} source="d6_commands_sheet" visible={commandSheet.phase === 'open'}
        onClose={closeCommandSheet} onDismiss={finishCommandSheet}>
        <D6CommandsSheet
          open={commandSheet.phase === 'open'}
          groupId={commandSheet.groupId}
          isLeader={isLeader}
          requestStartDestinationId={homeStop?.id}
          onCommandSent={setHomeCommand}
          onClose={closeCommandSheet}
          onDismiss={finishCommandSheet}
        />
      </SheetErrorBoundary> : null}

      {!d6Enabled ? <AddPlaceConfirmCard
        accent={accent}
        addPlaceTourStep={addPlaceTourStep}
        confirmCardReady={confirmCardReady}
        confirmCardStyle={confirmCardStyle}
        confirmKeyboardHeight={confirmKeyboardHeight}
        confirmPlaceBusy={confirmPlaceBusy}
        confirmPlaceBusyRef={confirmPlaceBusyRef}
        dismissConfirmCard={dismissConfirmCard}
        favoriteBusy={favoriteBusy}
        fromCoords={fromCoords}
        handlePickDestination={handlePickDestination}
        insets={insets}
        mapRef={mapRef}
        obliqueLocate={obliqueLocate}
        pendingIsFavorite={pendingIsFavorite}
        pendingPlace={pendingPlace}
        pendingPlaceTitle={pendingPlaceTitle}
        setConfirmPlaceBusy={setConfirmPlaceBusy}
        setPendingPlaceTitle={setPendingPlaceTitle}
        setTourTargetRef={setTourTargetRef}
        styles={styles}
        t={t}
        togglePendingFavorite={togglePendingFavorite}
        user={user}
      /> : null}

      <GroupFeatureTourOverlay
        visible={
          !d6Enabled && addPlaceTourStep != null
          && pendingPlace != null
          && ADD_PLACE_TOUR_STEPS[addPlaceTourStep] != null
        }
        title={
          addPlaceTourStep != null && ADD_PLACE_TOUR_STEPS[addPlaceTourStep]
            ? t(ADD_PLACE_TOUR_STEPS[addPlaceTourStep].titleKey)
            : ''
        }
        body={
          addPlaceTourStep != null && ADD_PLACE_TOUR_STEPS[addPlaceTourStep]
            ? t(ADD_PLACE_TOUR_STEPS[addPlaceTourStep].bodyKey)
            : ''
        }
        ctaLabel={
          addPlaceTourStep != null
          && addPlaceTourStep >= ADD_PLACE_TOUR_STEPS.length - 1
            ? t('tour.getStarted')
            : t('tour.next')
        }
        targetRect={addPlaceTourTargetRect}
        ctaDisabled={addPlaceTourTransitioning}
        onNext={() => {
          if (addPlaceTourStep == null || addPlaceTourTransitioning) return;
          const next = addPlaceTourStep + 1;
          if (next >= ADD_PLACE_TOUR_STEPS.length) {
            setAddPlaceTourStep(null);
            setAddPlaceTourTargetRect(null);
            setAddPlaceTourTransitioning(false);
            setAddPlaceTourLocalDone(true);
            // Final-step-only persistence (pending retry if account write fails).
            void completeAddPlaceTour({
              accountId: user?.id,
              existingPreferences: user?.preferences ?? null,
            });
            return;
          }
          setAddPlaceTourTargetRect(null);
          setAddPlaceTourStep(next);
        }}
        canGoPrev={addPlaceTourStep != null && addPlaceTourStep > 0}
        onPrev={() => {
          if (addPlaceTourStep == null || addPlaceTourStep <= 0 || addPlaceTourTransitioning) return;
          setAddPlaceTourTargetRect(null);
          setAddPlaceTourStep(addPlaceTourStep - 1);
        }}
        reduceMotion={tourReduceMotion}
      />

      {/* Gathering-point carousel — above locate/group capsules; sheet wrapper
          zIndex is higher so the sheet covers cards on overlap. */}
      {!d6Enabled ? <GatheringCarousel
        accent={accent}
        activeDestinationArrivals={activeDestinationArrivals}
        activePoint={activePoint}
        appState={appState}
        arrivalCelebrateDestId={arrivalCelebrateDestId}
        arrivalExitRecords={arrivalExitRecords}
        atFull={atFull}
        canEditItinerary={canEditItinerary}
        carouselRef={carouselRef}
        colors={colors}
        destinationIds={destinationIds}
        destinations={destinations}
        fontBucket={fontBucket}
        fromCoords={fromCoords}
        gatherCardMarqueeSpeed={gatherCardMarqueeSpeed}
        gatherCardRadius={gatherCardRadius}
        gatherCardTitleMarquee={gatherCardTitleMarquee}
        handleMomentumEnd={handleMomentumEnd}
        handleScrollBeginDrag={handleScrollBeginDrag}
        insets={insets}
        isCardExpanded={isCardExpanded}
        isLeader={isLeader}
        journeyActive={journeyActive}
        journeyBusy={journeyBusy}
        localActionError={localActionError}
        mapFocused={mapFocused}
        meetRedMin={meetRedMin}
        members={members}
        myCompletedDestinationIds={myCompletedDestinationIds}
        myScopeId={myScopeId}
        narrowScreen={narrowScreen}
        navTarget={navTarget}
        navTargetId={navTargetId}
        openExternalNavigation={openExternalNavigation}
        openMeetTimePicker={openMeetTimePicker}
        pendingLeaderTargetId={pendingLeaderTargetId}
        personalDistanceM={personalDistanceM}
        personalEtaSeconds={personalEtaSeconds}
        powerState={powerState}
        promptCompleteAfterArrival={promptCompleteAfterArrival}
        registerCardActivity={registerCardActivity}
        requestLeaderStart={requestLeaderStart}
        requestTeamEnd={requestTeamEnd}
        requestingStartDestId={requestingStartDestId}
        routeDepartureDate={routeDepartureDate}
        selectedIndex={selectedIndex}
        selfRoute={selfRoute}
        navigationRouteStatus={mapRoutesEnabled && !selfRoute
          ? !sharingEnabled ? 'nav.waitingForLocationSharing'
            : navigationRouteOrigin ? 'nav.waitingForDirections' : 'nav.waitingForLocation'
          : null}
        sessionEligibleMembers={sessionEligibleMembers}
        setArrivalDestination={setArrivalDestination}
        setCarouselHeight={setCarouselHeight}
        setOverlay={setOverlay}
        setTourTargetRef={setTourTargetRef}
        setTravelMode={setTravelMode}
        navigationSessionId={currentArrivalNavigationSessionId}
        sharedTargetId={sharedTargetId}
        showDenseChrome={showDenseChrome}
        startNavigation={startNavigation}
        styles={styles}
        t={t}
        toggleGatheringCard={toggleGatheringCard}
        tourReduceMotion={tourReduceMotion}
        travelMode={travelMode}
        uiVisible={uiVisible}
        user={user}
        windowWidth={windowWidth}
      /> : null}

      {/* Straggler alerts fire as a native OS notification (see the effect
          above) — no in-app banner, so they don't cover the map. */}
      {/* The pull-up sheet — hidden while the add-gather-point confirm card
          owns the screen (search bar + recenter capsule disappear).
          Wrapper zIndex must beat carousel (58): child BottomSheet zIndex alone
          cannot win against a sibling with higher zIndex.
          OTA-07: also hidden in passive companion presentation. */}
      {!d6Enabled ? <Animated.View
        style={[
          StyleSheet.absoluteFill,
          styles.sheetLayer,
          (confirmCardReady || !showDenseChrome) && styles.sheetHidden,
        ]}
        pointerEvents={confirmCardReady || !showDenseChrome ? 'none' : 'box-none'}
      >
      <BottomSheet
        testID="map-bottom-sheet"
        height={heightSV}
        detents={detents}
        index={detent}
        onIndexChange={handleSheetIndexChange}
        bottomInset={insets.bottom}
        compactGrabberSpacing
        hideHeaderOnScroll
        onHeaderHeight={(h) => {
          // Ignore 1–2px jitter so detents don't thrash and reverse mid-spring.
          setSheetHeaderH((prev) => (Math.abs(prev - h) > 2 ? h : prev));
        }}
        header={sheetHeader}
      >
        {sheetExposed && showDenseChrome && !confirmCardReady && sheetChildren}
      </BottomSheet>
      </Animated.View> : null}

      <SheetErrorBoundary source="route_editor_sheet" visible={overlay === 'route'} onClose={closeRouteEditor}>
      <RouteEditorSheet
        accent={accent}
        canEditItinerary={canEditItinerary}
        dailyAccommodations={dailyAccommodations}
        dark={dark}
        destinations={destinations}
        favoritePlaces={favoritePlaces}
        flushRouteDraft={flushRouteDraft}
        groupId={groupId}
        handleDelete={handleDelete}
        handleDeleteMany={handleDeleteMany}
        handleReorder={handleReorder}
        handleRouteDragAutoScroll={handleRouteDragAutoScroll}
        handleUpdateEmojiColor={handleUpdateEmojiColor}
        handleUpdateTripDetails={handleUpdateTripDetails}
        localActionError={localActionError}
        navTargetId={navTargetId}
        openForRouteEditor={openForRouteEditor}
        openKmlImportForScope={openKmlImportForScope}
        overlay={overlay}
        routeDepartureDate={routeDepartureDate}
        routeDraft={routeDraft}
        routeDragPreview={d6Enabled ? <>{routeDragPreview}{routeTourOverlay}</> : routeDragPreview}
        presentedContent={d6Enabled && overlay === 'route' ? <>{kmlSheet}{paywallSheet}</> : undefined}
        routeEditorScopeId={routeEditorScopeId}
        routeEditorServerDestinations={routeEditorServerDestinations}
        routeInteractionMode={routeInteractionMode}
        routeScrollEnabled={routeScrollEnabled}
        routeScrollRef={routeScrollRef}
        routeScrollViewportHeightRef={routeScrollViewportHeightRef}
        routeScrollYRef={routeScrollYRef}
        routeSelectedIds={routeSelectedIds}
        routeTripDays={routeTripDays}
        setEditButtonActive={setEditButtonActive}
        setFavoritePlaces={setFavoritePlaces}
        setOverlay={setOverlay}
        setRouteDragPreview={setRouteDragPreview}
        setRouteInteractionMode={setRouteInteractionMode}
        setRouteOverlayOpenComplete={setRouteOverlayOpenComplete}
        setRouteScrollEnabled={setRouteScrollEnabled}
        setRouteSelectedIds={setRouteSelectedIds}
        setTourTargetRef={setTourTargetRef}
        styles={styles}
        t={t}
        user={user}
      />
      </SheetErrorBoundary>

      <SheetErrorBoundary source="settings" visible={settingsOpen} onClose={closeSettings} onDismiss={handleSettingsDismissComplete}>
      <SettingsOverlay
        {...(d6Enabled ? {
          initialPage: homeSettingsPage,
          liveActivitySettings: { enabled: liveActivityEnabled, unlocked: liveActivityUnlocked, unavailable: liveActivityStartState === 'unavailable', onChange: handleToolsLiveActivityChange },
          memberCount: members.length,
          profileStatusColor: homeStatusColor,
          refresh: () => { void refresh(); },
          inviteBlockedForAnonymousLeader,
          onShareGroup: () => setOverlay('invite'),
          onCreateCoordination: coordination.createRequest,
          onCoordinationCreated: () => { setSettingsOpen(false); focusHomePane('team'); },
          onConfirmEnd: () => confirmLeave('end'),
          onSwitchTeam: info => {
            setMembership({ group: info.group, role: info.role });
            navigation.replace('Map', { groupId: info.group.id });
          },
          onCreateTeam: () => openAfterSettings('create'),
          onJoinTeam: () => openAfterSettings('join'),
          nestedSheets: settingsSubSheets,
          nestedSheetOpen: overlay === 'invite' || overlay === 'feedback' || paywallVisible,
          renderStore: (presentation, onRequireRegistration) => !STORE_ENABLED ? null : <SectionErrorBoundary source="store_pane"
            presentFallback={presentation === 'hidden' ? () => null : undefined}><StorePane
            presentation={presentation}
            groupId={groupId}
            groupName={group?.name ?? null}
            isAnonymous={!!isAnonymous}
            personalPremiumActive={premiumProjection.personalPremiumActive}
            accent={accent}
            t={t}
            onRequireRegistration={onRequireRegistration}
            onEntitlementChanged={() => { void refreshStoreEntitlements(); }}
            onOpenSubscribe={() => openPaywall(undefined, { showRestore: false })}
          /></SectionErrorBoundary>,
        } satisfies Partial<React.ComponentProps<typeof SettingsOverlay>> : {})}
        visible={settingsOpen}
        onClose={closeSettings}
        onArchiveAllForTest={archiveAllForTest}
        onOpenFeedback={openFeedback}
        onConfirmResetPrefs={confirmResetPrefs}
        onConfirmLeave={() => confirmLeave(d6Enabled ? 'leave' : 'legacy')}
        onConfirmSignOut={confirmSignOut}
        onOpenPaywall={openPaywallCb}
        onDismissComplete={handleSettingsDismissComplete}
        onAccountDeleted={() => {
          navigation.reset({ index: 0, routes: [{ name: 'RoleSelect' }] });
        }}
        group={group}
        isLeader={isLeader}
        onUpdateGroupAvatar={async (avatar, avatarColor) => {
          if (!groupId) return;
          await updateGroupAvatar(groupId, avatar, avatarColor);
          await refresh();
        }}
        onGoHome={() => {
          if (d6Enabled) openAfterSettings('home');
          else {
            setSettingsOpen(false);
            goHomeCreateOrJoin();
          }
        }}
        styles={styles}
      />
      </SheetErrorBoundary>

      {settingsPresented && d6Enabled ? null : inviteMembersSheet}

      <SheetErrorBoundary source="member_inbox_sheet" visible={memberInboxName !== null || overlay === 'coordination'}
        onClose={closeMemberInbox}>
      <MemberInboxSheet
        accent={accent}
        name={memberInboxName}
        entries={memberInbox.byMember.get(memberInboxActorId ?? '')?.entries ?? []}
        coordination={coordination}
        isLeader={isLeader}
        manageCoordination={overlay === 'coordination'}
        busy={resolvingGatherRequestId !== null}
        onResolve={handleMemberInboxRequest}
        onClose={closeMemberInbox}
        styles={styles}
        subgroups={subgroups}
        t={t}
      />
      </SheetErrorBoundary>

      <OverlaySheet
        visible={!d6Enabled && overlay === 'commands'}
        onClose={() => setOverlay(null)}
        title={t('map.cmdTitle')}
        accent={accent}
        doneLabel={t('map.done')}
        edgeToEdge
      >
        <ScrollView contentContainerStyle={styles.overlayBody}>
          {groupId ? (
            <QuickCommandsCard
              groupId={groupId}
              isLeader={!!isLeader}
              colors={dark}
              onConfigureCustom={openCustomQuickCommand}
              variant="full"
            />
          ) : null}
        </ScrollView>
      </OverlaySheet>

      <View
        pointerEvents="box-none"
        style={[StyleSheet.absoluteFill, styles.settingsChildLayer]}
      >
      <SheetErrorBoundary source="account_sheet" visible={overlay === 'account'} onClose={closeOverlay}>
      <AccountSheet
        visible={overlay === 'account'}
        onClose={closeOverlay}
        accent={accent}
        onAccountDeleted={() => {
          navigation.reset({ index: 0, routes: [{ name: 'RoleSelect' }] });
        }}
      />
      </SheetErrorBoundary>
      </View>

      <SheetErrorBoundary source="profile_sheet" visible={overlay === 'profile'} onClose={closeOverlay}>
      <ProfileOverlay
        visible={overlay === 'profile'}
        onClose={closeOverlay}
        refresh={refresh}
        styles={styles}
      />
      </SheetErrorBoundary>

      <SheetErrorBoundary source="arrival_manage_sheet" visible={overlay === 'arrivalManage'} onClose={closeOverlay}>
      <ArrivalManageSheet
        accent={accent}
        allScopedDestinations={allScopedDestinations}
        destinationArrivals={destinationArrivals}
        handleArrival={handleArrival}
        isLeader={isLeader}
        members={members}
        overlay={overlay}
        setOverlay={setOverlay}
        styles={styles}
        t={t}
      />
      </SheetErrorBoundary>

      <SheetErrorBoundary source="arrival_time_sheet" visible={overlay === 'arrival'} onClose={closeArrivalTime}>
      <ArrivalTimeSheet
        accent={accent}
        activeDestinationArrivals={activeDestinationArrivals}
        arrivalDestination={arrivalDestination}
        handleArrival={handleArrival}
        isLeader={isLeader}
        members={members}
        overlay={overlay}
        setArrivalDestination={setArrivalDestination}
        setOverlay={setOverlay}
        styles={styles}
        t={t}
      />
      </SheetErrorBoundary>

      <SheetErrorBoundary source="history_sheet" visible={overlay === 'history'} onClose={closeOverlay}>
      <HistorySheet
        accent={accent}
        handleDeleteHistory={handleDeleteHistory}
        historyGroups={historyGroups}
        isLeader={isLeader}
        overlay={overlay}
        setOverlay={setOverlay}
        styles={styles}
        t={t}
        user={user}
      />
      </SheetErrorBoundary>

      {settingsPresented && d6Enabled ? null : (
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.settingsChildLayer]}>
          {feedbackSheet}
        </View>
      )}

      <SheetErrorBoundary source="custom_quick_command_sheet" visible={overlay === 'custom'} onClose={closeOverlay}>
      <CustomQuickCommandSheet
        visible={overlay === 'custom'}
        slot={customSlot}
        onClose={closeOverlay}
      />
      </SheetErrorBoundary>

      <SheetErrorBoundary source="invite_teammate_sheet" visible={inviteSheetOpen} onClose={() => setInviteSheetOpen(false)}>
      <InviteTeammateSheet
        accent={accent}
        handleInvite={handleInvite}
        invitable={invitable}
        inviteSheetOpen={inviteSheetOpen}
        mySubgroupId={mySubgroupId}
        setInviteSheetOpen={setInviteSheetOpen}
        styles={styles}
        t={t}
      />
      </SheetErrorBoundary>

      <DestinationSearch
        visible={!d6Enabled && searchVisible}
        onClose={closeSearch}
        onOpenCoordinates={openCoordinateDestination}
        biasRegion={biasRegion}
        // Don't persist on pick — stage the place for the bottom confirm card
        // (Add / Cancel). Resolves immediately so the search sheet closes.
        onPick={handleSearchPick}
      />

      {!paywallNested ? (
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.settingsChildLayer]}>
          {paywallSheet}
        </View>
      ) : null}
      {purchaseUnlocking ? (
        <MotionView
          enter="fade"
          exit="fade"
          style={[styles.loading, StyleSheet.absoluteFill, { zIndex: 200 }]}
          pointerEvents="auto"
          testID="purchase-unlock-loading"
        >
          <WaveLoading color={accent} size="large" />
          <Text style={styles.loadingText}>{t('map.loading')}</Text>
        </MotionView>
      ) : null}

      {homeAdd || (overlay === 'route' && d6Enabled) ? null : kmlSheet}

      <SheetErrorBoundary source="coordinate_destination_sheet" visible={coordSheetVisible} onClose={closeCoordinateSheet}>
      <CoordinateDestinationSheet
        visible={coordSheetVisible}
        initialCoordinates={coordSheetInitial}
        onClose={closeCoordinateSheet}
        onSubmit={handleCoordinateDestination}
      />
      </SheetErrorBoundary>

      <SheetErrorBoundary source="meet_time_sheet" visible={!!meetTimeEditor} onClose={() => setMeetTimeEditor(null)}>
      <MeetTimeSheet
        accent={accent}
        meetTimeEditor={meetTimeEditor}
        destinationTitle={meetTimeEditor ? destinations.find((d) => d.id === meetTimeEditor.id)?.title : undefined}
        openAndroidMeetDate={openAndroidMeetDate}
        persistMeetTime={persistMeetTime}
        setMeetTimeEditor={setMeetTimeEditor}
        styles={styles}
        t={t}
      />
      </SheetErrorBoundary>

      {!d6Enabled ? routeTourOverlay : null}

      <GroupFeatureTourOverlay
        visible={!d6Enabled && tourActive}
        title={
          tourStep && !tourStep.final
            ? t(tourStep.titleKey)
            : ''
        }
        body={
          tourStep
            ? t(typeof tourStep.bodyKey === 'string'
                ? tourStep.bodyKey
                : tourStep.bodyKey[isLeader ? 'leader' : 'member'])
            : ''
        }
        ctaLabel={
          tourStep?.final ? t('tour.getStarted') : t('tour.next')
        }
        targetRect={tourTargetRect}
        placementRect={tourPlacementRect}
        targetKind={holeKindForTarget(tourStep?.target)}
        onNext={onTourNext}
        onPrev={onTourPrev}
        canGoPrev={tourCanGoPrev}
        reduceMotion={tourReduceMotion}
        ctaDisabled={tourTransitioning || tourCompleting}
      />
    </View>
    </>
  )}</>;
}

const EMPTY_HOME_RADII: Readonly<Record<string, number>> = {};

const d6MapStyles = StyleSheet.create({
  footer: { flexDirection: 'row', alignItems: 'stretch', gap: 10, marginTop: 'auto', marginBottom: MAP_ISLAND_BOTTOM_INSET },
  footerButton: { ...d6ChromeStyles.softButton, flex: 1, height: MAP_ISLAND_ACTION_HEIGHT, minHeight: MAP_ISLAND_ACTION_HEIGHT },
  delete: { backgroundColor: '#E5484D' },
  selectionActions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  selectionGroup: { flex: 1, flexDirection: 'row', gap: 10 },
  selectionCancel: { width: MAP_ISLAND_ACTION_HEIGHT, height: MAP_ISLAND_ACTION_HEIGHT, borderRadius: MAP_ISLAND_ACTION_HEIGHT / 2,
    alignItems: 'center', justifyContent: 'center', backgroundColor: D6_SURFACE_SOLID_COLOR },
  selectionPill: { flex: 1, height: MAP_ISLAND_ACTION_HEIGHT, borderRadius: MAP_ISLAND_ACTION_HEIGHT / 2, paddingHorizontal: 12,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  selectionSoft: { backgroundColor: D6_SURFACE_SOLID_COLOR },
  selectionDisabled: { opacity: 0.45 },
  secondary: { marginTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderColor: '#ffffff28', paddingTop: 4 },
});

function MapLocationPermissionNotice({ t }: { t: ReturnType<typeof useTranslation>['t'] }) {
  useMountEffect(() => { Alert.alert(t('location.permissionTitle'), t('map.locationNotStarted'), [
    { text: t('common.cancel'), style: 'cancel' }, { text: t('location.openSettings'), onPress: () => { void Linking.openSettings(); } },
  ]); });
  return null;
}

function MapLiveActivityNotice({ t }: { t: ReturnType<typeof useTranslation>['t'] }) {
  useMountEffect(() => { Alert.alert(t('settings.liveActivity'), t('settings.liveActivityUnavailable'), [
    { text: t('common.cancel'), style: 'cancel' }, { text: t('location.openSettings'), onPress: () => { void Linking.openSettings(); } },
  ]); });
  return null;
}
