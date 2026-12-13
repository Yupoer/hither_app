/**
 * Standalone RN entry for the visual-verify iOS simulator adapter (run via scripts/sim-verify/run.mjs).
 * Not part of the shipped app: the adapter bundles this file with `expo export:embed` and swaps it into a Release sim app.
 *
 * - Modes: launch argument `-HitherDemoMode ipad[,duo-unfolded,duo-folded,stage-manager]`; a list runs back to back in one session.
 * - Markers via console.error (Release only surfaces errors): `[simv] <mode> sync` (magenta flash laid out),
 *   `[simv] <mode> <step> <durationMs> probes=<ms,...>` (action fired), `[simv] <mode> done`,
 *   `[simv] metric <mode>.<name> <value> pass=<0|1> expect="..."`. Probes are ms after the visual onset detected in the video.
 * - Fake window sizes (Dimensions.set) emulate Duo / Stage Manager on the iPad simulator.
 * Touches are scripted here because AXe / XcodeBuildMCP taps do not reliably reach the sim app.
 * Typecheck: `node node_modules/typescript/bin/tsc -p scripts/sim-verify/demo-entry.tsconfig.json` (not part of the app tsconfig).
 */
import { registerRootComponent } from 'expo';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Appearance, Dimensions, Settings, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import Reanimated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { StatusBar } from 'expo-status-bar';
import GroupMap, { type GroupMapHandle } from '../../src/components/GroupMap';
import { D6HomeChrome, D6_ACCENT, useD6Numbers, type D6Pane } from '../../src/screens/MapScreen/components/D6HomeChrome';
import { D6RoutePane } from '../../src/screens/MapScreen/components/D6RoutePane';
import { D6MembersPane, createSelfSampleSource } from '../../src/screens/MapScreen/components/D6MembersPane';
import { RollCallModal } from '../../src/screens/MapScreen/components/RollCallModal';
import HomeSettings, { type SettingsPage } from '../../src/screens/MapScreen/components/HomeSettings';
import { PreferencesProvider } from '../../src/state/PreferencesContext';
import { SessionContext, type SessionContextValue } from '../../src/state/SessionContext';
import { EMPTY_PREMIUM_PROJECTION } from '../../src/entitlements';
import { translate, type TranslationKey } from '../../src/i18n';
import { useMountEffect } from '../../src/hooks/useMountEffect';
import {
  ADAPTIVE_STAGE_MIN_HEIGHT,
  ADAPTIVE_STAGE_MIN_WIDTH,
  ADAPTIVE_WIDE_MIN_HEIGHT,
  ADAPTIVE_WIDE_MIN_WIDTH,
  computeAdaptiveLayout,
} from '../../src/utils/adaptiveLayout';
import { buildRollCall } from '../../src/utils/rollCall';
import { ROLL_CALL_DEMO_DURATION_MS, ROLL_CALL_DEMO_ORIGIN, rollCallDemoMembers } from '../../src/utils/rollCallDemo';
import { ARRIVAL_RADIUS_M } from '../../src/utils/journeyProgress';
import type { Destination, Group, MemberLocation, User } from '../../src/types';

Appearance.setColorScheme('dark');

const ORIGIN = { latitude: 25.0339, longitude: 121.5645 };
const NOW = Date.now();
const MEET_AT = new Date(NOW + 12 * 60_000).toISOString();

const DEMO_USER: User = {
  id: 'demo-me',
  name: '小狐狸',
  email: 'demo@hither.app',
  avatar: '🦊',
  avatarColor: '#F3C443',
  provider: 'apple',
  createdAt: new Date(NOW - 86_400_000).toISOString(),
};

const DEMO_GROUP: Group = {
  id: '00000000-0000-4000-8000-000000000001',
  name: '台北散步團',
  avatar: '🦊',
  avatarColor: '#F3C443',
  inviteCode: 'DEMO42',
  createdBy: 'demo-me',
  createdAt: new Date(NOW - 3600_000).toISOString(),
  journeyStatus: 'paused',
  departureDate: '2026-12-13',
  tripDays: 2,
  stragglerAlerts: false,
  stragglerThresholdM: 300,
};

const DEMO_STOPS: Destination[] = [
  {
    id: 'stop-1',
    title: '台北 101 觀景台',
    coordinates: { latitude: 25.0339, longitude: 121.5645 },
    emoji: '🏙️',
    day: 1,
    order: 0,
    meetAt: MEET_AT,
    meetRedMinutes: 15,
  },
  {
    id: 'stop-2',
    title: '象山親山步道',
    coordinates: { latitude: 25.0273, longitude: 121.5712 },
    emoji: '🥾',
    day: 1,
    order: 1,
  },
  {
    id: 'stop-3',
    title: '饒河街觀光夜市',
    coordinates: { latitude: 25.0509, longitude: 121.5775 },
    emoji: '🏮',
    day: 1,
    order: 2,
  },
];

const DEMO_MEMBERS: MemberLocation[] = [
  { userId: 'demo-me', name: '小狐狸', role: 'leader', status: 'active', avatar: '🦊', avatarColor: '#F3C443', coordinates: { latitude: 25.0338, longitude: 121.5642 }, sharingEnabled: true, lastUpdated: new Date(NOW - 8_000).toISOString() },
  { userId: 'm2', name: '曉雯', role: 'follower', status: 'active', avatar: '🐑', avatarColor: '#7AD3A8', coordinates: { latitude: 25.0341, longitude: 121.5648 }, sharingEnabled: true, lastUpdated: new Date(NOW - 15_000).toISOString() },
  { userId: 'm3', name: '阿福', role: 'follower', status: 'active', avatar: '🐻', avatarColor: '#8FB2FF', coordinates: { latitude: 25.0365, longitude: 121.5621 }, sharingEnabled: true, lastUpdated: new Date(NOW - 45_000).toISOString() },
  { userId: 'm4', name: '奇奇', role: 'follower', status: 'active', avatar: '🐰', avatarColor: '#F7A1C4', coordinates: { latitude: 25.0312, longitude: 121.5678 }, sharingEnabled: true, lastUpdated: new Date(NOW - 18 * 60_000).toISOString() },
];

const FLOCK = [
  { userId: 'demo-me', name: '小狐狸', avatar: '🦊', color: '#F3C443', dist: '已到', arrived: true, isLeader: true, sharingEnabled: true, lastUpdated: new Date(NOW - 8_000).toISOString() },
  { userId: 'm2', name: '曉雯', avatar: '🐑', color: '#7AD3A8', dist: '35m', arrived: true, isLeader: false, sharingEnabled: true, lastUpdated: new Date(NOW - 15_000).toISOString() },
  { userId: 'm3', name: '阿福', avatar: '🐻', color: '#8FB2FF', dist: '380m', arrived: false, isLeader: false, sharingEnabled: true, lastUpdated: new Date(NOW - 45_000).toISOString() },
  { userId: 'm4', name: '奇奇', avatar: '🐰', color: '#F7A1C4', dist: '520m', arrived: false, isLeader: false, sharingEnabled: true, lastUpdated: new Date(NOW - 18 * 60_000).toISOString() },
];

const ROUTE_POINTS = [
  { latitude: 25.0338, longitude: 121.5642 },
  { latitude: 25.0339, longitude: 121.5645 },
  { latitude: 25.0305, longitude: 121.5681 },
  { latitude: 25.0273, longitude: 121.5712 },
];

const EMPTY_INBOX = new Map<string, { count: number }>();
const EMPTY_SUGGESTIONS: readonly never[] = [];
const EMPTY_ACCOMMODATIONS: readonly never[] = [];
const EMPTY_SUBGROUPS: readonly never[] = [];
const EMPTY_INVITES: readonly never[] = [];
const STATUS_ITEMS = [
  { id: 'follow', title: '跟隨隊伍' },
  { id: 'solo', title: '暫時離隊' },
  { id: 'stealth', title: '暫停位置分享' },
] as const;

const noopAsync = async () => undefined;
const DEMO_SESSION: SessionContextValue = {
  user: DEMO_USER,
  membership: { group: DEMO_GROUP, role: 'leader' },
  initializing: false,
  isAnonymous: false,
  isPro: false,
  tripEntitlement: null,
  premiumProjection: EMPTY_PREMIUM_PROJECTION,
  isPasswordRecovery: false,
  passwordRecoverySuccess: false,
  signIn: async () => DEMO_USER,
  signInWithGoogle: async () => DEMO_USER,
  signInWithApple: async () => DEMO_USER,
  linkWithGoogle: async () => DEMO_USER,
  linkWithApple: async () => DEMO_USER,
  signInWithEmail: async () => DEMO_USER,
  signUpWithEmail: async () => ({ status: 'signed_in', user: DEMO_USER }),
  requestPasswordReset: noopAsync,
  completePasswordRecovery: noopAsync,
  resendSignupConfirmation: noopAsync,
  clearPasswordRecovery: () => undefined,
  signOut: noopAsync,
  deleteAccount: noopAsync,
  upgradeToEmailAccount: noopAsync,
  updateNickname: noopAsync,
  updateProfile: noopAsync,
  customQuickCommands: [null, null, null],
  customQuickCommand: null,
  setCustomQuickCommand: noopAsync,
  setMembership: () => undefined,
  leaveGroup: () => undefined,
  refreshProfile: noopAsync,
  refreshEntitlement: async () => null,
  ensurePremiumAccess: async () => false,
};

const t = (key: TranslationKey, params?: Record<string, string | number>) => translate('zh', key, params);

function setVirtualWindow(width: number, height: number) {
  const current = Dimensions.get('window');
  const dims = { width, height, scale: current.scale || 2, fontScale: current.fontScale || 1 };
  Dimensions.set({ window: dims, screen: dims });
}

interface TouchIndicator {
  id: number;
  x: number;
  y: number;
  toX?: number;
  toY?: number;
  durationMs?: number;
}

function TouchCue({ cue }: { cue: TouchIndicator | null }) {
  const x = useSharedValue(cue?.x ?? -100);
  const y = useSharedValue(cue?.y ?? -100);
  const opacity = useSharedValue(0);
  const scale = useSharedValue(0.7);
  const cueId = cue?.id ?? -1;

  useEffect(() => {
    if (!cue) return undefined;
    const moveMs = cue.durationMs ?? 320;
    x.set(cue.x);
    y.set(cue.y);
    opacity.set(0.95);
    scale.set(0.85);
    if (cue.toX != null && cue.toY != null) {
      x.set(withTiming(cue.toX, { duration: moveMs }));
      y.set(withTiming(cue.toY, { duration: moveMs }));
      scale.set(withTiming(1.05, { duration: moveMs }));
    } else {
      scale.set(withTiming(1.25, { duration: 240 }));
    }
    const timer = setTimeout(() => {
      opacity.set(withTiming(0, { duration: 180 }));
    }, moveMs);
    return () => clearTimeout(timer);
    // Replays only when a new cue id arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cueId]);

  const style = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [
      { translateX: x.get() - 22 },
      { translateY: y.get() - 22 },
      { scale: scale.get() },
    ],
  }));

  return (
    <Reanimated.View pointerEvents="none" style={[styles.touchCue, style]}>
      <View style={styles.touchCueInner} />
    </Reanimated.View>
  );
}

function AdaptiveDemoContent({
  hasStop,
  pane,
  setPane,
  settingsOpen,
  setSettingsOpen,
  settingsPage,
  rollCallStart,
  setRollCallStart,
  rollCallNow,
  topHeight,
  setTopHeight,
  cue,
}: {
  hasStop: boolean;
  pane: D6Pane | null;
  setPane: (p: D6Pane | null) => void;
  settingsOpen: boolean;
  setSettingsOpen: (v: boolean) => void;
  settingsPage: SettingsPage;
  rollCallStart: number | null;
  setRollCallStart: (v: number | null) => void;
  rollCallNow: number;
  topHeight: number;
  setTopHeight: (v: number) => void;
  cue: TouchIndicator | null;
}) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const mapRef = useRef<GroupMapHandle>(null);
  const displayFont = useD6Numbers(true);
  const celebration = useSharedValue(0);
  const selfSample = useMemo(() => {
    const src = createSelfSampleSource();
    // eslint-disable-next-line react-hooks/purity -- demo-only seed timestamp
    src.publish(Date.now() - 5_000);
    return src;
  }, []);

  const layout = useMemo(
    () => computeAdaptiveLayout({
      width,
      height,
      insets: { top: insets.top, right: insets.right, bottom: insets.bottom, left: insets.left },
    }),
    [width, height, insets.top, insets.right, insets.bottom, insets.left],
  );

  const activeStop = hasStop ? DEMO_STOPS[0] : null;
  const stops = hasStop ? DEMO_STOPS : [];
  const rollCall = rollCallStart != null
    ? buildRollCall(rollCallDemoMembers(rollCallNow - rollCallStart, rollCallNow), ROLL_CALL_DEMO_ORIGIN.coordinates, rollCallNow, ARRIVAL_RADIUS_M)
    : null;

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <GroupMap
        ref={mapRef}
        members={DEMO_MEMBERS}
        gathering={activeStop ?? undefined}
        destinations={stops}
        currentUserId="demo-me"
        initialCenter={ORIGIN}
        routePoints={hasStop ? ROUTE_POINTS : undefined}
        selfCoordinates={DEMO_MEMBERS[0].coordinates}
        routeColor={D6_ACCENT}
        topOverlap={layout.wide ? layout.mapSafePadding.top : 150}
        bottomOverlap={layout.wide ? layout.mapSafePadding.bottom : 130}
        leftOverlap={layout.wide ? layout.mapSafePadding.left : undefined}
        rightOverlap={layout.wide ? layout.mapSafePadding.right : undefined}
        homePresentation={{
          currentStopId: activeStop?.id,
          dayColor: () => '#4C6FFF',
          subgroupColors: new Map<string, string>(),
          onStopPress: () => undefined,
          onBlankPress: () => setPane(null),
        }}
      />
      <D6HomeChrome
        zh
        pane={pane}
        onPaneChange={setPane}
        stop={activeStop}
        phase={hasStop ? 'ready' : 'empty'}
        canLead
        travelMode="walk"
        distance={hasStop ? 420 : null}
        eta={hasStop ? 360 : null}
        arrived={2}
        total={4}
        asked={false}
        busy={false}
        progress={null}
        reduceMotion={false}
        displayFont={displayFont}
        marqueeEnabled={false}
        marqueeSpeed={30}
        selfEmoji="🦊"
        selfColor="#F3C443"
        statusColor="#34C759"
        teamEmoji="🦊"
        teamColor="#F3C443"
        commandsPresented={false}
        celebration={celebration}
        onAction={() => undefined}
        onStop={async () => true}
        onProfile={() => setSettingsOpen(true)}
        onCommands={() => undefined}
        onFit={() => mapRef.current?.fitToMembers()}
        onLocate={() => mapRef.current?.centerOn(ORIGIN)}
        onTopHeight={setTopHeight}
        itinerary={
          <D6RoutePane
            accent={D6_ACCENT}
            displayFont={displayFont}
            destinations={stops}
            dailyAccommodations={EMPTY_ACCOMMODATIONS}
            departureDate="2026-12-13"
            tripDays={2}
            selectedDay={1}
            onSelectDay={() => undefined}
            activeDestinationId={activeStop?.id}
            canEdit
            canEditDates
            dayColors={{}}
            onDayColor={() => undefined}
            suggestions={EMPTY_SUGGESTIONS}
            onSuggestion={() => undefined}
            onOpenStop={() => undefined}
            onAdd={() => undefined}
            onImport={() => undefined}
            onReorder={async () => true}
            onDelete={async () => true}
            onTripDetails={async () => true}
            onAccommodation={async () => true}
          />
        }
        team={
          <D6MembersPane
            selfSample={selfSample}
            accent={D6_ACCENT}
            onAccent="#fff"
            group={DEMO_GROUP}
            displayFont={displayFont}
            flock={FLOCK}
            myUserId="demo-me"
            myStatusKind="follow"
            sharingEnabled
            statusMenuItems={STATUS_ITEMS}
            applyPresenceMacroKind={async () => true}
            onEnableSharing={async () => true}
            onTemporarilyLeave={async () => true}
            mySubgroupId={undefined}
            subgroups={EMPTY_SUBGROUPS}
            pendingInvites={EMPTY_INVITES}
            sentInvites={EMPTY_INVITES}
            coordination={{ requests: [], respond: async () => true, busyRequestId: null, error: null }}
            onOpenTeamSettings={() => undefined}
            onInviteTeam={() => undefined}
            onAcceptInvite={async () => undefined}
            onDeclineInvite={async () => undefined}
            onInviteToSubgroup={() => undefined}
            onLeaveSubgroup={async () => true}
            onStartSplit={() => undefined}
            selectedMemberIds={null}
            onToggleMember={() => undefined}
            onLocateMember={() => undefined}
            memberInbox={EMPTY_INBOX}
            onOpenMemberInbox={() => undefined}
          />
        }
      />
      <HomeSettings
        visible={settingsOpen}
        initialPage={settingsPage}
        group={DEMO_GROUP}
        memberCount={FLOCK.length}
        profileStatusColor="#34C759"
        isLeader
        renderStore={() => null}
        onClose={() => setSettingsOpen(false)}
        onConfirmLeave={() => undefined}
        onConfirmSignOut={() => undefined}
        onOpenFeedback={() => undefined}
        onAccountDeleted={() => undefined}
        onConfirmResetPrefs={() => undefined}
        onArchiveAllForTest={() => undefined}
        onOpenPaywall={() => undefined}
        styles={{}}
      />
      {rollCall && rollCallStart != null ? (
        <RollCallModal
          originTitle={ROLL_CALL_DEMO_ORIGIN.title}
          rollCall={rollCall}
          meetAtMs={rollCallStart + ROLL_CALL_DEMO_DURATION_MS + 3 * 60_000}
          nowMs={rollCallNow}
          isLeader
          canReportLate={false}
          gatheringHeight={topHeight}
          t={t}
          onPostpone={() => setRollCallStart(null)}
          onDepart={() => setRollCallStart(null)}
          onRunningLate={() => undefined}
          onClosed={() => setRollCallStart(null)}
        />
      ) : null}
      <TouchCue cue={cue} />
    </View>
  );
}

type Mode = 'ipad' | 'duo-unfolded' | 'duo-folded' | 'stage-manager';
const MODES: readonly Mode[] = ['ipad', 'duo-unfolded', 'duo-folded', 'stage-manager'];

// Modes come from the launch argument `-HitherDemoMode ipad[,duo-folded,...]` (xcrun simctl launch ... -HitherDemoMode ipad),
// which iOS exposes through NSUserDefaults. One bundle serves every mode; a list runs the modes back to back in one app session.
const requestedModes = String(Settings.get('HitherDemoMode') ?? 'ipad').split(',').filter((m): m is Mode => (MODES as readonly string[]).includes(m));
const SEQUENCE: Mode[] = requestedModes.length ? requestedModes : ['ipad'];
const REAL_WINDOW = Dimensions.get('window');
// Pause between modes so the runner can stop one recording and start the next before the next sync flash.
const SESSION_GAP_MS = 2600;

const FLASH_HOLD_MS = 300;

// The flash is a separate, light commit shown after the first map frame (Maps init blocks the main thread and would swallow a flash
// in the first commit); the timeline starts when it is laid out.
const FLASH_DELAY_MS = 600;
let beginTimeline: (() => void) | null = null;
const CUE_LEAD_MS = 350;

/** Console markers the visual-verify iOS adapter streams from `simctl log stream`. Release builds only surface console.error. */
function markFor(mode: Mode, step: string, durationMs?: number, probes?: number[]) {
  const tail = durationMs == null ? '' : ` ${durationMs}${probes ? ` probes=${probes.join(',')}` : ''}`;
  console.error(`[simv] ${mode} ${step}${tail}`);
}

function metricFor(mode: Mode, name: string, value: number | string, pass: boolean, expect: string) {
  console.error(`[simv] metric ${mode}.${name} ${value} pass=${pass ? 1 : 0} expect=${JSON.stringify(expect)}`);
}

interface Step {
  name: string;
  /** Action time in ms after the sync flash was laid out. */
  at: number;
  /** Frame offsets in ms after the animation's visual onset (detected in the video); chosen to bracket the animation. */
  probes: number[];
  /** No visual change expected (baseline frame only). */
  still?: boolean;
  /** Touch cue shown CUE_LEAD_MS (or cueLead) before the action: [x, y, toX?, toY?, ms?]. */
  cue?: [number, number, number?, number?, number?];
  cueLead?: number;
  run?: () => void;
}

function SyncFlash({ onShown }: { onShown: () => void }) {
  return <View pointerEvents="none" onLayout={onShown} style={styles.syncFlash} />;
}

function DemoOrchestrator({ mode: DEMO_MODE, onDone }: { mode: Mode; onDone: () => void }) {
  const insets = useSafeAreaInsets();
  const mark = (step: string, durationMs?: number, probes?: number[]) => markFor(DEMO_MODE, step, durationMs, probes);
  const metric = (name: string, value: number | string, pass: boolean, expect: string) => metricFor(DEMO_MODE, name, value, pass, expect);
  const initialSize = DEMO_MODE === 'duo-unfolded'
    ? { width: 951, height: 669 }
    : DEMO_MODE === 'duo-folded'
      ? { width: 466, height: 678 }
      : DEMO_MODE === 'stage-manager'
        ? { width: 1080, height: 740 }
        : null;

  const [frameSize, setFrameSize] = useState(initialSize);
  const [stageNote, setStageNote] = useState<string | null>(null);
  const [hasStop, setHasStop] = useState(DEMO_MODE === 'stage-manager');
  const [pane, setPane] = useState<D6Pane | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsPage, setSettingsPage] = useState<SettingsPage>('profile');
  const [rollCallStart, setRollCallStart] = useState<number | null>(null);
  const [rollCallNow, setRollCallNow] = useState(() => Date.now());
  const [topHeight, setTopHeight] = useState(104);
  const [cue, setCue] = useState<TouchIndicator | null>(null);
  const [flashOn, setFlashOn] = useState(false);
  const cueSeq = useRef(0);
  const syncMarked = useRef(false);

  const onFlashShown = () => {
    if (syncMarked.current) return;
    syncMarked.current = true;
    mark('sync');
    beginTimeline?.();
  };

  useMountEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const intervals: ReturnType<typeof setInterval>[] = [];
    const schedule = (ms: number, fn: () => void) => { timers.push(setTimeout(fn, ms)); };
    const showCue = (x: number, y: number, toX?: number, toY?: number, durationMs?: number) => {
      cueSeq.current += 1;
      setCue({ id: cueSeq.current, x, y, toX, toY, durationMs });
    };

    setVirtualWindow(initialSize?.width ?? REAL_WINDOW.width, initialSize?.height ?? REAL_WINDOW.height);
    schedule(FLASH_DELAY_MS, () => setFlashOn(true));
    const begin = () => {
      const layoutMetric = (label: string, width: number, height: number, check: (l: ReturnType<typeof computeAdaptiveLayout>) => [boolean, string]) => {
        const l = computeAdaptiveLayout({ width, height, insets });
        const [pass, expect] = check(l);
        metric(`${label}.panelWidth`, l.panelWidth, pass, `${expect} (mode=${l.mode} tier=${l.tier} lowHeight=${l.lowHeight})`);
      };

      let steps: Step[] = [];

      const GLIDE = [0, 33, 67, 133, 300];
      // Swap = phase 1 (outgoing slides right on top, 150ms) + phase 2 (tucks under the incoming pane, fades late, ~300ms).
      const SWAP = [0, 70, 160, 280, 420];
      const MORPH = [0, 100, 220, 400];
      // Duo folded dock/card slides: denser, to show the slide itself rather than only its end states.
    const FOLD_SLIDE = [0, 50, 100, 170, 260, 420, 650];
      const rollCall = () => {
        setPane(null);
        const started = Date.now();
        setRollCallStart(started);
        setRollCallNow(started);
      };

      if (DEMO_MODE === 'ipad') {
        steps = [
          { name: 'baseline-empty', at: 400, probes: [100], still: true },
          // Pane first opens from the left / top-left, never from the bottom-right buttons.
          { name: 'open-itinerary-first', at: 1000, probes: GLIDE, cue: [1319, 805], run: () => setPane('itinerary') },
          // Very first itinerary -> team switch must swap, not pop.
          { name: 'swap-to-team-first', at: 2700, probes: SWAP, cue: [1319, 865], run: () => setPane('team') },
          { name: 'swap-to-itinerary', at: 3800, probes: SWAP, cue: [1319, 805], run: () => setPane('itinerary') },
          // Empty itinerary collapses into the round button with the morph.
          { name: 'collapse-empty-morph', at: 4900, probes: MORPH, cue: [1319, 805], run: () => setPane(null) },
          // Second open (pane already mounted): a clean glide in from the left, unlike the first, cold mount.
          { name: 'open-itinerary-warm', at: 6000, probes: GLIDE, cue: [1319, 805], run: () => setPane('itinerary') },
          // iPad keeps the itinerary expanded full-height once a stop exists.
          { name: 'stop-active', at: 7100, probes: [300], run: () => { setHasStop(true); setPane(null); } },
          { name: 'swap-to-team-stop', at: 8900, probes: SWAP, cue: [1319, 865], run: () => setPane('team') },
          // Wide Settings sidebar: monochrome icons, concentric 38pt close button.
          { name: 'settings-open', at: 10000, probes: [100, 500], cue: [912, 958], run: () => { setSettingsPage('appearance'); setSettingsOpen(true); } },
          { name: 'settings-close', at: 11600, probes: [350], run: () => setSettingsOpen(false) },
          { name: 'rollcall-open', at: 12100, probes: [200, 900], run: rollCall },
        ];
      } else if (DEMO_MODE === 'duo-unfolded') {
        steps = [
          { name: 'baseline-empty', at: 400, probes: [100], still: true },
          { name: 'open-itinerary-first', at: 1000, probes: GLIDE, cue: [908, 454], run: () => setPane('itinerary') },
          { name: 'swap-to-team-first', at: 2700, probes: SWAP, cue: [908, 514], run: () => setPane('team') },
          { name: 'swap-to-itinerary', at: 3800, probes: SWAP, cue: [908, 454], run: () => setPane('itinerary') },
          { name: 'collapse-empty-morph', at: 4900, probes: MORPH, cue: [908, 454], run: () => setPane(null) },
          { name: 'open-itinerary-warm', at: 6000, probes: GLIDE, cue: [908, 454], run: () => setPane('itinerary') },
          { name: 'stop-active', at: 7100, probes: [300], run: () => { setHasStop(true); setPane(null); } },
          { name: 'open-itinerary-sheet', at: 8800, probes: GLIDE, cue: [185, 146, 185, 420, 300], cueLead: 250, run: () => setPane('itinerary') },
          { name: 'swap-to-team-sheet', at: 9900, probes: SWAP, cue: [908, 514], run: () => setPane('team') },
          { name: 'settings-open', at: 11000, probes: [100, 500], cue: [565, 610], run: () => { setSettingsPage('appearance'); setSettingsOpen(true); } },
          { name: 'settings-close', at: 12600, probes: [350], run: () => setSettingsOpen(false) },
          { name: 'rollcall-open', at: 13100, probes: [200, 900], run: rollCall },
        ];
      } else if (DEMO_MODE === 'duo-folded') {
        steps = [
          { name: 'baseline-empty', at: 400, probes: [100], still: true },
          { name: 'stop-active', at: 1000, probes: [300], run: () => { setHasStop(true); setPane(null); } },
          // Opening the top itinerary slides the bottom dock out; closing slides it back.
          { name: 'open-top-itinerary', at: 2700, probes: FOLD_SLIDE, cue: [233, 152, 233, 420, 340], cueLead: 250, run: () => setPane('itinerary') },
          { name: 'close-top-itinerary', at: 4200, probes: FOLD_SLIDE, cue: [233, 600, 233, 170, 340], cueLead: 250, run: () => setPane(null) },
          // Opening the bottom team sheet hides the top gathering card; closing restores it.
          { name: 'open-team-sheet', at: 5500, probes: FOLD_SLIDE, cue: [233, 596, 233, 280, 340], cueLead: 250, run: () => setPane('team') },
          { name: 'close-team-sheet', at: 7000, probes: FOLD_SLIDE, cue: [233, 240, 233, 590, 340], cueLead: 250, run: () => setPane(null) },
        ];
      } else {
        // stage-manager: virtual window resized with the same easing the old demo used.
        let currentW = 1080;
        let currentH = 740;
        const animateResize = (targetW: number, targetH: number, durationMs: number, clamp: boolean, note: string | null, onDone?: () => void) => {
          const toW = clamp ? Math.max(ADAPTIVE_STAGE_MIN_WIDTH, targetW) : targetW;
          const toH = clamp ? Math.max(ADAPTIVE_STAGE_MIN_HEIGHT, targetH) : targetH;
          const startW = currentW;
          const startH = currentH;
          const total = Math.max(1, Math.round(durationMs / 40));
          let step = 0;
          setStageNote(note);
          const timer = setInterval(() => {
            step += 1;
            const p = Math.min(1, step / total);
            const eased = 1 - Math.pow(1 - p, 3);
            currentW = Math.round(startW + (toW - startW) * eased);
            currentH = Math.round(startH + (toH - startH) * eased);
            setFrameSize({ width: currentW, height: currentH });
            setVirtualWindow(currentW, currentH);
            if (p >= 1) {
              clearInterval(timer);
              onDone?.();
            }
          }, 40);
          intervals.push(timer);
        };
        const RESIZE = [250, 600, 1100];
        steps = [
          { name: 'baseline-1080x740', at: 400, probes: [100], still: true },
          {
            name: 'resize-960x470', at: 900, probes: RESIZE,
            run: () => animateResize(960, 470, 850, false, '低高度寬版適配（不拉伸、精簡高度）', () => {
              layoutMetric('stage.960x470', 960, 470, l => [l.wide && l.lowHeight && l.panelWidth <= 366, 'wide+lowHeight, panel <= 366']);
            }),
          },
          {
            name: 'resize-840x380', at: 2800, probes: RESIZE,
            run: () => animateResize(840, 380, 750, false, '極扁視窗 → 置中鎖寬 466pt（不拉長變形）', () => {
              layoutMetric('stage.840x380', 840, 380, l => [!l.wide && l.panelWidth === 466, 'compact, panel == 466']);
            }),
          },
          {
            name: 'resize-min-466x678', at: 4700, probes: RESIZE,
            run: () => animateResize(380, 620, 850, true, `Stage Manager 最小尺寸鎖定 ${ADAPTIVE_STAGE_MIN_WIDTH} × ${ADAPTIVE_STAGE_MIN_HEIGHT} pt`, () => {
              metric('stage.min.size', `${currentW}x${currentH}`, currentW >= ADAPTIVE_STAGE_MIN_WIDTH && currentH >= ADAPTIVE_STAGE_MIN_HEIGHT, `>= ${ADAPTIVE_STAGE_MIN_WIDTH}x${ADAPTIVE_STAGE_MIN_HEIGHT}`);
            }),
          },
          { name: 'resize-restore-1080x740', at: 6600, probes: [1100], run: () => animateResize(1080, 740, 850, false, null) },
          { name: 'swap-to-team', at: 7850, probes: SWAP, run: () => setPane('team') },
        ];
      }
      const endAt = Math.max(...steps.map(step => step.at + Math.max(...step.probes))) + 350;

      for (const step of steps) {
        const lead = step.cueLead ?? CUE_LEAD_MS;
        if (step.cue) {
          const [x, y, toX, toY, ms] = step.cue;
          schedule(Math.max(0, step.at - lead), () => showCue(x, y, toX, toY, ms));
        }
        schedule(step.at, () => {
          mark(step.name, step.still ? 0 : Math.max(...step.probes), step.probes);
          step.run?.();
        });
      }
      schedule(endAt, () => mark('done'));
      schedule(endAt + SESSION_GAP_MS, onDone);
      schedule(FLASH_HOLD_MS, () => setFlashOn(false));
    };
    beginTimeline = begin;

    const tick = setInterval(() => setRollCallNow(Date.now()), 200);
    intervals.push(tick);
    return () => {
      beginTimeline = null;
      timers.forEach(clearTimeout);
      intervals.forEach(clearInterval);
    };
  });

  const content = (
    <AdaptiveDemoContent
      hasStop={hasStop}
      pane={pane}
      setPane={setPane}
      settingsOpen={settingsOpen}
      setSettingsOpen={setSettingsOpen}
      settingsPage={settingsPage}
      rollCallStart={rollCallStart}
      setRollCallStart={setRollCallStart}
      rollCallNow={rollCallNow}
      topHeight={topHeight}
      setTopHeight={setTopHeight}
      cue={cue}
    />
  );
  // Magenta sync flash: the runner finds it in the video to anchor log timestamps to video time and to crop exactly.
  // Inside the device frame for Duo (so cropdetect sees the frame), full screen otherwise.
  const flash = flashOn ? <SyncFlash onShown={onFlashShown} /> : null;

  if (DEMO_MODE === 'stage-manager' && frameSize) {
    const modeLabel = frameSize.width < ADAPTIVE_WIDE_MIN_WIDTH || frameSize.height < ADAPTIVE_WIDE_MIN_HEIGHT
      ? 'Compact 最小模式'
      : frameSize.width >= 1024
        ? 'iPad 寬版 · 行程全展開'
        : 'Duo 寬版 · 可拖曳行程';
    return (
      <View style={styles.stageDesktop}>
        <View style={styles.stageBadge}>
          <Text style={styles.stageBadgeText}>
            {`Stage Manager · ${frameSize.width} × ${frameSize.height} pt · ${stageNote ?? modeLabel}`}
          </Text>
        </View>
        <View style={[styles.stageWindow, { width: frameSize.width, height: frameSize.height }]}>
          {content}
          <View pointerEvents="none" style={styles.stageHandle} />
        </View>
        {flash}
      </View>
    );
  }

  if (frameSize) {
    return (
      <View style={styles.deviceBackdrop}>
        <View style={[styles.deviceFrame, { width: frameSize.width, height: frameSize.height }]}>
          {content}
          {flash}
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      {content}
      {flash}
    </View>
  );
}

function DemoSequence() {
  const [index, setIndex] = useState(0);
  return (
    <DemoOrchestrator
      key={`${index}:${SEQUENCE[index]}`}
      mode={SEQUENCE[index]}
      onDone={() => setIndex(i => (i + 1 < SEQUENCE.length ? i + 1 : i))}
    />
  );
}

function DemoRoot() {
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <SessionContext.Provider value={DEMO_SESSION}>
          <PreferencesProvider>
            <DemoSequence />
          </PreferencesProvider>
        </SessionContext.Provider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0c0e12' },
  deviceBackdrop: { flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' },
  deviceFrame: { overflow: 'hidden', backgroundColor: '#0c0e12' },
  stageDesktop: {
    flex: 1,
    backgroundColor: '#11161F',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  stageBadge: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.25)',
  },
  stageBadgeText: { color: '#fff', fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  stageWindow: {
    borderRadius: 22,
    overflow: 'hidden',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.28)',
    shadowColor: '#000',
    shadowOpacity: 0.55,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: 14 },
  },
  stageHandle: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    width: 18,
    height: 18,
    borderRightWidth: 3,
    borderBottomWidth: 3,
    borderBottomRightRadius: 10,
    borderColor: 'rgba(255,255,255,0.65)',
  },
  syncFlash: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    backgroundColor: '#FF00FF',
    zIndex: 1000,
  },
  touchCue: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 2.5,
    borderColor: 'rgba(255,255,255,0.92)',
    backgroundColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 999,
  },
  touchCueInner: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.9)',
  },
});

registerRootComponent(DemoRoot);
