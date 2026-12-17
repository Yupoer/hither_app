/**
 * Standalone RN entry for the visual-verify iOS simulator adapter (run via `node scripts/sim-verify/run.mjs --config journey`).
 * Not part of the shipped app: the adapter bundles this file with `expo export:embed` and swaps it into a Release sim app.
 *
 * Covers the journey surfaces on a real iPhone-size window: the going-phase gathering card header,
 * the 前往中 button fill, and the footprint dots plus completed-stop review on the map.
 * Modes: launch argument `-HitherJourneyMode going[,trail]`. Markers follow demo-entry.tsx.
 * Typecheck: `node node_modules/typescript/bin/tsc -p scripts/sim-verify/journey-entry.tsconfig.json`.
 */
import { registerRootComponent } from 'expo';
import React, { useMemo, useRef, useState } from 'react';
import { Appearance, Settings, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useSharedValue } from 'react-native-reanimated';
import { StatusBar } from 'expo-status-bar';
import GroupMap, { type GroupMapHandle } from '../../src/components/GroupMap';
import { D6HomeChrome, D6_ACCENT, useD6Numbers, type D6Pane } from '../../src/screens/MapScreen/components/D6HomeChrome';
import { PreferencesProvider } from '../../src/state/PreferencesContext';
import { useMountEffect } from '../../src/hooks/useMountEffect';
import type { Destination, MemberLocation } from '../../src/types';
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

type Mode = 'going' | 'cold-going' | 'trail';
const MODES: readonly Mode[] = ['going', 'cold-going', 'trail'];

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
  const [phase, setPhase] = useState<'ready' | 'going'>(mode === 'going' ? 'ready' : 'going');
  const [eta, setEta] = useState<number | null>(26 * 60);
  const [progress, setProgress] = useState(0.18);
  const [flashOn, setFlashOn] = useState(false);
  const [trailShown, setTrailShown] = useState(0);
  const [review, setReview] = useState(false);
  const synced = useRef(false);
  const begin = useRef<() => void>(() => undefined);
  const members = useMemo(() => [ME], []);

  useMountEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = [];
    const schedule = (ms: number, fn: () => void) => { timers.push(setTimeout(fn, ms)); };
    schedule(FLASH_DELAY_MS, () => setFlashOn(true));
    begin.current = () => {
      const steps: Step[] = mode === 'trail' ? [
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
    <View style={styles.root}>
      <StatusBar style="light" />
      <GroupMap ref={mapRef} members={members} gathering={STOP} destinations={[STOP]} currentUserId="demo-me"
        initialCenter={ORIGIN} routePoints={review ? undefined : ROUTE} selfCoordinates={ORIGIN} routeColor={D6_ACCENT}
        footprints={trailShown > 0 ? TRAIL.slice(0, Math.round(TRAIL.length * trailShown)) : undefined}
        topOverlap={150} bottomOverlap={130}
        homePresentation={{ currentStopId: STOP.id, dayColor: () => '#4C6FFF', subgroupColors: new Map(),
          onStopPress: () => undefined, onBlankPress: () => setPane(null) }} />
      <D6HomeChrome zh pane={pane} onPaneChange={setPane} stop={phase === 'ready' ? { ...STOP, meetAt: MEET_AT } : STOP} phase={phase} canLead travelMode="drive"
        distance={2_000} eta={eta} arrived={0} total={1} asked={false} busy={false} progress={progress}
        reduceMotion={false} lowPowerMode={false} thermalState="nominal" displayFont={displayFont} marqueeEnabled marqueeSpeed={30}
        selfEmoji="🌙" selfColor="#8E6CFF" statusColor="#34C759" commandsPresented={false} celebration={celebration}
        onAction={() => undefined} onStop={async () => true} onProfile={() => undefined} onCommands={() => undefined}
        onFit={() => mapRef.current?.fitToMembers()} onLocate={() => mapRef.current?.centerOn(ORIGIN)}
        onTopHeight={() => undefined} itinerary={null} team={null}
        headerOverride={review ? <D6FootprintReview stop={{ ...STOP, closedAt: new Date(NOW - 8 * 60_000).toISOString() }} zh
          displayFont={displayFont} loading={false} summary={summarizeFootprints(TRAIL, STOP.coordinates, 50)} onExit={() => setReview(false)} /> : undefined} />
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
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <PreferencesProvider>
          <JourneySequence />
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
