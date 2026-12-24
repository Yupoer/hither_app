import type { Coordinates } from '../types';
import type { FootprintPoint } from '../state/journeyFootprints';
import { distanceMeters } from './geo';

export const FOOTPRINT_FADE_START_MS = 3 * 60_000;
export const FOOTPRINT_FADE_END_MS = 5 * 60_000;
export const FOOTPRINT_FADED_OPACITY = 0.4;
export const FOOTPRINT_FADED_BRIGHTNESS = 0.6;
const FADE_LEVELS = 20;
export const FOOTPRINT_FADE_TICK_MS = (FOOTPRINT_FADE_END_MS - FOOTPRINT_FADE_START_MS) / FADE_LEVELS;

const DOT_INTERVALS_MS = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 300, 600, 900, 1_800, 3_600].map(seconds => seconds * 1_000);
const MAX_DOTS = 200;
const TYPICAL_DOT_SPACING_PT = 12;
const MIN_DOT_SPACING_PT = 5;

export interface FootprintDot extends Coordinates {
  t: number;
  speedMps: number;
}

function between(a: FootprintPoint, b: FootprintPoint, t: number): Coordinates {
  const ratio = (t - a.t) / (b.t - a.t);
  return {
    latitude: a.latitude + (b.latitude - a.latitude) * ratio,
    longitude: a.longitude + (b.longitude - a.longitude) * ratio,
  };
}

function segmentSpeeds(points: readonly FootprintPoint[]): number[] {
  return points.slice(1).map((point, index) => distanceMeters(points[index], point) * 1_000 / (point.t - points[index].t));
}

/** One time step for the whole trail, so the spacing between dots is proportional to speed at every zoom. */
export function footprintDotIntervalMs(points: readonly FootprintPoint[], metersPerPoint: number): number {
  if (points.length < 2) return DOT_INTERVALS_MS[0];
  const speeds = segmentSpeeds(points).sort((a, b) => a - b);
  const typicalSpeed = speeds[Math.floor(speeds.length / 2)];
  const wanted = Math.max(
    (points[points.length - 1].t - points[0].t) / MAX_DOTS,
    TYPICAL_DOT_SPACING_PT * metersPerPoint * 1_000 / typicalSpeed,
  );
  return DOT_INTERVALS_MS.find(interval => interval >= wanted) ?? Math.ceil(wanted / 3_600_000) * 3_600_000;
}

/** Dots at equal time steps: close together when slow, far apart when fast. */
export function footprintDots(points: readonly FootprintPoint[], metersPerPoint: number): FootprintDot[] {
  if (points.length < 2) return [];
  const interval = footprintDotIntervalMs(points, metersPerPoint);
  const speeds = segmentSpeeds(points);
  const dots: FootprintDot[] = [{ ...points[0], speedMps: speeds[0] }];
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    const firstSlot = Math.floor(from.t / interval) + 1;
    const slots = Math.floor(to.t / interval) - firstSlot + 1;
    const room = Math.max(1, Math.floor(distanceMeters(from, to) / (MIN_DOT_SPACING_PT * metersPerPoint)));
    const count = Math.min(slots, room);
    for (let dot = 0; dot < count; dot += 1) {
      const t = count < slots ? from.t + (dot + 0.5) * (to.t - from.t) / count : (firstSlot + dot) * interval;
      dots.push({ ...between(from, to, t), t, speedMps: speeds[index - 1] });
    }
  }
  return dots;
}

/** 1 for a fresh dot, easing continuously to 0 between the two fade constants. */
export function footprintFreshness(ageMs: number): number {
  const progress = Math.min(1, Math.max(0, (ageMs - FOOTPRINT_FADE_START_MS) / (FOOTPRINT_FADE_END_MS - FOOTPRINT_FADE_START_MS)));
  return 1 - progress * progress * (3 - 2 * progress);
}

const SPEED_COLORS = [
  { speedMps: 0.5, rgb: [255, 179, 71] },
  { speedMps: 1.4, rgb: [120, 190, 255] },
  { speedMps: 5, rgb: [94, 234, 170] },
] as const;

function speedRgb(speedMps: number): readonly number[] {
  const upper = SPEED_COLORS.findIndex(stop => stop.speedMps >= speedMps);
  if (upper === 0) return SPEED_COLORS[0].rgb;
  if (upper < 0) return SPEED_COLORS[SPEED_COLORS.length - 1].rgb;
  const from = SPEED_COLORS[upper - 1];
  const to = SPEED_COLORS[upper];
  const ratio = (speedMps - from.speedMps) / (to.speedMps - from.speedMps);
  return from.rgb.map((channel, index) => channel + (to.rgb[index] - channel) * ratio);
}

/** Amber when slow, sky blue at walking pace, green when fast; dimmer and more transparent once faded. */
export function footprintDotStyle(speedMps: number, freshness: number): { color: string; opacity: number } {
  const level = Math.round(freshness * FADE_LEVELS) / FADE_LEVELS;
  const brightness = FOOTPRINT_FADED_BRIGHTNESS + (1 - FOOTPRINT_FADED_BRIGHTNESS) * level;
  return {
    color: `rgb(${speedRgb(speedMps).map(channel => Math.round(channel * brightness)).join(',')})`,
    opacity: FOOTPRINT_FADED_OPACITY + (1 - FOOTPRINT_FADED_OPACITY) * level,
  };
}

export const FOOTPRINT_REPLAY_MIN_SPEED = 60;
export const FOOTPRINT_REPLAY_MAX_LOOP_MS = 30_000;
const REPLAY_HOLD_MS = 900;
const REPLAY_FADE_MS = 300;
const REPLAY_HEADING_WINDOW_MS = 300;
const REPLAY_HEADING_MIN_M = 4;

/** One minute becomes one second, and faster than that once a loop would run past the cap. */
export function footprintReplaySpeed(durationMs: number): number {
  return Math.max(FOOTPRINT_REPLAY_MIN_SPEED, durationMs / FOOTPRINT_REPLAY_MAX_LOOP_MS);
}

export function footprintReplayLoopMs(durationMs: number): number {
  return durationMs / footprintReplaySpeed(durationMs);
}

function segmentEnd(points: readonly FootprintPoint[], t: number): number {
  const index = points.findIndex(point => point.t >= t);
  return index < 0 ? points.length - 1 : Math.max(1, index);
}

function positionAt(points: readonly FootprintPoint[], t: number): Coordinates {
  const end = segmentEnd(points, t);
  return between(points[end - 1], points[end], t);
}

function bearing(a: Coordinates, b: Coordinates): number {
  const rad = Math.PI / 180;
  const y = Math.sin((b.longitude - a.longitude) * rad) * Math.cos(b.latitude * rad);
  const x = Math.cos(a.latitude * rad) * Math.sin(b.latitude * rad)
    - Math.sin(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.cos((b.longitude - a.longitude) * rad);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

export interface FootprintReplayFrame {
  coordinate: Coordinates;
  heading: number;
  opacity: number;
}

/** Where the walker is after `elapsedMs` of looping playback; it rests at the end, fades out and fades in at the start. */
export function footprintReplayFrame(points: readonly FootprintPoint[], elapsedMs: number): FootprintReplayFrame {
  const start = points[0].t;
  const end = points[points.length - 1].t;
  const speed = footprintReplaySpeed(end - start);
  const cycleMs = footprintReplayLoopMs(end - start) + REPLAY_HOLD_MS;
  const phase = elapsedMs % cycleMs;
  const t = Math.min(end, start + phase * speed);
  const windowMs = REPLAY_HEADING_WINDOW_MS * speed;
  const behind = positionAt(points, Math.max(start, t - windowMs));
  const ahead = positionAt(points, Math.min(end, t + windowMs));
  const segment = segmentEnd(points, t);
  return {
    coordinate: positionAt(points, t),
    heading: distanceMeters(behind, ahead) >= REPLAY_HEADING_MIN_M
      ? bearing(behind, ahead) : bearing(points[segment - 1], points[segment]),
    opacity: Math.min(1, phase / REPLAY_FADE_MS, (cycleMs - phase) / REPLAY_FADE_MS),
  };
}
