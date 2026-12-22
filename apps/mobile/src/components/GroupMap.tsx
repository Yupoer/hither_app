import { APP_TEXT_SIZE } from '../theme/typeScale';
import { MAP_ISLAND_HEIGHT } from './mapSheetChrome';
import { useMemberMarkerMotion } from './useMemberMarkerMotion';
import { useMountEffect } from '../hooks/useMountEffect';
import React, {
  Component,
  forwardRef,
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import {
  AccessibilityInfo,
  AppState,
  Animated as RNAnimated,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { AppText as Text } from './AppText';
import Pressable from './MotionPressable';
import { Ionicons } from '@expo/vector-icons';
import MapView, { Circle, Marker, Polyline, type Camera, type Region } from 'react-native-maps';
import type { Coordinates, Destination, MemberLocation } from '../types';
import { displayMemberAvatar } from '../constants/avatars';
import { usePreferences, useTheme } from '../state/PreferencesContext';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { memberColor } from '../glass';
import type { Palette } from '../theme';
import { HitherText } from './HitherText';
import {
  DEFAULT_LATITUDE_DELTA,
  LOCATE_ALTITUDE,
  LOCATE_ZOOM,
  initialRegionFor,
  cameraCenterForScreenOffset,
  cameraCenterForTarget,
  cameraScaleRatio,
  latOffsetForVisibleBand,
  visibleBandCenterY,
  type VisibleBand,
} from './mapCameraMath';
import { logError, logEvent } from '../utils/activityLog';
import { useTranslation } from '../i18n';
import {
  MAP_CAMERA_SCALE_UNIT,
  platformizedMapLifecycle,
  platformizedMapViewProps,
} from '../native/maps';
import { defaultMapTransitProps } from '../native/mapTransitDefaults';
import { getRuntimePowerState, subscribeRuntimePowerState, optionalVisualsAllowed } from '../state/runtimePowerState';
import { useForegroundUi, useVisibleUi, isVisibleUi } from '../state/foregroundUi';
import { energyObservability } from '../state/energyObservability';
import {
  displayRoutePoints,
  routeMetersPerPixel,
  routeToleranceMeters,
  routeViewportFromRegion,
  type RouteViewport,
} from '../utils/routeLod';
import { advanceRouteToCoordinate, nearestRouteSegmentIndex } from '../utils/advanceRouteToCoordinate';
import { distanceMeters } from '../utils/geo';
import {
  gatherCardHorizontalInset,
  mapKitChromeLayout,
  type MapChromeStage,
} from '../utils/mapChromeLayout';
import {
  pulsePeakScale,
  reduceMotionEmphasisScale,
  shouldPulseDestination,
  TARGET_PULSE_DURATION_MS,
  TARGET_PULSE_INTERVAL_MS,
} from '../utils/targetMarkerPulse';
import {
  destinationMarkerColor,
  destinationMarkerEmoji,
  getColorForDay,
  stayMarkerDescription,
  STAY_MARKER_EMOJI,
} from '../utils/destinationMarkerChrome';
import { mergeMapMarkers } from '../utils/mapMarkerMerge';
import { useArrivalRadiusPreview, type ArrivalRadiusPreview } from './arrivalRadiusPreview';
import { computeAdaptiveLayout } from '../utils/adaptiveLayout';

export {
  DEFAULT_LATITUDE_DELTA,
  LOCATE_ALTITUDE,
  LOCATE_ZOOM,
  PLACE_ALTITUDE,
  PLACE_ZOOM,
  latOffsetForVisibleBand,
} from './mapCameraMath';

/** Session-scoped Android map mount counter (theme remount increments). Not Google billing Map Loads. */
let androidMapMountCount = 0;
/** Diagnostic window after ready without loaded — log only, never auto-remount. */
const MAP_LOADED_TIMEOUT_MS = 10_000;

function GroupMapRenderSample({ meter }: { meter: GroupMapCommitMeter }) {
  useMountEffect(() => meter.reportCommittedMapRender());
  return null;
}

class GroupMapCommitMeter extends Component<Record<string, never>, { renderKey: number }> {
  state = { renderKey: 0 };
  private committed = 0;
  private reported = 0;

  static getDerivedStateFromProps(_props: Record<string, never>, state: { renderKey: number }) {
    return { renderKey: state.renderKey + 1 };
  }

  componentDidMount() { this.committed++; }
  componentDidUpdate() { this.committed++; }

  reportCommittedMapRender() {
    if (this.reported === this.committed) return;
    this.reported = this.committed;
    energyObservability.increment('render');
  }

  render() { return <GroupMapRenderSample key={this.state.renderKey} meter={this} />; }
}

function useGroupMapCommitMeter() {
  'use no memo';
  // Every owner commit needs a fresh sample; rerun the metric regressions on React/Compiler upgrades.
  return <GroupMapCommitMeter />;
}

/** Optional camera framing for centerOn (defaults = locate-me street level). */
export type CenterOnOptions = {
  zoom?: number;
  screenY?: number;
  altitude?: number;
  /** Start navigation can snap to a newly selected point without camera travel. */
  animated?: boolean;
  /** Puts the target at the middle of the screen rows no sheet or search bar covers. */
  visibleBand?: VisibleBand;
};

const BAND_PROBE_POINTS = 100;
const BAND_SETTLE_TOLERANCE_POINTS = 6;
const BAND_SETTLE_DELAY_MS = 60;
const BAND_SETTLE_DURATION_MS = 180;

/** Google Maps-style dotted footprint trail: crisp small sky-blue dots with a subtle dark halo. */
const FOOTPRINT_COLOR = '#8AB4F8';
const FOOTPRINT_HALO_COLOR = '#162447CC';
const FOOTPRINT_WIDTH = 4;
const FOOTPRINT_HALO_WIDTH = 5.5;
/** Zero-length dashes with round caps render as circular dots spaced by the gap. */
const FOOTPRINT_DOTS = [0, 8];

export interface GroupMapHandle {
  /** Frame the next gathering point (used on first data load). */
  recenter: () => void;
  /** Center the map on an arbitrary coordinate, e.g. the user's own position. */
  centerOn: (coordinates: Coordinates, options?: CenterOnOptions) => void;
  /** Zoom/pan so every member with a known location is visible at once. */
  fitToMembers: () => void;
  focusOblique: (coordinates: Coordinates, options?: CenterOnOptions) => void;
  fitRoute: (coordinates: Coordinates[]) => void;
}

export interface GroupMapCameraState {
  camera?: Camera;
  region?: Region;
  centeredMode?: 'fallback' | 'gathering' | 'user' | null;
}

export interface GroupMapProps {
  active?: boolean;
  /** One settled camera survives releasing the native map surface. */
  cameraState?: React.MutableRefObject<GroupMapCameraState>;
  members: MemberLocation[];
  gathering?: Destination;
  destinations?: Destination[];
  /**
   * Team daily accommodations for the trip (all days). Bed markers win over
   * normal pins at the same place; multi-day same hotel → one bed per day.
   */
  dailyAccommodations?: ReadonlyArray<{
    id: string;
    title: string;
    coordinates: Coordinates;
    sourceDestinationId?: string | null;
    /** Trip day (1-based) for bed marker day-color + callout. */
    day?: number | null;
  }> | null;
  /** @deprecated Prefer dailyAccommodations. */
  dailyAccommodation?: {
    id: string;
    title: string;
    coordinates: Coordinates;
    sourceDestinationId?: string | null;
    day?: number | null;
  } | null;
  /** Localized label for stay callout (e.g. 住宿 / Stay). */
  stayCalloutLabel?: string;
  pendingPlace?: { coordinates: Coordinates; name: string } | null;
  currentUserId?: string;
  /** First available user location, used before a gathering point exists. */
  initialCenter?: Coordinates;
  routePoints?: Coordinates[];
  /** This traveller's own trail, drawn as evenly spaced dots. */
  footprints?: readonly Coordinates[];
  /** Latest self GPS sample used to trim the planned polyline locally. */
  selfCoordinates?: Coordinates | null;
  routeColor?: string;
  /** Active navigation / team target — receives 5s pulse only. */
  activeDestinationId?: string | null;
  /** Completed stop ids — no active glow / pulse. */
  completedDestinationIds?: ReadonlySet<string> | ReadonlyArray<string> | null;
  /** Top chrome overlapping the map (safe area + gathering-point carousel). */
  topOverlap?: number;
  /** Peek-only sheet height overlapping the map. Never a live detent. */
  bottomOverlap?: number;
  /** Left chrome overlapping the map on wide layouts. */
  leftOverlap?: number;
  /** Right chrome overlapping the map on wide layouts. */
  rightOverlap?: number;
  /** Settled sheet stage used to place/hide native compass chrome. */
  chromeStage?: MapChromeStage;
  /** Bottom offset of the floating recenter capsule for compass placement. */
  chromeBottomOffset?: number;
  /**
   * MapKit user-location samples for the single foreground owner path.
   * Does not redraw the self marker — native blue dot stays system-owned.
   */
  onUserLocationSample?: (sample: {
    coordinates: Coordinates;
    accuracy: number | null;
    timestamp: number;
  }) => void;
  /** Long-press map coordinate (shared with manual lat/lng destination sheet). */
  onLongPressCoordinate?: (coordinates: Coordinates) => void;
  /**
   * Called from map surface fallback when the user chooses “back to home”.
   * Parent should run the go-home reset action; this component never leaves groups.
   */
  onRequestGoHome?: () => void;
  /**
   * MapKit / Google Maps user location. Off when sharing is disabled or the
   * account has no memberships so Control Center does not list Hithera.
   */
  showsUserLocation?: boolean;
  homePresentation?: {
    currentStopId?: string;
    dayColor: (day: number | null) => string;
    subgroupColors: ReadonlyMap<string, string>;
    onStopPress: (destination: Destination) => void;
    onBlankPress: () => void;
    arrivalArea?: ArrivalArea;
    command?: { coordinates: Coordinates; text: string };
  };
}

/**
 * Local boundary so a Map React subtree failure does not blank the whole app.
 * Parent owns fallback visibility (`showFallback`); this boundary only reports
 * errors and never auto-clears on ordinary parent re-renders (children identity
 * changes every render and must not dismiss recovery UI).
 * `resetKey` clears the error only on intentional surface remount.
 */
class MapSubtreeBoundary extends Component<
  {
    children: ReactNode;
    onError: () => void;
    fallback: ReactNode;
    /** Bumped only on user remount; clears hasError so a fresh Map can mount. */
    resetKey: number;
  },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    logError('map_surface_failure', error, {
      scope: 'map_subtree',
      subsystem: 'map',
      screen: 'Map',
      componentStack: info.componentStack,
      source: 'MapSubtreeBoundary',
    });
    logEvent('map_surface_failure', { scope: 'map_subtree', screen: 'Map' });
    this.props.onError();
  }

  componentDidUpdate(prevProps: { resetKey: number }): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  render(): ReactNode {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

/**
 * Native (iOS / Android) map: member pins + the lantern gathering point.
 *
 * This is the only module that imports `react-native-maps`, which is
 * native-only. The `.web.tsx` sibling provides a web-safe fallback so Metro
 * never tries to bundle the native component for web.
 */


const ANCHOR_CENTER = { x: 0.5, y: 0.5 } as const;
const ANCHOR_PIN = { x: 0.5, y: 1 } as const;
const ANCHOR_COMMAND = { x: 0.5, y: 1.6 } as const;
const DEST_Z_ACTIVE = { zIndex: 3 } as const;
const DEST_Z_IDLE = { zIndex: 1 } as const;
const MAP_CONTAINER_STYLE = [StyleSheet.absoluteFill, { overflow: 'hidden' as const }];
/** Base land colour of the MapKit/Google style, shown while a released map rebuilds out of sight. */
const MAP_REVEAL_COVER = { dark: '#4D5B78', light: '#F2EFE9' } as const;
const MAP_REVEAL_TIMEOUT_MS = 1_500;
/** Above this crowd size, snap markers directly instead of running N concurrent 30fps CADisplayLinks. */
const CROWD_SMOOTH_MOTION_LIMIT = 12;

/** Capture changed marker appearance briefly, then stop native bitmap redraws. */
function MarkerBitmapCapture({ setTracksViewChanges }: { setTracksViewChanges: (tracking: boolean) => void }) {
  useMountEffect(() => {
    setTracksViewChanges(true);
    const timer = setTimeout(() => {
      setTracksViewChanges(false);
    }, 500);
    return () => clearTimeout(timer);
  });
  return null;
}

type MarkerBitmapAppearance =
  | { kind: 'destination'; bgColor: string; title: string; emoji: Destination['emoji']; markerColor: Destination['markerColor']; destinationKind: Destination['kind']; markerEmoji: string; description: string; isActiveTarget: boolean; isCompleted: boolean; pulseOn: boolean }
  | { kind: 'pending'; name: string; accent: string }
  | { kind: 'member'; name: string; avatar: MemberLocation['avatar']; avatarColor: MemberLocation['avatarColor']; isLeader: boolean; ringColor: string; bgColor: string };

function sameMarkerAppearance(previous: MarkerBitmapAppearance, next: MarkerBitmapAppearance): boolean {
  if (previous.kind === 'destination' && next.kind === 'destination') {
    return Object.is(previous.bgColor, next.bgColor) && Object.is(previous.title, next.title)
      && Object.is(previous.emoji, next.emoji) && Object.is(previous.markerColor, next.markerColor)
      && Object.is(previous.destinationKind, next.destinationKind) && Object.is(previous.markerEmoji, next.markerEmoji)
      && Object.is(previous.description, next.description) && Object.is(previous.isActiveTarget, next.isActiveTarget)
      && Object.is(previous.isCompleted, next.isCompleted) && Object.is(previous.pulseOn, next.pulseOn);
  }
  if (previous.kind === 'pending' && next.kind === 'pending') {
    return Object.is(previous.name, next.name) && Object.is(previous.accent, next.accent);
  }
  if (previous.kind === 'member' && next.kind === 'member') {
    return Object.is(previous.name, next.name) && Object.is(previous.avatar, next.avatar)
      && Object.is(previous.avatarColor, next.avatarColor) && Object.is(previous.isLeader, next.isLeader)
      && Object.is(previous.ringColor, next.ringColor) && Object.is(previous.bgColor, next.bgColor);
  }
  return false;
}

const MarkerBitmapTracking = React.memo(function MarkerBitmapTracking({ appearance, setTracksViewChanges }: {
  appearance: MarkerBitmapAppearance;
  setTracksViewChanges: (tracking: boolean) => void;
}) {
  const [previous, setPrevious] = useState({ appearance, generation: 0 });
  if (!sameMarkerAppearance(previous.appearance, appearance)) setPrevious({ appearance, generation: previous.generation + 1 });
  return <MarkerBitmapCapture key={previous.generation} setTracksViewChanges={setTracksViewChanges} />;
}, (prev, next) => prev.setTracksViewChanges === next.setTracksViewChanges && sameMarkerAppearance(prev.appearance, next.appearance));

type DestinationTrackingProps = {
  bgColor: string;
  emoji: Destination['emoji'];
  id: Destination['id'];
  markerColor: Destination['markerColor'];
  isActiveTarget: boolean;
  isCompleted: boolean;
};

function DestinationTrackingSample() {
  useMountEffect(() => { energyObservability.event('marker_tracking'); });
  return null;
}

function DestinationMarkerTracking(props: DestinationTrackingProps) {
  const [previous, setPrevious] = useState({ ...props, generation: 0 });
  if (!Object.is(previous.bgColor, props.bgColor) || !Object.is(previous.emoji, props.emoji)
    || !Object.is(previous.id, props.id) || !Object.is(previous.markerColor, props.markerColor)
    || !Object.is(previous.isActiveTarget, props.isActiveTarget) || !Object.is(previous.isCompleted, props.isCompleted)) {
    setPrevious({ ...props, generation: previous.generation + 1 });
  }
  return <DestinationTrackingSample key={previous.generation} />;
}

type DestinationPulseProps = {
  canPulse: boolean;
  isActiveTarget: boolean;
  reduceMotion: boolean;
  scaleAnim: RNAnimated.Value;
  setPulseOn: (pulsing: boolean) => void;
};

function DestinationPulseAnimation({ canPulse, isActiveTarget, reduceMotion, scaleAnim, setPulseOn }: DestinationPulseProps) {
  useMountEffect(() => {
    if (!canPulse) {
      setPulseOn(false);
      scaleAnim.setValue(isActiveTarget && reduceMotion ? reduceMotionEmphasisScale() : 1);
      return;
    }
    let cancelled = false;
    const runPulse = () => {
      if (cancelled) return;
      setPulseOn(true);
      scaleAnim.setValue(1);
      RNAnimated.sequence([
        RNAnimated.timing(scaleAnim, { toValue: pulsePeakScale(), duration: TARGET_PULSE_DURATION_MS / 2, useNativeDriver: true }),
        RNAnimated.timing(scaleAnim, { toValue: 1, duration: TARGET_PULSE_DURATION_MS / 2, useNativeDriver: true }),
      ]).start(({ finished }) => { if (finished) setPulseOn(false); });
    };
    runPulse();
    const interval = setInterval(runPulse, TARGET_PULSE_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
      setPulseOn(false);
      scaleAnim.stopAnimation();
      scaleAnim.setValue(1);
    };
  });
  return null;
}

type ArrivalArea = { coordinates: Coordinates; radius: number; color: string; radiusPreview: ArrivalRadiusPreview };

function ArrivalAreaCircle({ coordinates, radius, radiusPreview }: ArrivalArea) {
  const previewRadius = useArrivalRadiusPreview(radiusPreview);
  return <Circle center={coordinates} radius={previewRadius ?? radius}
    strokeColor="rgba(90,200,250,0.9)" strokeWidth={1.5} fillColor="rgba(90,200,250,0.22)" />;
}

function DestinationMarkerPulse(props: DestinationPulseProps) {
  const [previous, setPrevious] = useState({ ...props, generation: 0 });
  if (!Object.is(previous.canPulse, props.canPulse) || !Object.is(previous.isActiveTarget, props.isActiveTarget)
    || !Object.is(previous.reduceMotion, props.reduceMotion) || !Object.is(previous.scaleAnim, props.scaleAnim)) {
    setPrevious({ ...props, generation: previous.generation + 1 });
  }
  return <DestinationPulseAnimation key={previous.generation} {...props} />;
}

const DestinationMarker = React.memo(function DestinationMarker({
  dest,
  bgColor,
  styles,
  isActiveTarget,
  isCompleted,
  reduceMotion,
  appActive,
  calloutDescription,
  homeMode = false,
  homeCurrent = false,
  onHomeStopPress,
}: {
  dest: Destination;
  bgColor: string;
  styles: ReturnType<typeof makeStyles>;
  isActiveTarget: boolean;
  isCompleted: boolean;
  reduceMotion: boolean;
  appActive: boolean;
  /** Override Marker description (stay: "Day N · 住宿"). */
  calloutDescription?: string;
  homeMode?: boolean;
  homeCurrent?: boolean;
  onHomeStopPress?: (destination: Destination) => void;
}) {
  const { t } = useTranslation();
  const markerRef = useRef<React.ComponentRef<typeof Marker>>(null);
  // Pulse briefly every 5s — never leave tracksViewChanges true continuously.
  const [pulseOn, setPulseOn] = useState(false);
  const scaleAnim = useRef(new RNAnimated.Value(1)).current;
  const canPulse = shouldPulseDestination({
    destId: dest.id,
    activeDestinationId: isActiveTarget ? dest.id : null,
    completedDestinationIds: isCompleted ? [dest.id] : null,
    appActive,
    reduceMotion,
  });

  const markerEmoji = homeMode ? (dest.kind === 'accommodation' ? STAY_MARKER_EMOJI : dest.emoji ?? '📍') : destinationMarkerEmoji(dest);
  const description =
    calloutDescription
    ?? (dest.kind === 'accommodation'
      ? stayMarkerDescription(dest.day, 'Stay')
      : dest.day == null ? t('trip.pool') : `Day ${dest.day}`);

  // Capture bitmap only on appearance / pulse window / style change — never continuous.
  const [tracksViewChanges, setTracksViewChanges] = useState(true);
  const bitmapTracking = <MarkerBitmapTracking setTracksViewChanges={setTracksViewChanges} appearance={{
    kind: 'destination', bgColor, title: dest.title, emoji: dest.emoji, markerColor: dest.markerColor,
    destinationKind: dest.kind, markerEmoji, description, isActiveTarget, isCompleted, pulseOn,
  }} />;

  const handlePress = useCallback(() => {
    onHomeStopPress?.(dest);
  }, [dest, onHomeStopPress]);

  const handleSelect = useCallback(() => {
    markerRef.current?.hideCallout();
    onHomeStopPress?.(dest);
  }, [dest, onHomeStopPress]);

  const staticEmphasis = isActiveTarget && reduceMotion;
  const markerStyle = [
    styles.gatherMarker,
    { backgroundColor: bgColor },
    isCompleted ? styles.gatherMarkerCompleted : null,
    isActiveTarget && !isCompleted ? styles.gatherMarkerActive : null,
  ];

  return (
    <>
    <DestinationMarkerTracking bgColor={bgColor} emoji={dest.emoji} id={dest.id} markerColor={dest.markerColor} isActiveTarget={isActiveTarget} isCompleted={isCompleted} />
    <DestinationMarkerPulse canPulse={canPulse} isActiveTarget={isActiveTarget} reduceMotion={reduceMotion} scaleAnim={scaleAnim} setPulseOn={setPulseOn} />
    {bitmapTracking}
    <Marker
      ref={markerRef}
      identifier={homeMode ? dest.id : undefined}
      coordinate={dest.coordinates}
      title={homeMode ? undefined : dest.title}
      description={homeMode ? undefined : description}
      anchor={ANCHOR_CENTER}
      style={isActiveTarget ? DEST_Z_ACTIVE : DEST_Z_IDLE}
      tracksViewChanges={tracksViewChanges}
      onSelect={homeMode ? handleSelect : undefined}
      stopPropagation={homeMode}
    >
      {homeMode ? (
        <View accessible accessibilityRole="button" accessibilityLabel={[dest.title, description].filter(Boolean).join(', ')}
          onAccessibilityTap={handlePress} testID={`d6-map-stop-${dest.id}`}
          style={homeMapStyles.markerHolder}>
          {homeCurrent ? <View style={[homeMapStyles.markerHalo, { backgroundColor: bgColor + '59' }]} /> : null}
          <View style={[homeMapStyles.pin, { backgroundColor: bgColor }, homeCurrent && homeMapStyles.currentPin]}>
            <Text style={homeCurrent ? homeMapStyles.currentEmoji : homeMapStyles.emoji} allowFontScaling={false}>{markerEmoji}</Text>
          </View>
        </View>
      ) : <RNAnimated.View
        style={[
          markerStyle,
          {
            transform: [
              {
                scale: staticEmphasis
                  ? reduceMotionEmphasisScale()
                  : scaleAnim,
              },
            ],
          },
        ]}
      >
        <Text style={styles.gatherMarkerEmoji} allowFontScaling={false}>
          {markerEmoji}
        </Text>
      </RNAnimated.View>}
    </Marker>
    </>
  );
});

const PendingPlaceMarker = React.memo(function PendingPlaceMarker({ pendingPlace, accent, styles }: any) {
  const [tracksViewChanges, setTracksViewChanges] = useState(true);

  return (
    <>
    <MarkerBitmapTracking setTracksViewChanges={setTracksViewChanges} appearance={{ kind: 'pending', name: pendingPlace.name, accent }} />
    <Marker
      coordinate={pendingPlace.coordinates}
      title={pendingPlace.name}
      anchor={ANCHOR_CENTER}
      tracksViewChanges={tracksViewChanges}
    >
      <View style={[styles.gatherMarker, { backgroundColor: accent }]}>
        <Ionicons name="flag" size={17} color="#fff" />
      </View>
    </Marker>
    </>
  );
});

const MemberPinVisual = React.memo(function MemberPinVisual({
  name,
  emoji,
  bgColor,
  ringColor,
  isLeader,
  home,
  styles,
}: {
  name: string;
  emoji: string;
  bgColor: string;
  ringColor: string;
  isLeader: boolean;
  home?: boolean;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <View style={styles.pinWrap}>
      {!home ? <View style={styles.pinLabel}>
        <Text style={styles.pinLabelText} numberOfLines={1}>
          {name}
        </Text>
      </View> : null}
      <View
        style={[
          styles.memberPin,
          home && homeMapStyles.member,
          {
            backgroundColor: bgColor,
            borderColor: ringColor,
            borderWidth: isLeader ? 3 : 2.5,
          },
          !home && isLeader && styles.memberPinLeader,
        ]}
      >
        <HitherText typeRole="emoji" style={styles.memberEmoji}>
          {emoji}
        </HitherText>
      </View>
    </View>
  );
});

const MemberMarker = React.memo(function MemberMarker({ member, accent, styles, appActive, reduceMotion, home, subgroupColor, minAnimateMeters, allowSmooth }: {
  member: MemberLocation;
  accent: string;
  styles: ReturnType<typeof makeStyles>;
  appActive: boolean;
  reduceMotion: boolean;
  home?: boolean;
  subgroupColor?: string;
  minAnimateMeters?: number;
  allowSmooth?: boolean;
}) {
  const isLeader = member.role === 'leader';
  const ringColor = home ? subgroupColor ?? '#FFFFFF' : isLeader ? accent : '#FFFFFF';
  const displayAvatar = displayMemberAvatar(member.avatar, member.userId, member.avatarColor);
  const bgColor = displayAvatar.color ?? memberColor(member.userId);
  const lat = member.coordinates?.latitude;
  const lng = member.coordinates?.longitude;

  const [tracksViewChanges, setTracksViewChanges] = useState(true);
  const bitmapTracking = <MarkerBitmapTracking setTracksViewChanges={setTracksViewChanges} appearance={{
    kind: 'member', name: member.name, avatar: member.avatar, avatarColor: member.avatarColor, isLeader, ringColor, bgColor,
  }} />;

  const markerRef = useRef<React.ElementRef<typeof Marker>>(null);
  const { coordinate, lifecycle: memberMarkerLifecycle } = useMemberMarkerMotion(markerRef, {
    coordinates: { latitude: lat ?? NaN, longitude: lng ?? NaN },
    sampledAt: Date.parse(member.capturedAt ?? member.lastUpdated ?? ''),
  }, appActive && !reduceMotion, { minAnimateMeters, allowSmooth });

  if (!coordinate) return <>{memberMarkerLifecycle}{bitmapTracking}</>;

  return (
    <>
      {memberMarkerLifecycle}
      {bitmapTracking}
    <Marker
      ref={markerRef}
      coordinate={coordinate}
      title={member.name}
      description={isLeader ? 'Leader' : 'Follower'}
      anchor={home ? ANCHOR_CENTER : ANCHOR_PIN}
      tracksViewChanges={tracksViewChanges}
    >
      <MemberPinVisual
        name={member.name}
        emoji={displayAvatar.emoji}
        bgColor={bgColor}
        ringColor={ringColor}
        isLeader={isLeader}
        home={home}
        styles={styles}
      />
    </Marker>
    </>
  );
});

const EDGE_BUFFER = 16;

function GroupMapAccessibility({ setReduceMotion }: { setReduceMotion: (reduced: boolean) => void }) {
  useMountEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    return () => sub.remove();
  });
  return null;
}

/**
 * Background keeps the native map mounted. The subtree captured on the last
 * render before background stays on screen, so data that arrives meanwhile
 * reaches no native view until the app is visible again.
 */
const FrozenWhileHidden = React.memo(
  function FrozenWhileHidden({ children }: { frozen: boolean; children: ReactNode }) {
    return <>{children}</>;
  },
  (previous, next) => previous.frozen && next.frozen,
);

function GroupMapMemoryRelease({ onRelease }: { onRelease: () => void }) {
  useMountEffect(() => {
    const subscription = AppState.addEventListener('memoryWarning', onRelease);
    return () => subscription.remove();
  });
  return null;
}

function GroupMapRevealTimeout({ onReveal }: { onReveal: () => void }) {
  useMountEffect(() => {
    const timer = setTimeout(onReveal, MAP_REVEAL_TIMEOUT_MS);
    return () => clearTimeout(timer);
  });
  return null;
}

type GroupMapWorkloadProps = {
  mapMounted: boolean;
  allowMarkerMotion: boolean;
  memberCount: number;
  destinationCount: number;
  routePointCount: number | undefined;
  displayedPointCount: number;
};

function GroupMapWorkloadLease({ mapMounted, allowMarkerMotion, memberCount, destinationCount, routePointCount, displayedPointCount }: GroupMapWorkloadProps) {
  useMountEffect(() => energyObservability.mountWorkload({
    mapCount: mapMounted ? 1 : 0, memberMarkerCount: memberCount, destinationMarkerCount: destinationCount,
    rawRoutePointCount: routePointCount ?? 0, displayRoutePointCount: displayedPointCount,
    markerMotionEnabled: allowMarkerMotion ? 1 : 0,
  }));
  return null;
}

function GroupMapWorkload(props: GroupMapWorkloadProps) {
  const [previous, setPrevious] = useState({ ...props, generation: 0 });
  if (!Object.is(previous.mapMounted, props.mapMounted) || !Object.is(previous.allowMarkerMotion, props.allowMarkerMotion)
    || !Object.is(previous.memberCount, props.memberCount) || !Object.is(previous.destinationCount, props.destinationCount)
    || !Object.is(previous.routePointCount, props.routePointCount) || !Object.is(previous.displayedPointCount, props.displayedPointCount)) {
    setPrevious({ ...props, generation: previous.generation + 1 });
  }
  return <GroupMapWorkloadLease key={previous.generation} {...props} />;
}

type GroupMapReadinessProps = {
  mapMounted: boolean;
  loadedTimeoutTimerRef: React.RefObject<ReturnType<typeof setTimeout> | null>;
  readyLoggedRef: React.RefObject<boolean>;
  loadedLoggedRef: React.RefObject<boolean>;
};

function GroupMapNativeReadiness({ mapMounted, loadedTimeoutTimerRef, readyLoggedRef, loadedLoggedRef }: GroupMapReadinessProps) {
  useMountEffect(() => {
    if (!mapMounted) {
      if (loadedTimeoutTimerRef.current) clearTimeout(loadedTimeoutTimerRef.current);
      loadedTimeoutTimerRef.current = null;
      readyLoggedRef.current = false;
      loadedLoggedRef.current = false;
      return;
    }
    return platformizedMapLifecycle({
      onAndroidMapMount: () => {
        androidMapMountCount += 1;
        logEvent('android_map_mount', { mapMountCount: androidMapMountCount });
      },
      onAndroidMapUnmount: () => {
        if (loadedTimeoutTimerRef.current) {
          clearTimeout(loadedTimeoutTimerRef.current);
          loadedTimeoutTimerRef.current = null;
        }
        logEvent('android_map_unmount', { mapMountCount: androidMapMountCount });
      },
    });
  });
  return null;
}

type GroupMapCameraProps = {
  appActive: boolean;
  fallbackCenter: Coordinates | undefined;
  gathering: Destination | undefined;
  latOffset: number;
  mapRef: React.RefObject<MapView | null>;
  centeredModeRef: React.RefObject<GroupMapCameraState['centeredMode']>;
};

function GroupMapFirstCamera({ appActive, fallbackCenter, gathering, latOffset, mapRef, centeredModeRef }: GroupMapCameraProps) {
  useMountEffect(() => {
    if (!appActive || !mapRef.current) return;
    if (gathering) {
      if (centeredModeRef.current === 'user') {
        // Promote ownership without a second stacked animation.
        centeredModeRef.current = 'gathering';
        return;
      }
      if (centeredModeRef.current !== 'gathering') {
        mapRef.current.animateToRegion(initialRegionFor(gathering.coordinates, latOffset), 600);
        centeredModeRef.current = 'gathering';
      }
      return;
    }
    if (fallbackCenter && centeredModeRef.current === null) {
      mapRef.current.animateToRegion(initialRegionFor(fallbackCenter, latOffset), 600);
      centeredModeRef.current = 'fallback';
    }
  });
  return null;
}

function GroupMapCameraFraming(props: GroupMapCameraProps) {
  const [previous, setPrevious] = useState({ ...props, generation: 0 });
  if (!Object.is(previous.appActive, props.appActive) || !Object.is(previous.fallbackCenter, props.fallbackCenter)
    || !Object.is(previous.gathering, props.gathering)) {
    setPrevious({ ...props, generation: previous.generation + 1 });
  }
  return <GroupMapFirstCamera key={previous.generation} {...props} />;
}

function sameRouteHead(previous: Coordinates | null, next: Coordinates | null, toleranceM: number): boolean {
  if (!previous || !next) return previous === next;
  return distanceMeters(previous, next) < toleranceM;
}

const GroupMap = forwardRef<GroupMapHandle, GroupMapProps>(function GroupMap(
  {
    active = true,
    members,
    gathering,
    destinations,
    dailyAccommodations = null,
    dailyAccommodation = null,
    stayCalloutLabel,
    pendingPlace,
    currentUserId,
    initialCenter,
    cameraState,
    routePoints,
    footprints,
    selfCoordinates = null,
    routeColor,
    activeDestinationId = null,
    completedDestinationIds = null,
    topOverlap = 0,
    bottomOverlap = 0,
    leftOverlap,
    rightOverlap,
    chromeStage = 'peek',
    chromeBottomOffset = 0,
    onUserLocationSample,
    onLongPressCoordinate,
    onRequestGoHome,
    showsUserLocation = true,
    homePresentation,
  },
  ref,
) {
  const { t } = useTranslation();
  const mapRef = useRef<MapView | null>(null);
  /**
   * Camera ownership:
   * - null: never framed
   * - fallback: GPS/default once
   * - gathering: auto-framed first gathering point
   * - user: imperative centerOn / fitRoute / focusOblique already ran
   *
   * First destination add used to stack: long-press centerOn + success fit +
   * auto gathering animateToRegion. Mark user-driven cameras so the first
   * gathering effect does not re-animate on top.
   */
  const centeredModeRef = useRef<'fallback' | 'gathering' | 'user' | null>(cameraState?.current.centeredMode ?? null);
  const cameraIntent = useRef(0);
  // Finite surface remount: user may retry once; no timer auto-remount.
  const [surfaceKey, setSurfaceKey] = useState(0);
  const [remountUsed, setRemountUsed] = useState(false);
  const [showFallback, setShowFallback] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const foreground = useForegroundUi();
  const visible = useVisibleUi();
  const appActive = visible && active;
  const hidden = active && !visible;
  // shown -> released (memory warning in background) -> revealing (rebuilt under a cover) -> shown (first full render)
  const [surface, setSurface] = useState<'shown' | 'released' | 'revealing'>('shown');
  if (surface === 'released' && appActive) setSurface('revealing');
  const mapMounted = active && surface !== 'released';
  const power = useSyncExternalStore(subscribeRuntimePowerState, getRuntimePowerState, getRuntimePowerState);
  const allowMarkerMotion = appActive && foreground && optionalVisualsAllowed(power);
  const readyLoggedRef = useRef(false);
  const loadedLoggedRef = useRef(false);
  const readyAtRef = useRef<number | null>(null);
  const loadedTimeoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { top: insetTop, right: insetRight, bottom: insetBottom, left: insetLeft } = insets;
  const adaptiveLayout = useMemo(
    () => computeAdaptiveLayout({
      width: windowWidth,
      height: windowHeight,
      insets: { top: insetTop, right: insetRight, bottom: insetBottom, left: insetLeft },
    }),
    [windowWidth, windowHeight, insetTop, insetRight, insetBottom, insetLeft],
  );
  const { colors, themeName } = useTheme();
  const { dayColors } = usePreferences();
  const mergedMarkers = useMemo(
    () => mergeMapMarkers({
      destinations: destinations ?? [],
      dailyAccommodations: dailyAccommodations ?? undefined,
      dailyAccommodation: dailyAccommodation ?? null,
    }),
    [dailyAccommodation, dailyAccommodations, destinations],
  );

  const styles = useMemo(() => makeStyles(colors), [colors]);
  const commitMeter = useGroupMapCommitMeter();

  // Shift camera so the pin sits in the midpoint of the strip between the
  // gathering-point carousel (top) and the bottom sheet (bottom).
  const latOffset = latOffsetForVisibleBand(
    DEFAULT_LATITUDE_DELTA,
    topOverlap,
    bottomOverlap,
    windowHeight,
  );

  // Match the map chrome to the app theme: the light "day" palette gets the
  // light Apple Maps style; the dark "night"/"dusk" palettes get the dark one.
  const mapInterfaceStyle: 'light' | 'dark' = themeName === 'day' ? 'light' : 'dark';
  const [firstMemberCenter, setFirstMemberCenter] = useState<Coordinates | undefined>(
    () => initialCenter ?? members.find((member) => member.coordinates)?.coordinates ?? undefined,
  );
  if (!initialCenter && !gathering && !firstMemberCenter) {
    const found = members.find((member) => member.coordinates)?.coordinates;
    if (found) setFirstMemberCenter(found);
  }
  const fallbackCenter = initialCenter ?? firstMemberCenter;
  const mapInitialRegion = useMemo(
    () => cameraState?.current.region ?? initialRegionFor(gathering?.coordinates ?? fallbackCenter, latOffset),
    [mapMounted, cameraState, fallbackCenter, gathering?.coordinates, latOffset],
  );
  const [settledRouteViewport, setSettledRouteViewport] = useState<RouteViewport>(() =>
    routeViewportFromRegion({
      latitude: mapInitialRegion.latitude,
      longitudeDelta: mapInitialRegion.longitudeDelta,
      widthPx: Math.max(1, windowWidth),
    }),
  );
  // The route head follows the self position only once it moves past the
  // route's own display tolerance or onto another segment; smaller moves stay
  // inside the error the simplified polyline already accepts.
  // Route inputs freeze at background entry; resume reprojects only if they changed meanwhile.
  const [frozenRoute, setFrozenRoute] = useState<{ points: readonly Coordinates[] | undefined; self: Coordinates | null } | null>(null);
  if (hidden && !frozenRoute) setFrozenRoute({ points: routePoints, self: selfCoordinates });
  else if (!hidden && frozenRoute) setFrozenRoute(null);
  const routeInput = hidden && frozenRoute ? frozenRoute.points : routePoints;
  const routeSelf = hidden && frozenRoute ? frozenRoute.self : selfCoordinates;
  const routeSegment = useMemo(
    () => (active && routeInput && routeSelf ? nearestRouteSegmentIndex(routeInput, routeSelf) : -1),
    [active, routeInput, routeSelf],
  );
  const [routeHead, setRouteHead] = useState({ coordinates: routeSelf, segment: routeSegment });
  if (routeHead.segment !== routeSegment
    || !sameRouteHead(routeHead.coordinates, routeSelf, routeToleranceMeters(settledRouteViewport))) {
    setRouteHead({ coordinates: routeSelf, segment: routeSegment });
  }
  const routeHeadCoordinates = routeHead.coordinates;
  const displayRoute = useMemo(
    () => {
      if (!active) return [];
      const started = performance.now();
      const displayed = displayRoutePoints(
        routeHeadCoordinates
          ? advanceRouteToCoordinate(routeInput ?? [], routeHeadCoordinates)
          : (routeInput ?? []),
        settledRouteViewport,
      );
      energyObservability.increment('route_projection');
      energyObservability.increment('route_projection_ms', performance.now() - started);
      return displayed;
    },
    [active, routeInput, routeHeadCoordinates, settledRouteViewport],
  );
  const markerMinAnimateMeters = useMemo(
    () => Math.max(1, routeMetersPerPixel(settledRouteViewport) * 3),
    [settledRouteViewport],
  );
  const allowSmoothMemberMotion = members.length <= CROWD_SMOOTH_MOTION_LIMIT;
  const destinationById = useMemo(() => new Map((destinations ?? []).map(dest => [dest.id, dest])), [destinations]);
  const stayDestinationsById = useMemo(() => {
    const map = new Map<string, Destination>();
    for (const marker of mergedMarkers) {
      if (marker.kind !== 'daily_accommodation') continue;
      map.set(marker.id, {
        id: marker.id,
        title: marker.title,
        order: -1,
        day: marker.day || 1,
        coordinates: marker.coordinates,
        emoji: STAY_MARKER_EMOJI,
        kind: 'accommodation' as const,
        markerColor: null,
      } as Destination);
    }
    return map;
  }, [mergedMarkers]);
  const mapChrome = useMemo(
    () => mapKitChromeLayout({
      safeArea: insets,
      topChrome: topOverlap,
      horizontalInset: gatherCardHorizontalInset(windowWidth),
      windowHeight,
      bottomChrome: chromeBottomOffset,
      stage: chromeStage,
    }),
    [chromeBottomOffset, chromeStage, insets, topOverlap, windowHeight, windowWidth],
  );

  const onMapReady = useCallback(() => {
    energyObservability.event('map_ready');
  }, []);

  const onAndroidMapReady = useCallback(() => {
    if (readyLoggedRef.current) return;
    readyLoggedRef.current = true;
    readyAtRef.current = Date.now();
    logEvent('android_map_ready');
    if (loadedTimeoutTimerRef.current) clearTimeout(loadedTimeoutTimerRef.current);
    // Spec §5.3: ready without loaded → diagnostic event only; no auto remount.
    loadedTimeoutTimerRef.current = setTimeout(() => {
      if (loadedLoggedRef.current) return;
      logError('map_loaded_timeout', new Error('map_loaded_timeout'), {
        mapLoadedTimeout: true,
        mapMountCount: androidMapMountCount,
        durationMs: MAP_LOADED_TIMEOUT_MS,
      });
      logEvent('map_loaded_timeout', {
        mapMountCount: androidMapMountCount,
        durationMs: MAP_LOADED_TIMEOUT_MS,
      });
    }, MAP_LOADED_TIMEOUT_MS);
  }, []);

  const onAndroidMapLoaded = useCallback(() => {
    if (loadedLoggedRef.current) return;
    loadedLoggedRef.current = true;
    if (loadedTimeoutTimerRef.current) {
      clearTimeout(loadedTimeoutTimerRef.current);
      loadedTimeoutTimerRef.current = null;
    }
    const readyAt = readyAtRef.current;
    const mapReadyToLoadedMs =
      readyAt != null ? Math.max(0, Date.now() - readyAt) : null;
    logEvent('android_map_loaded', {
      durationMs: mapReadyToLoadedMs,
      mapReadyToLoadedMs,
      mapMountCount: androidMapMountCount,
    });
  }, []);

  const revealMap = useCallback(() => setSurface(current => (current === 'revealing' ? 'shown' : current)), []);
  const releaseMap = useCallback(() => {
    logEvent('map_background_release');
    setSurface('released');
  }, []);

  const mapBoundaryCallbacks = useMemo(() => ({
    onMapReady: () => onMapReady(),
    onMapRendered: revealMap,
    onAndroidMapReady: () => onAndroidMapReady(),
    onAndroidMapLoaded: () => onAndroidMapLoaded(),
    onUserLocationSample: onUserLocationSample
      ? (sample: Parameters<NonNullable<typeof onUserLocationSample>>[0]) =>
        onUserLocationSample(sample)
      : undefined,
  }), [onMapReady, revealMap, onAndroidMapReady, onAndroidMapLoaded, onUserLocationSample]);

  // The native boundary owns provider selection and platform callback wiring;
  // GroupMap only supplies intent/diagnostic callbacks and spreads its result.
  const mapPlatformProps = useMemo(
    () => ({
      ...platformizedMapViewProps({
        chrome: mapChrome,
        headingEnabled: showsUserLocation && appActive,
        ...mapBoundaryCallbacks,
      }),
      ...defaultMapTransitProps(),
    }),
    [appActive, mapChrome, mapBoundaryCallbacks, showsUserLocation],
  );
  const mapViewProps = mapPlatformProps;

  const membersRef = useRef(members);
  membersRef.current = members;
  const gatheringRef = useRef(gathering);
  gatheringRef.current = gathering;
  const homePresentationRef = useRef(homePresentation);
  homePresentationRef.current = homePresentation;
  const onLongPressRef = useRef(onLongPressCoordinate);
  onLongPressRef.current = onLongPressCoordinate;

  const handleHomeStopPress = useCallback((destination: Destination) => {
    homePresentationRef.current?.onStopPress(destination);
  }, []);

  const hasHomePresentation = Boolean(homePresentation);
  const handleMapPress = useCallback((event: { nativeEvent: { action?: string } }) => {
    if (event.nativeEvent.action !== 'marker-press') homePresentationRef.current?.onBlankPress();
  }, []);

  const handleMapLongPress = useCallback((event: { nativeEvent: { coordinate?: Coordinates } }) => {
    const coordinate = event.nativeEvent.coordinate;
    if (!coordinate) return;
    const { latitude, longitude } = coordinate;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
    onLongPressRef.current?.({ latitude, longitude });
  }, []);

  const handleRegionChangeComplete = useCallback((region: Region) => {
    if (!isVisibleUi()) return;
    if (cameraState) {
      cameraState.current.region = region;
      cameraState.current.centeredMode = centeredModeRef.current;
      const surface = mapRef.current;
      void surface?.getCamera().then(camera => {
        if (surface === mapRef.current) cameraState.current.camera = camera;
      }).catch(() => undefined);
    }
    const nextViewport = routeViewportFromRegion({
      latitude: region.latitude,
      longitudeDelta: region.longitudeDelta,
      widthPx: Math.max(1, windowWidth),
    });
    setSettledRouteViewport((current) => (
      current.latitude === nextViewport.latitude
      && current.longitudeDelta === nextViewport.longitudeDelta
      && current.widthPx === nextViewport.widthPx
        ? current
        : nextViewport
    ));
  }, [cameraState, windowWidth]);

  const appleLogoInsets = useMemo(
    () => (hasHomePresentation
      ? (adaptiveLayout.wide || leftOverlap != null)
        ? { top: 0, left: adaptiveLayout.leftEdge, right: 0, bottom: adaptiveLayout.bottomEdge }
        : { top: 0, left: 12, right: 0, bottom: Math.max(24, insetBottom - 8) + MAP_ISLAND_HEIGHT + 4 }
      : mapViewProps.appleLogoInsets),
    [hasHomePresentation, adaptiveLayout.wide, adaptiveLayout.leftEdge, adaptiveLayout.bottomEdge, leftOverlap, insetBottom, mapViewProps.appleLogoInsets],
  );

  const homeMapPadding = useMemo(
    () => ({ top: 0, left: 12, bottom: Math.max(128, insetBottom + 96), right: 0 }),
    [insetBottom],
  );

  /**
   * Flat top-down centerOn uses pitch 0 so a prior oblique view is left cleanly; place picks pass wider
   * zoom/altitude while locate keeps street-level defaults. The pitched focus shares this path.
   */
  const frameCamera = useCallback((coordinates: Coordinates, { pitch, duration }: { pitch: number; duration: number }, options: CenterOnOptions | undefined, intent: number) => {
    const surface = mapRef.current;
    if (!surface) return;
    const zoom = options?.zoom ?? LOCATE_ZOOM;
    const altitude = options?.altitude ?? LOCATE_ALTITUDE;
    const camera = {
      center: { latitude: coordinates.latitude - latOffset, longitude: coordinates.longitude },
      pitch,
      heading: 0,
      zoom,
      altitude,
    };
    const apply = (next: typeof camera) => {
      if (options?.animated === false) surface.setCamera(next);
      else surface.animateCamera(next, { duration });
    };
    const band = options?.visibleBand;
    if (!band || options?.animated === false) {
      apply(camera);
      return;
    }
    const screenPoint = { x: windowWidth / 2, y: visibleBandCenterY(band) };
    const isStale = () => intent !== cameraIntent.current || mapRef.current !== surface || !isVisibleUi();
    const settle = async (framed: typeof camera) => {
      if (isStale()) return;
      const [shown, under] = await Promise.all([surface.pointForCoordinate(coordinates), surface.coordinateForPoint(screenPoint)]);
      if (isStale() || Math.hypot(shown.x - screenPoint.x, shown.y - screenPoint.y) <= BAND_SETTLE_TOLERANCE_POINTS) return;
      surface.animateCamera({ ...framed, center: cameraCenterForTarget(framed.center, coordinates, under) }, { duration: BAND_SETTLE_DURATION_MS });
    };
    void (async () => {
      const current = await surface.getCamera();
      const middle = await surface.pointForCoordinate(current.center);
      const [above, below] = await Promise.all([
        surface.coordinateForPoint({ x: middle.x, y: middle.y - BAND_PROBE_POINTS }),
        surface.coordinateForPoint({ x: middle.x, y: middle.y + BAND_PROBE_POINTS }),
      ]);
      if (isStale()) return;
      const latitudePerPointDown = (below.latitude - above.latitude) / (2 * BAND_PROBE_POINTS);
      const ratio = cameraScaleRatio(current, { altitude, zoom }, { current: current.center.latitude, next: coordinates.latitude },
        MAP_CAMERA_SCALE_UNIT);
      const framed = {
        ...camera,
        center: cameraCenterForScreenOffset(coordinates, screenPoint.y - middle.y, latitudePerPointDown * ratio),
      };
      surface.animateCamera(framed, { duration });
      setTimeout(() => { void settle(framed).catch(error => logError('map_focus_failed', error)); }, duration + BAND_SETTLE_DELAY_MS);
    })().catch(error => {
      logError('map_focus_failed', error);
      if (!isStale()) apply(camera);
    });
  }, [latOffset, windowWidth]);

  useImperativeHandle(
    ref,
    () => ({
      recenter: () => {
        cameraIntent.current += 1;
        const currentGathering = gatheringRef.current;
        if (currentGathering && mapRef.current) {
          mapRef.current.animateToRegion(initialRegionFor(currentGathering.coordinates, latOffset), 400);
        }
      },
      centerOn: (coordinates, options) => {
        const intent = ++cameraIntent.current;
        // User-driven framing — suppress subsequent auto first-gathering animate.
        centeredModeRef.current = 'user';
        if (options?.screenY != null) {
          const surface = mapRef.current;
          if (!surface) return;
          surface.setCamera({ pitch: 0, heading: 0 });
          const focus = Math.max(0.1, Math.min(0.9, options.screenY));
          void Promise.all([surface.getCamera(), surface.coordinateForPoint({ x: windowWidth / 2, y: windowHeight * focus })])
            .then(([camera, projectedPoint]) => {
              if (intent !== cameraIntent.current || mapRef.current !== surface || !isVisibleUi()) return;
              surface.animateCamera({ ...camera, center: cameraCenterForTarget(camera.center, coordinates, projectedPoint), pitch: 0, heading: 0 }, { duration: 320 });
            })
            .catch(error => logError('map_focus_failed', error));
          return;
        }
        frameCamera(coordinates, { pitch: 0, duration: 280 }, options, intent);
      },
      focusOblique: (coordinates, options) => {
        const intent = ++cameraIntent.current;
        centeredModeRef.current = 'user';
        frameCamera(coordinates, { pitch: 30, duration: 320 }, options, intent);
      },
      fitRoute: (coordinates) => {
        cameraIntent.current += 1;
        if (coordinates.length > 1) {
          centeredModeRef.current = 'user';
          mapRef.current?.fitToCoordinates(coordinates, {
            edgePadding: {
              top: Math.max(120, topOverlap + EDGE_BUFFER),
              right: Math.max(60, rightOverlap ?? 0),
              bottom: Math.max(240, bottomOverlap + EDGE_BUFFER),
              left: Math.max(60, leftOverlap ?? 0),
            },
            animated: true,
          });
        }
      },
      fitToMembers: () => {
        cameraIntent.current += 1;
        const coords = membersRef.current.filter((m) => m.coordinates).map((m) => m.coordinates!);
        if (mapRef.current && coords.length > 0) {
          centeredModeRef.current = 'user';
          mapRef.current.fitToCoordinates(coords, {
            edgePadding: {
              top: Math.max(80, topOverlap + EDGE_BUFFER),
              right: Math.max(60, rightOverlap ?? 0),
              bottom: Math.max(220, bottomOverlap + EDGE_BUFFER),
              left: Math.max(60, leftOverlap ?? 0),
            },
            animated: true,
          });
        }
      },
    }),
    [frameCamera, latOffset, topOverlap, bottomOverlap, leftOverlap, rightOverlap, windowHeight, windowWidth],
  );

  const handleMapSubtreeError = useCallback(() => {
    // Parent-owned: survives ordinary re-renders; not cleared by children identity.
    setShowFallback(true);
  }, []);

  const handleReloadMap = useCallback(() => {
    if (remountUsed) return;
    setRemountUsed(true);
    setShowFallback(false);
    // Allow ready/loaded lifecycle events on the rebuilt surface.
    readyLoggedRef.current = false;
    loadedLoggedRef.current = false;
    readyAtRef.current = null;
    if (loadedTimeoutTimerRef.current) {
      clearTimeout(loadedTimeoutTimerRef.current);
      loadedTimeoutTimerRef.current = null;
    }
    setSurfaceKey((k) => k + 1);
    logEvent('map_surface_retry', { remountUsed: true });
  }, [remountUsed]);

  const mapFallback = (
    <View style={styles.mapFallback} accessibilityRole="alert">
      <Text style={styles.mapFallbackTitle}>{t('interaction.mapFailed')}</Text>
      {!remountUsed ? (
        <Pressable
          onPress={handleReloadMap}
          style={({ pressed }) => [styles.mapFallbackBtn, pressed && styles.mapFallbackBtnPressed]}
          accessibilityRole="button"
          accessibilityLabel={t('interaction.mapReload')}
        >
          <Text style={styles.mapFallbackBtnText}>{t('interaction.mapReload')}</Text>
        </Pressable>
      ) : null}
      {onRequestGoHome ? (
        <Pressable
          onPress={onRequestGoHome}
          style={({ pressed }) => [
            styles.mapFallbackBtn,
            styles.mapFallbackBtnSecondary,
            pressed && styles.mapFallbackBtnPressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={t('interaction.mapGoHome')}
        >
          <Text style={styles.mapFallbackBtnTextSecondary}>{t('interaction.mapGoHome')}</Text>
        </Pressable>
      ) : null}
    </View>
  );

  const mapContent = !mapMounted ? null : showFallback ? mapFallback : (
    <MapSubtreeBoundary
      resetKey={surfaceKey}
      onError={handleMapSubtreeError}
      fallback={mapFallback}
    >
    <View style={MAP_CONTAINER_STYLE} pointerEvents="box-none">
    <FrozenWhileHidden frozen={hidden}>
    <MapView
      testID="group-map-native"
      // Remount when the theme's light/dark changes so Apple Maps picks up the
      // new `userInterfaceStyle` from a fresh mount (the prop alone is not
      // re-applied to an already-rendered map under the new architecture).
      // surfaceKey allows a single user-driven remount after map subtree failure.
      key={`${mapInterfaceStyle}-${surfaceKey}`}
      ref={mapRef}
      style={StyleSheet.absoluteFill}
      // Provider, transit defaults, MapKit chrome, lifecycle callbacks and
      // platform-owned location callbacks come from the native boundary.
      {...(mapViewProps as Record<string, unknown>)}
      initialRegion={mapInitialRegion}
      initialCamera={cameraState?.current.camera}
      userInterfaceStyle={mapInterfaceStyle}
      // Continuous local blue-dot from device GPS (offline). Self is not drawn
      // as a flock emoji pin — that would lag on cloud upload cadence.
      // Off while frozen so MapKit's own location manager stays idle in background.
      showsUserLocation={showsUserLocation && !hidden}
      showsMyLocationButton={false}
      showsCompass={!homePresentation && (mapChrome.compassVisible ?? true)}
      appleLogoInsets={appleLogoInsets}
      mapPadding={homePresentation ? homeMapPadding : undefined}
      onPress={hasHomePresentation ? handleMapPress : undefined}
      pitchEnabled
      rotateEnabled
      // iOS MapKit + Android Google Maps share this path. Callers stage the
      // search-style confirm card (name only) — keep this handler lean.
      onLongPress={handleMapLongPress}
      // Help long-press win over pan on both platforms (esp. iOS MapKit).
      moveOnMarkerPress={false}
      onRegionChangeComplete={handleRegionChangeComplete}
    >
      {homePresentation?.arrivalArea ? <ArrivalAreaCircle {...homePresentation.arrivalArea} /> : null}
      {footprints && footprints.length > 1 ? (
        <>
          <Polyline
            coordinates={footprints as Coordinates[]}
            strokeColor={FOOTPRINT_HALO_COLOR}
            strokeWidth={FOOTPRINT_HALO_WIDTH}
            lineCap="round"
            lineJoin="round"
            lineDashPattern={FOOTPRINT_DOTS}
          />
          <Polyline
            testID="group-map-footprints"
            coordinates={footprints as Coordinates[]}
            strokeColor={FOOTPRINT_COLOR}
            strokeWidth={FOOTPRINT_WIDTH}
            lineCap="round"
            lineJoin="round"
            lineDashPattern={FOOTPRINT_DOTS}
          />
        </>
      ) : null}
      {displayRoute.length > 1 ? (
        <Polyline
          coordinates={displayRoute}
          strokeColor={routeColor ?? colors.accent}
          strokeWidth={5}
          lineCap="round"
          lineJoin="round"
        />
      ) : null}

      {mergedMarkers.map((marker) => {
        const stayLabel = stayCalloutLabel ?? 'Stay';
        if (marker.kind === 'daily_accommodation') {
          const dayNum = marker.day || 1;
          const fakeDest = stayDestinationsById.get(marker.id);
          if (!fakeDest) return null;
          return (
            <DestinationMarker
              key={marker.id}
              dest={fakeDest}
              bgColor={homePresentation?.dayColor(dayNum) ?? getColorForDay(dayNum, dayColors)}
              homeMode={hasHomePresentation}
              homeCurrent={false}
              onHomeStopPress={hasHomePresentation ? handleHomeStopPress : undefined}
              styles={styles}
              isActiveTarget={false}
              isCompleted={false}
              reduceMotion={reduceMotion}
              appActive={allowMarkerMotion}
              calloutDescription={stayMarkerDescription(dayNum, stayLabel)}
            />
          );
        }
        const dest = destinationById.get(marker.id);
        if (!dest) return null;
        // Every destination uses its trip-day color; emoji remains per-stop.
        const bgColor = homePresentation ? homePresentation.dayColor(dest.day)
          : dest.kind === 'accommodation'
            ? getColorForDay(dest.day, dayColors)
            : destinationMarkerColor(dest, dayColors);
        const isCompleted = completedDestinationIds instanceof Set
          ? completedDestinationIds.has(dest.id)
          : Boolean(
              completedDestinationIds
              && (completedDestinationIds as readonly string[]).includes(dest.id),
            );
        const isActiveTarget =
          !isCompleted && activeDestinationId != null && dest.id === activeDestinationId;
        return (
          <DestinationMarker
            key={dest.id}
            dest={dest}
            bgColor={bgColor}
            homeMode={hasHomePresentation}
            homeCurrent={hasHomePresentation && homePresentation?.currentStopId === dest.id}
            onHomeStopPress={hasHomePresentation ? handleHomeStopPress : undefined}
            styles={styles}
            isActiveTarget={isActiveTarget}
            isCompleted={isCompleted}
            reduceMotion={reduceMotion}
            appActive={allowMarkerMotion}
            calloutDescription={
              dest.kind === 'accommodation'
                ? stayMarkerDescription(dest.day, stayLabel)
                : undefined
            }
          />
        );
      })}

      {pendingPlace && (
        <PendingPlaceMarker
          pendingPlace={pendingPlace}
          accent={routeColor ?? colors.accent}
          styles={styles}
        />
      )}

      {members.map((m) => {
        if (!m.coordinates && m.userId !== currentUserId) return null;
        const isSelf = currentUserId === m.userId;
        if (isSelf && (showsUserLocation || !selfCoordinates)) return null;
        return (
          <MemberMarker
            key={m.userId}
            member={isSelf && selfCoordinates ? { ...m, coordinates: selfCoordinates } : m}
            appActive={allowMarkerMotion}
            reduceMotion={reduceMotion}
            accent={colors.accent}
            home={hasHomePresentation}
            subgroupColor={m.subgroupId ? homePresentation?.subgroupColors.get(m.subgroupId) : undefined}
            minAnimateMeters={markerMinAnimateMeters}
            allowSmooth={allowSmoothMemberMotion}
            styles={styles}
          />
        );
      })}
      {homePresentation?.command ? (
        <Marker coordinate={homePresentation.command.coordinates} anchor={ANCHOR_COMMAND} zIndex={8} tappable={false}>
          <View style={homeMapStyles.bubble}>
            <Text numberOfLines={1} style={homeMapStyles.bubbleText}>{homePresentation.command.text}</Text>
          </View>
        </Marker>
      ) : null}
    </MapView>
    </FrozenWhileHidden>
    {surface === 'revealing' ? <>
      <View testID="group-map-reveal-cover" pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: MAP_REVEAL_COVER[mapInterfaceStyle] }]} />
      <GroupMapRevealTimeout onReveal={revealMap} />
    </> : null}
    </View>
    </MapSubtreeBoundary>
  );
  return <>
    {commitMeter}
    <GroupMapAccessibility setReduceMotion={setReduceMotion} />
    <GroupMapWorkload mapMounted={mapMounted} allowMarkerMotion={allowMarkerMotion} memberCount={members.length}
      destinationCount={mergedMarkers.length} routePointCount={routePoints?.length} displayedPointCount={displayRoute.length} />
    <GroupMapNativeReadiness key={String(mapMounted)} mapMounted={mapMounted} loadedTimeoutTimerRef={loadedTimeoutTimerRef}
      readyLoggedRef={readyLoggedRef} loadedLoggedRef={loadedLoggedRef} />
    <GroupMapCameraFraming appActive={appActive} fallbackCenter={fallbackCenter} gathering={gathering} latOffset={latOffset}
      mapRef={mapRef} centeredModeRef={centeredModeRef} />
    {hidden && surface !== 'released' ? <GroupMapMemoryRelease onRelease={releaseMap} /> : null}
    {mapContent}
  </>;

});

const ITINERARY_MARKER_SCALE = 1 / 1.25;

const homeMapStyles = StyleSheet.create({
  markerHolder: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  markerHalo: { position: 'absolute', width: 48 * ITINERARY_MARKER_SCALE, height: 48 * ITINERARY_MARKER_SCALE,
    borderRadius: 24 * ITINERARY_MARKER_SCALE },
  pin: { width: 26 * ITINERARY_MARKER_SCALE, height: 26 * ITINERARY_MARKER_SCALE, borderRadius: 13 * ITINERARY_MARKER_SCALE,
    borderWidth: 2 * ITINERARY_MARKER_SCALE, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  currentPin: { width: 36 * ITINERARY_MARKER_SCALE, height: 36 * ITINERARY_MARKER_SCALE, borderRadius: 18 * ITINERARY_MARKER_SCALE },
  emoji: { fontSize: 13 * ITINERARY_MARKER_SCALE },
  currentEmoji: { fontSize: 18 * ITINERARY_MARKER_SCALE },
  member: { width: 38, height: 38, borderRadius: 19 },
  bubble: { borderRadius: 16, backgroundColor: '#fff', paddingVertical: 7, paddingHorizontal: 13, maxWidth: 200 },
  bubbleText: { color: '#111', fontWeight: '800', fontSize: APP_TEXT_SIZE.caption },
});

const makeStyles = (colors: Palette) => StyleSheet.create({
  // Small Apple-Maps-style place disc — accent circle, white ring, flag glyph.
  gatherMarker: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2.5,
    borderColor: '#fff',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 3,
    shadowOffset: { width: 0, height: 1 },
    elevation: 4,
  },
  gatherMarkerEmoji: {
    fontSize: 13,
    lineHeight: 16,
    textAlign: 'center',
  },
  // Active target only — soft glow between pulses (not continuous bitmap tracking).
  gatherMarkerActive: {
    shadowColor: colors.accent,
    shadowOpacity: 0.55,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
    elevation: 6,
  },
  // Completed stops: strip active + base chrome — no glow/elevation/shadow.
  // Base gatherMarker still has shadow*; override every shadow field so iOS
  // does not keep residual shadow from the base style (field-test residual).
  gatherMarkerCompleted: {
    opacity: 0.72,
    shadowColor: 'transparent',
    shadowOpacity: 0,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 0 },
    elevation: 0,
  },
  pinWrap: { alignItems: 'center', gap: 4 },
  pinLabel: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: 'rgba(16,20,28,0.6)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  pinLabelText: { fontSize: APP_TEXT_SIZE.caption, fontWeight: '600', color: '#fff' },
  memberPin: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  memberPinLeader: {
    shadowColor: colors.accent,
    shadowOpacity: 0.7,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 0 },
  },
  memberInitial: { color: '#fff', fontWeight: '600', fontSize: APP_TEXT_SIZE.caption },
  // Fixed glyph size — HitherText typeRole="emoji" disables Dynamic Type.
  memberEmoji: { fontSize: 20 },
  mapFallback: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    backgroundColor: '#0E1320',
    gap: 12,
  },
  mapFallbackTitle: {
    fontSize: APP_TEXT_SIZE.caption,
    fontWeight: '600',
    color: '#F5F7FB',
    marginBottom: 8,
    textAlign: 'center',
  },
  mapFallbackBtn: {
    minWidth: 180,
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 12,
    backgroundColor: colors.accent,
    alignItems: 'center',
  },
  mapFallbackBtnSecondary: {
    backgroundColor: 'transparent',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.28)',
  },
  mapFallbackBtnPressed: {
    opacity: 0.85,
  },
  mapFallbackBtnText: {
    fontSize: APP_TEXT_SIZE.caption,
    fontWeight: '600',
    color: '#1A1206',
  },
  mapFallbackBtnTextSecondary: {
    fontSize: APP_TEXT_SIZE.caption,
    fontWeight: '600',
    color: '#F5F7FB',
  },
});

export default React.memo(GroupMap);
