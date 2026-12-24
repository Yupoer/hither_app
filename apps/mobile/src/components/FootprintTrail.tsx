import React, { useMemo, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Marker, Polyline } from 'react-native-maps';
import { useMountEffect } from '../hooks/useMountEffect';
import { useForegroundClock } from '../state/foregroundUi';
import type { FootprintPoint } from '../state/journeyFootprints';
import {
  FOOTPRINT_FADE_TICK_MS, footprintDots, footprintDotStyle, footprintFreshness, footprintReplayFrame, footprintReplayLoopMs,
} from '../utils/footprintTrail';

const ANCHOR_CENTER = { x: 0.5, y: 0.5 } as const;
const LINE_COLOR = '#8AB4F859';
const BITMAP_CAPTURE_MS = 500;
const REPLAY_FRAME_MS = 33;
const REPLAY_Z_INDEX = 4;

function BitmapCapture({ onDone }: { onDone: () => void }) {
  useMountEffect(() => {
    const timer = setTimeout(onDone, BITMAP_CAPTURE_MS);
    return () => clearTimeout(timer);
  });
  return null;
}

const Dot = React.memo(function Dot({ latitude, longitude, color, opacity }: {
  latitude: number;
  longitude: number;
  color: string;
  opacity: number;
}) {
  const [capturedColor, setCapturedColor] = useState<string | null>(null);
  const capturing = Platform.OS === 'android' && capturedColor !== color;
  const coordinate = useMemo(() => ({ latitude, longitude }), [latitude, longitude]);
  return (
    <>
      {capturing ? <BitmapCapture key={color} onDone={() => setCapturedColor(color)} /> : null}
      <Marker coordinate={coordinate} anchor={ANCHOR_CENTER} opacity={opacity} tappable={false}
        zIndex={0} tracksViewChanges={capturing}>
        <View style={[styles.dot, { backgroundColor: color }]} />
      </Marker>
    </>
  );
});

function ReplayClock({ onFrame }: { onFrame: (elapsedMs: number) => void }) {
  useMountEffect(() => {
    let started: number | null = null;
    let shown = -Infinity;
    let frame = requestAnimationFrame(function tick(now: number) {
      started ??= now;
      if (now - shown >= REPLAY_FRAME_MS) {
        shown = now;
        onFrame(now - started);
      }
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  });
  return null;
}

function ReplayCursor({ points, playing, mapHeading }: {
  points: readonly FootprintPoint[];
  playing: boolean;
  mapHeading: number;
}) {
  const [elapsedMs, setElapsedMs] = useState(0);
  const loopMs = footprintReplayLoopMs(points[points.length - 1].t - points[0].t);
  const { coordinate, heading, opacity } = footprintReplayFrame(points, playing ? elapsedMs : loopMs);
  const android = Platform.OS === 'android';
  return (
    <>
      {playing ? <ReplayClock onFrame={setElapsedMs} /> : null}
      <Marker testID="footprint-replay-cursor" coordinate={coordinate} anchor={ANCHOR_CENTER} opacity={opacity}
        tappable={false} zIndex={REPLAY_Z_INDEX} flat={android} rotation={android ? heading : undefined}>
        <View style={[styles.cursor, android ? null : { transform: [{ rotate: `${heading - mapHeading}deg` }] }]}>
          <Ionicons name="arrow-up" size={18} color="#fff" />
        </View>
      </Marker>
    </>
  );
}

function LiveDots({ points, metersPerPoint }: { points: readonly FootprintPoint[]; metersPerPoint: number }) {
  const { now, lifecycle } = useForegroundClock(FOOTPRINT_FADE_TICK_MS);
  return <>{lifecycle}<Dots points={points} metersPerPoint={metersPerPoint} now={now} /></>;
}

function Dots({ points, metersPerPoint, now }: {
  points: readonly FootprintPoint[];
  metersPerPoint: number;
  now?: number;
}) {
  const dots = useMemo(() => footprintDots(points, metersPerPoint), [points, metersPerPoint]);
  return dots.map(dot => (
    <Dot key={dot.t} latitude={dot.latitude} longitude={dot.longitude}
      {...footprintDotStyle(dot.speedMps, now == null ? 1 : footprintFreshness(now - dot.t))} />
  ));
}

/** This traveller's own trail: one crisp dot per time step, fading with age while live and replayed on a loop in review. */
export function FootprintTrail({ points, metersPerPoint, replay, playing, mapHeading }: {
  points: readonly FootprintPoint[];
  metersPerPoint: number;
  replay: boolean;
  playing: boolean;
  mapHeading: number;
}) {
  return (
    <>
      <Polyline testID="group-map-footprints" coordinates={points as FootprintPoint[]} strokeColor={LINE_COLOR}
        strokeWidth={3} lineCap="round" lineJoin="round" />
      {replay ? <Dots points={points} metersPerPoint={metersPerPoint} />
        : <LiveDots points={points} metersPerPoint={metersPerPoint} />}
      {replay ? <ReplayCursor key={points[0].t} points={points} playing={playing} mapHeading={mapHeading} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  dot: { width: 9, height: 9, borderRadius: 4.5, borderWidth: 1.5, borderColor: '#162447' },
  cursor: {
    width: 30, height: 30, borderRadius: 15, borderWidth: 2.5, borderColor: '#fff',
    backgroundColor: '#3D6BFF', alignItems: 'center', justifyContent: 'center',
  },
});
