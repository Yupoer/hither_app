/**
 * Standalone RN entry for the visual-verify iOS simulator adapter (run via `node scripts/sim-verify/run.mjs --config journey`).
 * Not part of the shipped app: the adapter bundles this file with `expo export:embed` and swaps it into a Release sim app.
 *
 * Covers the journey surfaces on a real iPhone-size window: the going-phase gathering card header,
 * the 前往中 button fill, the footprint dots plus completed-stop review on the map, and the last stop's
 * completion check folding with its card into the calendar button. Four more modes cover the batch-1218 map UI:
 *   opacity         stop card, recenter capsule and bottom island over one map (one still, compare glass fills)
 *   commands-sheet  the real D6CommandsSheet opened, settled, closed (still of the settled sheet for the bottom corners)
 *   add-place       the real D6AddPlace over GroupMap: capped results, long-address confirm sheet, search re-focus
 *   settings-scroll the real HomeSettings page stack scrolled top, mid, bottom, top through its EdgeFadeScrollView
 * Modes: launch argument `-HitherJourneyMode going[,trail,complete-last,...]`. Markers follow demo-entry.tsx.
 * The shipped components hand out no refs for their inner inputs and scroll views, so add-place and settings-scroll
 * reach them through the RN host tree (DOM-style `children`, `focus()`, `scrollTo()`), and the pin metric captures the
 * react-native-maps surface from GroupMap's own getCamera call. Searches are fed through `favoritePlaces`.
 * Typecheck: `node node_modules/typescript/bin/tsc -p scripts/sim-verify/journey-entry.tsconfig.json`.
 */
import { registerRootComponent } from 'expo';
import React, { useMemo, useRef, useState } from 'react';
import { Appearance, Keyboard, Settings, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ReduceMotion, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';
import { StatusBar } from 'expo-status-bar';
import MapView from 'react-native-maps';
import GroupMap, { type GroupMapHandle } from '../../src/components/GroupMap';
import { D6HomeChrome, useD6Numbers, type D6Pane } from '../../src/screens/MapScreen/components/D6HomeChrome';
import { D6CommandsSheet } from '../../src/screens/MapScreen/components/D6CommandsSheet';
import { D6AddPlace, type StopPlacement } from '../../src/screens/MapScreen/components/D6StopCards';
import HomeSettings from '../../src/screens/MapScreen/components/HomeSettings';
import { PreferencesProvider, usePreferences, useTheme } from '../../src/state/PreferencesContext';
import { updateRuntimePowerState } from '../../src/state/runtimePowerState';
import { SessionContext, type SessionContextValue } from '../../src/state/SessionContext';
import { EMPTY_PREMIUM_PROJECTION } from '../../src/entitlements';
import { useMountEffect } from '../../src/hooks/useMountEffect';
import type { Destination, Group, MemberLocation, User } from '../../src/types';
import type { FavoritePlace } from '../../src/api/client';
import type { PlaceResult } from '../../src/native';
import { cameraOnSearchPick } from '../../src/utils/mapCameraFlow';
import type { VisibleBand } from '../../src/components/mapCameraMath';
import { D6FootprintReview } from '../../src/screens/MapScreen/components/D6FootprintReview';
import { summarizeFootprints, type FootprintPoint } from '../../src/state/journeyFootprints';
import { distanceMeters } from '../../src/utils/geo';

Appearance.setColorScheme('dark');

const NOW = Date.now();
const ORIGIN = { latitude: 25.0614, longitude: 121.5536 };
const MEET_AT = new Date(NOW + 40 * 60_000).toISOString();
const STOP: Destination = {
  id: 'stop-1',
  title: 'Kitchen 自助餐廳 - 台北國賓大飯店',
  coordinates: { latitude: 25.0612, longitude: 121.5302 },
  emoji: '🍽️',
  day: 1,
  order: 0,
};
const ME: MemberLocation = {
  userId: 'demo-me', name: '小狐狸', role: 'leader', status: 'active', avatar: '🦊', avatarColor: '#F3C443',
  coordinates: ORIGIN, sharingEnabled: true, lastUpdated: new Date(NOW - 5_000).toISOString(),
};
const ROUTE = [ORIGIN, { latitude: 25.0558, longitude: 121.5470 }, { latitude: 25.0556, longitude: 121.5302 }, STOP.coordinates];

const DEMO_USER: User = {
  id: 'demo-me', name: '小狐狸', email: 'demo@hither.app', avatar: '🦊', avatarColor: '#F3C443', provider: 'apple',
  createdAt: new Date(NOW - 86_400_000).toISOString(),
};
const DEMO_GROUP: Group = {
  id: '00000000-0000-4000-8000-000000000001', name: '台北散步團', avatar: '🦊', avatarColor: '#F3C443', inviteCode: 'DEMO42',
  createdBy: 'demo-me', createdAt: new Date(NOW - 3600_000).toISOString(), journeyStatus: 'paused', departureDate: '2026-12-13',
  tripDays: 2, stragglerAlerts: false, stragglerThresholdM: 300,
};
const noopAsync = async () => undefined;
const DEMO_SESSION: SessionContextValue = {
  user: DEMO_USER, membership: { group: DEMO_GROUP, role: 'leader' }, initializing: false, isAnonymous: false, isPro: false,
  tripEntitlement: null, premiumProjection: EMPTY_PREMIUM_PROJECTION, isPasswordRecovery: false, passwordRecoverySuccess: false,
  signIn: async () => DEMO_USER, signInWithGoogle: async () => DEMO_USER, signInWithApple: async () => DEMO_USER,
  linkWithGoogle: async () => DEMO_USER, linkWithApple: async () => DEMO_USER, signInWithEmail: async () => DEMO_USER,
  signUpWithEmail: async () => ({ status: 'signed_in', user: DEMO_USER }), requestPasswordReset: noopAsync,
  completePasswordRecovery: noopAsync, resendSignupConfirmation: noopAsync, clearPasswordRecovery: () => undefined,
  signOut: noopAsync, deleteAccount: noopAsync, upgradeToEmailAccount: noopAsync, updateNickname: noopAsync, updateProfile: noopAsync,
  customQuickCommands: [null, null, null], customQuickCommand: null, setCustomQuickCommand: noopAsync,
  setMembership: () => undefined, leaveGroup: () => undefined, refreshProfile: noopAsync, refreshEntitlement: async () => null,
  ensurePremiumAccess: async () => false,
};

/** Seven saved places stand in for search results: an empty query lists them in the same capped, scrolling result rows. */
const FAVORITES: FavoritePlace[] = ['台北 101', '國父紀念館', '松山文創園區', '饒河街觀光夜市', '大安森林公園', '象山步道', '華山 1914'].map((title, index) => ({
  id: `favorite-${index}`, userId: 'demo-me', title, address: '台北市信義區', coordinates: { latitude: 25.03 + index * 0.004, longitude: 121.55 + index * 0.003 },
}));
const LONG_ADDRESS_PLACE: PlaceResult = {
  id: 'place-long-address',
  name: '台北國賓大飯店 Ambassador Hotel',
  address: '100 臺北市中山區中山北路二段 63 號 (Zhongshan North Road Section 2, Zhongshan District, Taipei City 104, Taiwan)\n'
    + '4F 宴會廳側門 Banquet Hall side entrance, near MRT Zhongshan Station Exit 2\n'
    + '櫃檯服務時間 Front desk 24 hours, group check-in desk on the mezzanine level',
  coordinates: { latitude: 25.0562, longitude: 121.5226 },
};
const ADD_SESSION = { day: 1, stay: false, placement: { kind: 'last' } satisfies StopPlacement };
/** MapScreen's threshold for re-centering the placed pin once the sheet height settles. */
const ADD_BAND_RECENTER_THRESHOLD = 8;
const PIN_BAND_TOLERANCE_PT = 10;
const RESULT_ROW_PT = 48;

type Mode = 'going' | 'cold-going' | 'trail' | 'complete-last' | 'opacity' | 'commands-sheet' | 'add-place' | 'settings-scroll' | 'theme-switch';
const MODES: readonly Mode[] = ['going', 'cold-going', 'trail', 'complete-last', 'opacity', 'commands-sheet', 'add-place', 'settings-scroll', 'theme-switch'];

/** The RN host tree as DOM-style nodes; the shipped components expose no refs to their inner inputs and scroll views. */
interface HostElement {
  tagName: string;
  children: ArrayLike<HostElement>;
  ownerDocument: { documentElement: HostElement } | null;
  clientHeight: number;
  scrollHeight: number;
  scrollTop: number;
  scrollTo?: (options: { x?: number; y?: number; animated?: boolean }) => void;
  focus?: () => void;
}

function hostNodes(view: View | null, match: (node: HostElement) => boolean): HostElement[] {
  const start = view as unknown as HostElement | null;
  const root = start?.ownerDocument?.documentElement ?? start;
  const found: HostElement[] = [];
  const visit = (node: HostElement) => {
    for (const child of Array.from(node.children)) {
      if (match(child)) found.push(child);
      visit(child);
    }
  };
  if (root) visit(root);
  return found;
}
const isScrollView = (node: HostElement) => typeof node.scrollTo === 'function';
const isTextInput = (node: HostElement) => /input/i.test(node.tagName);

/** Records the map surface the first time GroupMap asks it for its camera, so a pin can be projected to screen points. */
let mapSurface: MapView | null = null;
const surfacePrototype = MapView.prototype as MapView;
const originalGetCamera = surfacePrototype.getCamera;
surfacePrototype.getCamera = function captureSurface(this: MapView) {
  mapSurface = this;
  return originalGetCamera.call(this);
};

/** `[simv] metric <mode>.<name> <value> [pass=<0|1> expect="..."]`; without `expect` the value is informational. */
function metric(mode: Mode, name: string, value: number, expect?: string, pass?: boolean) {
  const shown = Number.isFinite(value) ? Math.round(value * 10) / 10 : -1;
  const verdict = expect == null ? '' : ` pass=${pass && Number.isFinite(value) ? 1 : 0} expect=${JSON.stringify(expect)}`;
  console.error(`[simv] metric ${mode}.${name} ${shown}${verdict}`);
}
/** MapScreen's completion cue and its write landing a moment after the 完成 tap. */
const CHECK_FADE_MS = 220;
const CHECK_TOTAL_MS = 1_600;
const COMPLETE_WRITE_MS = 300;

/** A dot every ~25 m along the demo route, timed like a 22-minute ride. */
const TRAIL: FootprintPoint[] = (() => {
  const points: FootprintPoint[] = [];
  const start = NOW - 30 * 60_000;
  for (let leg = 1; leg < ROUTE.length; leg += 1) {
    const from = ROUTE[leg - 1];
    const to = ROUTE[leg];
    const steps = Math.max(1, Math.round(distanceMeters(from, to) / 25));
    for (let step = 0; step < steps; step += 1) {
      points.push({ latitude: from.latitude + (to.latitude - from.latitude) * step / steps,
        longitude: from.longitude + (to.longitude - from.longitude) * step / steps, t: 0 });
    }
  }
  points.push({ ...STOP.coordinates, t: 0 });
  return points.map((point, index) => ({ ...point, t: start + index * (22 * 60_000) / (points.length - 1) }));
})();
const requested = String(Settings.get('HitherJourneyMode') ?? 'going').split(',').filter((m): m is Mode => (MODES as readonly string[]).includes(m));
const SEQUENCE: Mode[] = requested.length ? requested : ['going'];
const FLASH_DELAY_MS = 900;
const FLASH_HOLD_MS = 300;
const SESSION_GAP_MS = 2600;

function mark(mode: Mode, step: string, durationMs?: number, probes?: number[]) {
  const tail = durationMs == null ? '' : ` ${durationMs}${probes ? ` probes=${probes.join(',')}` : ''}`;
  console.error(`[simv] ${mode} ${step}${tail}`);
}

interface Step { name: string; at: number; probes: number[]; still?: boolean; run?: () => void }

function JourneyScenario({ mode, onDone }: { mode: Mode; onDone: () => void }) {
  const mapRef = useRef<GroupMapHandle>(null);
  const displayFont = useD6Numbers(true);
  const celebration = useSharedValue(0);
  const [pane, setPane] = useState<D6Pane | null>(null);
  const [phase, setPhase] = useState<'ready' | 'going' | 'arrived' | 'empty'>(
    mode === 'going' ? 'ready' : mode === 'complete-last' ? 'arrived' : mode === 'theme-switch' ? 'empty' : 'going');
  const [eta, setEta] = useState<number | null>(26 * 60);
  const [progress, setProgress] = useState(0.18);
  const [flashOn, setFlashOn] = useState(false);
  const [trailShown, setTrailShown] = useState(0);
  const [review, setReview] = useState(false);
  const [commands, setCommands] = useState<'closed' | 'open' | 'closing'>('closed');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [place, setPlace] = useState<PlaceResult | null>(null);
  const [addEmoji, setAddEmoji] = useState<string | undefined>(undefined);
  const { obliqueLocate, setTextScale, setThemeName } = usePreferences();
  const { colors: themeColors } = useTheme();
  const rootRef = useRef<View>(null);
  const lastTopHeight = useRef(0);
  const duskGoingHeight = useRef(0);
  const addBand = useRef<VisibleBand | null>(null);
  const placedFraming = useRef<{ coordinates: PlaceResult['coordinates']; band: VisibleBand | null } | null>(null);
  const sheetDismissals = useRef(0);
  const placeCleared = useRef(0);
  const synced = useRef(false);
  const begin = useRef<() => void>(() => undefined);
  const members = useMemo(() => [ME], []);
  const homeChromeShown = mode !== 'add-place' && mode !== 'settings-scroll';

  const stagePlace = (next: PlaceResult) => {
    setPlace(next);
    placedFraming.current = { coordinates: next.coordinates, band: addBand.current };
    cameraOnSearchPick(mapRef.current, next.coordinates, obliqueLocate, addBand.current);
  };
  const clearPlace = () => {
    placeCleared.current += 1;
    placedFraming.current = null;
    setPlace(null);
  };
  const changeAddBand = (band: VisibleBand | null) => {
    addBand.current = band;
    const placed = placedFraming.current;
    if (!band || !placed) return;
    if (placed.band && Math.abs(band.bottom - placed.band.bottom) < ADD_BAND_RECENTER_THRESHOLD) return;
    placedFraming.current = { coordinates: placed.coordinates, band };
    cameraOnSearchPick(mapRef.current, placed.coordinates, obliqueLocate, band);
  };
  const focusSearch = () => hostNodes(rootRef.current, isTextInput)[0]?.focus?.();
  const measureResults = (when: string) => {
    const results = hostNodes(rootRef.current, isScrollView)[0];
    const visibleRows = results ? Math.round(results.clientHeight / RESULT_ROW_PT) : -1;
    metric(mode, `${when}.result-rows-visible`, visibleRows, '4 rows visible (capped)', visibleRows === 4);
    const overflow = results ? results.scrollHeight - results.clientHeight : -1;
    metric(mode, `${when}.result-scroll-overflow-px`, overflow, '> 0 (more rows than the cap, so the list scrolls)', overflow > 0);
  };
  const measureAddSheet = () => {
    const fields = hostNodes(rootRef.current, isScrollView).at(-1);
    const overflow = fields ? fields.scrollHeight - fields.clientHeight : -1;
    metric(mode, 'sheet.content-overflow-px', overflow, '<= 1 (settled sheet needs no scroll)', fields != null && overflow <= 1);
    const band = addBand.current;
    if (band) {
      metric(mode, 'band.top-search-bottom', band.top);
      metric(mode, 'band.bottom-sheet-top', band.bottom);
    }
    if (!band || !mapSurface) {
      metric(mode, 'pin.offset-from-band-mid-px', Number.NaN, `|pin - band midpoint| <= ${PIN_BAND_TOLERANCE_PT}`, false);
      return;
    }
    const mid = (band.top + band.bottom) / 2;
    void mapSurface.pointForCoordinate(LONG_ADDRESS_PLACE.coordinates).then(point => {
      metric(mode, 'pin.screen-y', point.y);
      metric(mode, 'band.midpoint-y', mid);
      metric(mode, 'pin.offset-from-band-mid-px', point.y - mid, `|pin - band midpoint| <= ${PIN_BAND_TOLERANCE_PT}`,
        Math.abs(point.y - mid) <= PIN_BAND_TOLERANCE_PT);
    }).catch(() => metric(mode, 'pin.offset-from-band-mid-px', Number.NaN, `|pin - band midpoint| <= ${PIN_BAND_TOLERANCE_PT}`, false));
  };
  const scrollSettings = (target: 'top' | 'mid' | 'bottom') => {
    const scroller = hostNodes(rootRef.current, isScrollView).sort((a, b) => b.clientHeight - a.clientHeight)[0];
    if (!scroller) return metric(mode, `${target}.scroller-found`, 0, 'settings scroll view found in the host tree', false);
    const range = scroller.scrollHeight - scroller.clientHeight;
    const y = target === 'top' ? 0 : target === 'mid' ? Math.round(range / 2) : range;
    scroller.scrollTo?.({ y, animated: true });
    if (target === 'top') {
      metric(mode, 'scroll-height-px', scroller.scrollHeight);
      metric(mode, 'client-height-px', scroller.clientHeight);
      metric(mode, 'scroll-range-px', range, '>= 80 (both edge fades have room)', range >= 80);
    }
    setTimeout(() => {
      const offset = scroller.scrollTop;
      metric(mode, `${target}.scroll-offset-px`, offset, `within 6 of ${y}`, Math.abs(offset - y) <= 6);
    }, 700);
  };

  useMountEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const schedule = (ms: number, fn: () => void) => { timers.push(setTimeout(fn, ms)); };
    schedule(FLASH_DELAY_MS, () => setFlashOn(true));
    begin.current = () => {
      const steps: Step[] = mode === 'opacity' ? [
        { name: 'glass-fills', at: 2600, probes: [100], still: true },
      ] : mode === 'theme-switch' ? [
        { name: 'night-blue', at: 800, probes: [100], still: true, run: () => { setTextScale(1); setThemeName('night'); setPhase('empty'); } },
        { name: 'dusk-cta', at: 1800, probes: [200, 600], run: () => setThemeName('dusk') },
        { name: 'dusk-going', at: 3200, probes: [200, 600], run: () => {
          setPhase('going');
          setProgress(0.65);
          setTimeout(() => {
            duskGoingHeight.current = lastTopHeight.current;
            metric(mode, 'dusk-going.card-height-px', lastTopHeight.current);
          }, 500);
        } },
        { name: 'dusk-large-wrap', at: 4600, probes: [200, 600], run: () => {
          setTextScale(1.2);
          setTimeout(() => {
            const h = lastTopHeight.current;
            metric(mode, 'dusk-large-wrap.card-height-px', h, '> dusk-going', h > duskGoingHeight.current + 10);
          }, 500);
        } },
        { name: 'forest-going', at: 6000, probes: [200, 600], run: () => {
          setTextScale(1);
          setThemeName('forest');
          setTimeout(() => {
            const h = lastTopHeight.current;
            metric(mode, 'forest-going.card-height-px', h, `within 3px of dusk-going (${duskGoingHeight.current})`,
              Math.abs(h - duskGoingHeight.current) <= 3);
          }, 500);
        } },
        { name: 'night-restore', at: 7400, probes: [200], run: () => setThemeName('night') },
      ] : mode === 'commands-sheet' ? [
        { name: 'open-commands', at: 800, probes: [0, 120, 250, 400, 600, 900, 1300], run: () => setCommands('open') },
        { name: 'sheet-settled', at: 3200, probes: [100], still: true },
        { name: 'close-commands', at: 4600, probes: [0, 150, 300, 500, 800, 1200], run: () => setCommands('closing') },
        { name: 'closed', at: 6600, probes: [100], still: true },
      ] : mode === 'add-place' ? [
        { name: 'search-results', at: 600, probes: [700], still: true, run: () => {
          setTextScale(1);
          focusSearch();
          setTimeout(() => measureResults('search'), 900);
        } },
        { name: 'pick-long-address', at: 2600, probes: [0, 150, 300, 500, 800, 1200, 1800, 2600], run: () => {
          Keyboard.dismiss();
          stagePlace(LONG_ADDRESS_PLACE);
          setTimeout(measureAddSheet, 3300);
        } },
        { name: 'sheet-settled', at: 6200, probes: [100], still: true },
        { name: 'refocus-search', at: 7400, probes: [0, 150, 300, 500, 800, 1200, 1800], run: () => {
          const dismissalsBefore = sheetDismissals.current;
          focusSearch();
          setTimeout(() => {
            metric(mode, 'refocus.place-cleared', placeCleared.current, 'focusing the field clears the picked place', placeCleared.current === 1);
            metric(mode, 'refocus.sheet-dismissed', sheetDismissals.current - dismissalsBefore, 'native sheet reported dismissed', sheetDismissals.current > dismissalsBefore);
            measureResults('refocus');
          }, 1900);
        } },
        { name: 'results-after-refocus', at: 9600, probes: [100], still: true },
      ] : mode === 'settings-scroll' ? [
        { name: 'open-settings', at: 600, probes: [0, 150, 300, 500, 800, 1200], run: () => { setTextScale(1.2); setSettingsOpen(true); } },
        { name: 'scroll-top', at: 2600, probes: [100], still: true, run: () => scrollSettings('top') },
        { name: 'scroll-to-mid', at: 3400, probes: [0, 100, 200, 300, 450, 650, 900], run: () => scrollSettings('mid') },
        { name: 'scroll-to-bottom', at: 5200, probes: [0, 100, 200, 300, 450, 650, 900], run: () => scrollSettings('bottom') },
        { name: 'scroll-back-top', at: 7000, probes: [0, 100, 200, 300, 450, 650, 900], run: () => scrollSettings('top') },
        { name: 'close-settings', at: 8800, probes: [150, 400, 800], run: () => setSettingsOpen(false) },
      ] : mode === 'complete-last' ? [
        { name: 'arrived', at: 400, probes: [100], still: true },
        { name: 'complete-tap', at: 1200, probes: [100, 250, 500, 900, 1150, 1300, 1450, 1600, 1800, 2200], run: () => {
          celebration.set(withSequence(withTiming(1, { duration: CHECK_FADE_MS }),
            withDelay(CHECK_TOTAL_MS - 2 * CHECK_FADE_MS, withTiming(0, { duration: CHECK_FADE_MS }), ReduceMotion.Never)));
          setTimeout(() => setPhase('empty'), COMPLETE_WRITE_MS);
        } },
        { name: 'calendar-button', at: 4200, probes: [100], still: true },
      ] : mode === 'trail' ? [
        { name: 'trail-start', at: 400, probes: [300], run: () => setTrailShown(0.3) },
        { name: 'trail-grow', at: 1400, probes: [300], run: () => setTrailShown(0.75) },
        { name: 'review-completed', at: 2600, probes: [200, 900], run: () => {
          setPhase('ready');
          setReview(true);
          setTrailShown(1);
          mapRef.current?.fitRoute(TRAIL);
        } },
        { name: 'review-exit', at: 4600, probes: [200, 600], run: () => { setReview(false); setTrailShown(0); } },
      ] : mode === 'cold-going' ? [
        { name: 'mounted-going', at: 400, probes: [100], still: true },
        { name: 'mounted-going-2s', at: 2400, probes: [100], still: true },
        { name: 'flapping-eta', at: 3000, probes: [500, 1500, 2800], run: () => {
          const values = [null, 26 * 60, 9 * 60, null, 27 * 60, 10 * 60, 26 * 60, null, 65 * 60, 26 * 60];
          values.forEach((value, index) => setTimeout(() => setEta(value), index * 180));
        } },
        { name: 'settled-26', at: 6500, probes: [100], still: true },
      ] : [
        { name: 'ready', at: 400, probes: [100], still: true },
        { name: 'depart-30min', at: 1200, probes: [100, 300, 700, 1500], run: () => {
          setPhase('going');
          setEta(30 * 60);
          setTimeout(() => setEta(26 * 60), 150);
        } },
        { name: 'going-26min-marquee', at: 3600, probes: [100], still: true },
        { name: 'liquid-wave', at: 4200, probes: [0, 250, 500, 750, 1000], run: () => setProgress(0.45) },
        { name: 'going-9min', at: 5600, probes: [200, 600], run: () => { setEta(9 * 60); setProgress(0.62); } },
        { name: 'going-1h05', at: 7000, probes: [200, 600], run: () => { setEta(65 * 60); setProgress(0.08); } },
      ];
      const endAt = Math.max(...steps.map(step => step.at + Math.max(...step.probes))) + 350;
      for (const step of steps) {
        schedule(step.at, () => {
          mark(mode, step.name, step.still ? 0 : Math.max(...step.probes), step.probes);
          step.run?.();
        });
      }
      schedule(FLASH_HOLD_MS, () => setFlashOn(false));
      schedule(endAt, () => mark(mode, 'done'));
      schedule(endAt + SESSION_GAP_MS, onDone);
    };
    return () => timers.forEach(clearTimeout);
  });

  return (
    <View ref={rootRef} style={styles.root}>
      <StatusBar style="light" />
      <GroupMap ref={mapRef} members={members} gathering={STOP} destinations={[STOP]} currentUserId="demo-me"
        initialCenter={ORIGIN} routePoints={review ? undefined : ROUTE} selfCoordinates={ORIGIN} routeColor={themeColors.accent}
        pendingPlace={place ? { coordinates: place.coordinates, name: place.name } : null}
        footprints={trailShown > 0 ? TRAIL.slice(0, Math.round(TRAIL.length * trailShown)) : undefined}
        topOverlap={150} bottomOverlap={130}
        homePresentation={{ currentStopId: STOP.id, dayColor: () => '#4C6FFF', subgroupColors: new Map(),
          onStopPress: () => undefined, onBlankPress: () => setPane(null) }} />
      {homeChromeShown ? <D6HomeChrome zh pane={pane} onPaneChange={setPane}
        stop={phase === 'empty' ? null : phase === 'ready' ? { ...STOP, meetAt: MEET_AT } : STOP} phase={phase} canLead travelMode="drive"
        distance={2_000} eta={eta} arrived={phase === 'arrived' ? 1 : 0} total={1} asked={false} busy={false} progress={progress}
        reduceMotion={false} lowPowerMode={false} thermalState="nominal" displayFont={displayFont} marqueeEnabled marqueeSpeed={30}
        selfEmoji="🌙" selfColor="#8E6CFF" statusColor="#34C759" commandsPresented={commands !== 'closed'} celebration={celebration}
        onAction={() => undefined} onStop={async () => true} onProfile={() => undefined} onCommands={() => setCommands('open')}
        onFit={() => mapRef.current?.fitToMembers()} onLocate={() => mapRef.current?.centerOn(ORIGIN)}
        onTopHeight={h => { lastTopHeight.current = h; }} itinerary={null} team={null}
        headerOverride={review ? <D6FootprintReview stop={{ ...STOP, closedAt: new Date(NOW - 8 * 60_000).toISOString() }} zh
          displayFont={displayFont} loading={false} summary={summarizeFootprints(TRAIL, STOP.coordinates, 50)} onExit={() => setReview(false)} /> : undefined} /> : null}
      {mode === 'commands-sheet' && commands !== 'closed' ? (
        <D6CommandsSheet open={commands === 'open'} groupId={DEMO_GROUP.id} isLeader
          onCommandSent={() => undefined} onClose={() => setCommands('closing')} onDismiss={() => setCommands('closed')} />
      ) : null}
      {mode === 'add-place' ? (
        <D6AddPlace zh session={{ ...ADD_SESSION, emoji: addEmoji }} place={place} title={place?.name ?? ''} favoritePlaces={FAVORITES}
          tripDays={2} stops={[STOP]} color="#4C6FFF" canEdit canSetStay quota={false} favorite={false}
          favoriteBusy={false} busy={false} sheetVisible onSheetDismiss={() => { sheetDismissals.current += 1; }}
          onClose={() => undefined} onCenter={() => stagePlace(LONG_ADDRESS_PLACE)} onPick={stagePlace}
          onClearPlace={clearPlace} onVisibleBand={changeAddBand} onTitle={() => undefined} onDay={() => undefined}
          onPlacement={() => undefined} onStay={() => undefined} onEmoji={setAddEmoji} onFavorite={() => undefined} onImport={() => undefined}
          onCommit={() => undefined} />
      ) : null}
      {mode === 'settings-scroll' ? (
        <HomeSettings visible={settingsOpen} group={DEMO_GROUP} memberCount={3} profileStatusColor="#34C759" isLeader
          renderStore={() => <View style={{ height: 220 }} />} onClose={() => setSettingsOpen(false)} onGoHome={() => undefined}
          onShareGroup={() => undefined} onOpenCoordination={() => undefined} onConfirmEnd={() => undefined}
          onConfirmLeave={() => undefined} onConfirmSignOut={() => undefined} onOpenFeedback={() => undefined}
          onAccountDeleted={() => undefined} onConfirmResetPrefs={() => undefined} onArchiveAllForTest={() => undefined}
          onOpenPaywall={() => undefined} styles={{}} />
      ) : null}
      {flashOn ? <View pointerEvents="none" style={styles.flash} onLayout={() => {
        if (synced.current) return;
        synced.current = true;
        mark(mode, 'sync');
        begin.current();
      }} /> : null}
    </View>
  );
}

function JourneySequence() {
  const [index, setIndex] = useState(0);
  return <JourneyScenario key={`${index}:${SEQUENCE[index]}`} mode={SEQUENCE[index]}
    onDone={() => setIndex(i => (i + 1 < SEQUENCE.length ? i + 1 : i))} />;
}

function JourneyRoot() {
  useMountEffect(() => {
    updateRuntimePowerState({ lowPowerMode: false, thermalState: 'nominal' });
  });
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <PreferencesProvider>
          <SessionContext.Provider value={DEMO_SESSION}>
            <JourneySequence />
          </SessionContext.Provider>
        </PreferencesProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0c0e12' },
  flash: { ...StyleSheet.absoluteFill, backgroundColor: '#FF00FF', zIndex: 1000 },
});

registerRootComponent(JourneyRoot);
