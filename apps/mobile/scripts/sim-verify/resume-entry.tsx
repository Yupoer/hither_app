/**
 * Standalone RN entry for `scripts/sim-verify/resume-bench.mjs`: the home map and D6 chrome with a resume probe.
 * Not part of the shipped app: the bench bundles this file with `expo export:embed` and swaps it into a Release sim app.
 *
 * The host backgrounds and foregrounds the app; on each return to `active` the probe records, for the first second,
 * native main-thread frames (HitherMetrics.samplePerformance), JS frame gaps, and whether the native map was rebuilt.
 * One `[resume] cycle {json}` line per return; `[simv]` sync/done markers frame the optional recording.
 * Typecheck: `node node_modules/typescript/bin/tsc -p scripts/sim-verify/resume-entry.tsconfig.json`.
 */
import { registerRootComponent } from 'expo';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import React, { useMemo, useRef, useState } from 'react';
import { AppState, Appearance, Settings, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useSharedValue } from 'react-native-reanimated';
import { StatusBar } from 'expo-status-bar';
import GroupMap, { type GroupMapHandle } from '../../src/components/GroupMap';
import { D6HomeChrome, D6_ACCENT, useD6Numbers, type D6Pane } from '../../src/screens/MapScreen/components/D6HomeChrome';
import { PreferencesProvider } from '../../src/state/PreferencesContext';
import { useMountEffect } from '../../src/hooks/useMountEffect';
import { configureEnergySignpost, energyObservability } from '../../src/state/energyObservability';
import { samplePerformance, setCollectionEnabled } from '../../src/native/metrics';
import type { Destination, MemberLocation } from '../../src/types';

Appearance.setColorScheme('dark');

const NOW = Date.now();
const ORIGIN = { latitude: 25.0614, longitude: 121.5536 };
const STOP: Destination = {
  id: 'stop-1', title: 'Kitchen 自助餐廳 - 台北國賓大飯店', coordinates: { latitude: 25.0612, longitude: 121.5302 },
  emoji: '🍽️', day: 1, order: 0,
};
const ME: MemberLocation = {
  userId: 'demo-me', name: '小狐狸', role: 'leader', status: 'active', avatar: '🦊', avatarColor: '#F3C443',
  coordinates: ORIGIN, sharingEnabled: true, lastUpdated: new Date(NOW - 5_000).toISOString(),
};
const PEER: MemberLocation = {
  userId: 'demo-peer', name: '阿德', role: 'follower', status: 'active', avatar: '🐻', avatarColor: '#7993FF',
  coordinates: { latitude: 25.0581, longitude: 121.5455 }, sharingEnabled: true, lastUpdated: new Date(NOW - 9_000).toISOString(),
};
const ROUTE = [ORIGIN, { latitude: 25.0558, longitude: 121.5470 }, { latitude: 25.0556, longitude: 121.5302 }, STOP.coordinates];
const CYCLES = Number(Settings.get('HitherResumeCycles') ?? 10);
const MOVING = Boolean(Settings.get('HitherResumeLocation'));
const LOCATION_TASK = 'resume-bench-location';
const WINDOW_MS = 1_000;
const LONG_JS_FRAME_MS = 34;

function log(line: string) {
  console.error(line);
}

let locationFixes = 0;
let onFix: ((coordinates: { latitude: number; longitude: number }) => void) | null = null;
TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data }) => {
  const latest = data?.locations.at(-1);
  if (!latest) return;
  locationFixes += data.locations.length;
  onFix?.({ latitude: latest.coords.latitude, longitude: latest.coords.longitude });
});

const mapReadyAt: number[] = [];
configureEnergySignpost(name => { if (name === 'map_ready') mapReadyAt.push(performance.now()); });

function jsFrames(windowMs: number): Promise<{ firstFrameMs: number; frames: number; maxGapMs: number; longFrames: number }> {
  return new Promise(resolve => {
    const start = performance.now();
    let last = start;
    let first = -1;
    let frames = 0;
    let maxGap = 0;
    let long = 0;
    const tick = (now: number) => {
      if (first < 0) first = now - start;
      const gap = now - last;
      if (frames > 0) { maxGap = Math.max(maxGap, gap); if (gap > LONG_JS_FRAME_MS) long += 1; }
      frames += 1;
      last = now;
      if (now - start < windowMs) requestAnimationFrame(tick);
      else resolve({ firstFrameMs: Math.round(first), frames, maxGapMs: Math.round(maxGap), longFrames: long });
    };
    requestAnimationFrame(tick);
  });
}

const round = (value: number | null | undefined, digits = 1) => (value == null ? null : Number(value.toFixed(digits)));

function ResumeProbe({ onDone }: { onDone: () => void }) {
  useMountEffect(() => {
    void setCollectionEnabled(true);
    let cycle = 0;
    let wasBackground = false;
    const sub = AppState.addEventListener('change', state => {
      if (state === 'background') {
        wasBackground = true;
        log(`[resume] background ${JSON.stringify({ cycle: cycle + 1, mapCount: energyObservability.workloadSnapshot().mapCount ?? 0 })}`);
        return;
      }
      if (state !== 'active' || !wasBackground) return;
      wasBackground = false;
      cycle += 1;
      const index = cycle;
      const activeAt = performance.now();
      const readyBefore = mapReadyAt.length;
      void Promise.all([samplePerformance(WINDOW_MS), jsFrames(WINDOW_MS)]).then(([native, js]) => {
        const ready = mapReadyAt.slice(readyBefore);
        log(`[resume] cycle ${JSON.stringify({
          cycle: index,
          mapRebuilt: ready.length > 0,
          mapReadyMs: ready.length ? Math.round(ready[0] - activeAt) : null,
          mapCount: energyObservability.workloadSnapshot().mapCount ?? 0,
          locationFixes,
          js,
          native: native ? {
            uiFps: round(native.uiFps), frameTimeP95Ms: round(native.frameTimeP95Ms), missedFrameRatio: round(native.missedFrameRatio, 3),
            mainThreadDelayMs: round(native.mainThreadDelayMs), cpuTimeMs: round(native.cpuTimeMs), memoryMb: round(native.memoryMb),
            windowMs: round(native.sampleWindowMs),
          } : null,
        })}`);
        if (index >= CYCLES) onDone();
      });
    });
    return () => sub.remove();
  });
  return null;
}

function ResumeScenario() {
  const mapRef = useRef<GroupMapHandle>(null);
  const displayFont = useD6Numbers(true);
  const celebration = useSharedValue(0);
  const [pane, setPane] = useState<D6Pane | null>(null);
  const [flashOn, setFlashOn] = useState(false);
  const synced = useRef(false);
  const [self, setSelf] = useState(ORIGIN);
  const members = useMemo(() => [{ ...ME, coordinates: self },
    { ...PEER, coordinates: { latitude: self.latitude - 0.002, longitude: self.longitude + 0.001 } }], [self]);
  const meetAt = useMemo(() => new Date(NOW + 40 * 60_000).toISOString(), []);

  useMountEffect(() => {
    if (!MOVING) return;
    onFix = setSelf;
    void Location.startLocationUpdatesAsync(LOCATION_TASK, { accuracy: Location.Accuracy.High, distanceInterval: 0,
      pausesUpdatesAutomatically: false, showsBackgroundLocationIndicator: false });
    return () => { onFix = null; };
  });

  useMountEffect(() => {
    const timers = [
      setTimeout(() => setFlashOn(true), 2_500),
      setTimeout(() => {
        void samplePerformance(WINDOW_MS).then(steady => log(`[resume] ready ${JSON.stringify({
          steadyUiFps: round(steady?.uiFps), steadyFrameTimeP95Ms: round(steady?.frameTimeP95Ms), steadyCpuTimeMs: round(steady?.cpuTimeMs),
        })}`));
      }, 3_200),
    ];
    return () => timers.forEach(clearTimeout);
  });

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <GroupMap ref={mapRef} members={members} gathering={STOP} destinations={[STOP]} currentUserId="demo-me"
        initialCenter={ORIGIN} routePoints={ROUTE} selfCoordinates={self} routeColor={D6_ACCENT}
        topOverlap={150} bottomOverlap={130}
        homePresentation={{ currentStopId: STOP.id, dayColor: () => '#4C6FFF', subgroupColors: new Map(),
          onStopPress: () => undefined, onBlankPress: () => setPane(null) }} />
      <D6HomeChrome zh pane={pane} onPaneChange={setPane} stop={{ ...STOP, meetAt }} phase="going" canLead travelMode="drive"
        distance={2_000} eta={26 * 60} arrived={0} total={2} asked={false} busy={false} progress={0.45}
        reduceMotion={false} lowPowerMode={false} thermalState="nominal" displayFont={displayFont} marqueeEnabled marqueeSpeed={30}
        selfEmoji="🌙" selfColor="#8E6CFF" statusColor="#34C759" commandsPresented={false} celebration={celebration}
        onAction={() => undefined} onStop={async () => true} onProfile={() => undefined} onCommands={() => undefined}
        onFit={() => mapRef.current?.fitToMembers()} onLocate={() => mapRef.current?.centerOn(ORIGIN)}
        onTopHeight={() => undefined} itinerary={null} team={null} />
      <ResumeProbe onDone={() => setTimeout(() => log('[simv] resume done'), 4_000)} />
      {flashOn ? <View pointerEvents="none" style={styles.flash} onLayout={() => {
        if (synced.current) return;
        synced.current = true;
        log('[simv] resume sync');
        setTimeout(() => setFlashOn(false), 300);
      }} /> : null}
    </View>
  );
}

function ResumeRoot() {
  return (
    <GestureHandlerRootView style={styles.root}>
      <SafeAreaProvider>
        <PreferencesProvider>
          <ResumeScenario />
        </PreferencesProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0c0e12' },
  flash: { ...StyleSheet.absoluteFill, backgroundColor: '#FF00FF', zIndex: 1000 },
});

registerRootComponent(ResumeRoot);
