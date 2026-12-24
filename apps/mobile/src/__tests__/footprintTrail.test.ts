import type { FootprintPoint } from '../state/journeyFootprints';
import { distanceMeters } from '../utils/geo';
import {
  FOOTPRINT_FADE_END_MS, FOOTPRINT_FADE_START_MS, FOOTPRINT_FADED_OPACITY, FOOTPRINT_REPLAY_MAX_LOOP_MS,
  footprintDotIntervalMs, footprintDots, footprintDotStyle, footprintFreshness, footprintReplayFrame,
  footprintReplayLoopMs, footprintReplaySpeed,
} from '../utils/footprintTrail';

const METRES_PER_DEGREE = 111_320;
const START = 1_800_000_000_000;
const north = (metres: number, seconds: number): FootprintPoint =>
  ({ latitude: 25 + metres / METRES_PER_DEGREE, longitude: 121.5, t: START + seconds * 1_000 });
const steady = (speedMps: number, count: number, fromM = 0, fromS = 0) => Array.from({ length: count },
  (_, index) => north(fromM + index * 25, fromS + index * 25 / speedMps));
const minutes = (value: number) => value * 60_000;

describe('dots at equal time steps', () => {
  it('spaces dots by speed even though the stored trail is evenly spaced', () => {
    const walk = steady(1.25, 20);
    const last = walk[walk.length - 1];
    const ride = steady(5, 40, 475, (last.t - START) / 1_000);
    const dots = footprintDots([...walk, ...ride.slice(1)], 0.8);
    const gaps = dots.slice(2).map((dot, index) => ({ gap: distanceMeters(dots[index + 1], dot), t: dot.t }));
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
    const slow = mean(gaps.filter(({ t }) => t <= last.t).map(({ gap }) => gap));
    const fast = mean(gaps.filter(({ t }) => t > last.t + 30_000).map(({ gap }) => gap));
    expect(fast / slow).toBeCloseTo(4, 0);
  });

  it('keeps earlier dots in place while the live trail grows', () => {
    const before = footprintDots(steady(1.25, 20), 0.8);
    expect(footprintDots(steady(1.25, 21), 0.8).slice(0, before.length)).toEqual(before);
  });

  it('packs a long stop without piling dots on top of each other', () => {
    const paused = [...steady(1.25, 10), north(250, 180 + 20 * 60)];
    const dots = footprintDots(paused, 0.8);
    expect(dots.filter(dot => dot.t > paused[9].t)).toHaveLength(6);
  });

  it.each([[0.5, 8], [5, 30], [200, 3 * 60]])('bounds the dots at %s m per point over %s minutes', (metersPerPoint, tripMinutes) => {
    const trail = steady(1.25, Math.floor(tripMinutes * 60 * 1.25 / 25));
    const dots = footprintDots(trail, metersPerPoint);
    expect(dots.length).toBeGreaterThan(0);
    expect(dots.length).toBeLessThanOrEqual(201);
    expect(new Set(dots.map(dot => dot.t)).size).toBe(dots.length);
  });

  it('uses whole hours past the ladder and draws nothing for a single fix', () => {
    expect(footprintDotIntervalMs(steady(1.25, 10), 1_000)).toBe(3 * 3_600_000);
    expect(footprintDots(steady(1.25, 1), 1)).toEqual([]);
  });
});

describe('fading with age', () => {
  it('stays bright for three minutes, fades continuously, and settles after five', () => {
    expect(footprintFreshness(0)).toBe(1);
    expect(footprintFreshness(FOOTPRINT_FADE_START_MS)).toBe(1);
    expect(footprintFreshness((FOOTPRINT_FADE_START_MS + FOOTPRINT_FADE_END_MS) / 2)).toBeCloseTo(0.5);
    expect(footprintFreshness(FOOTPRINT_FADE_END_MS)).toBe(0);
    expect(footprintFreshness(minutes(90))).toBe(0);
    for (let age = 0; age < minutes(6); age += 1_000) {
      const step = footprintFreshness(age) - footprintFreshness(age + 1_000);
      expect(step).toBeGreaterThanOrEqual(0);
      expect(step).toBeLessThan(0.02);
    }
  });

  it('lowers both brightness and opacity, and colours slow, walking and fast differently', () => {
    const total = (color: string) => color.match(/\d+/g)!.reduce((sum, channel) => sum + Number(channel), 0);
    const fresh = footprintDotStyle(1.4, 1);
    const faded = footprintDotStyle(1.4, 0);
    expect(fresh).toEqual({ color: 'rgb(120,190,255)', opacity: 1 });
    expect(faded.opacity).toBe(FOOTPRINT_FADED_OPACITY);
    expect(total(faded.color)).toBeLessThan(total(fresh.color) * 0.7);
    expect(footprintDotStyle(0.2, 1).color).toBe('rgb(255,179,71)');
    expect(footprintDotStyle(20, 1).color).toBe('rgb(94,234,170)');
    expect(footprintDotStyle(0.95, 1).color).toBe('rgb(188,185,163)');
  });
});

describe('replay timeline', () => {
  it.each([
    [1, 60, 1], [5, 60, 5], [30, 60, 30], [60, 120, 30], [120, 240, 30], [180, 360, 30],
  ])('plays %s minutes at %s× in %s seconds', (tripMinutes, speed, seconds) => {
    expect(footprintReplaySpeed(minutes(tripMinutes))).toBe(speed);
    expect(footprintReplayLoopMs(minutes(tripMinutes))).toBe(seconds * 1_000);
    expect(footprintReplayLoopMs(minutes(tripMinutes))).toBeLessThanOrEqual(FOOTPRINT_REPLAY_MAX_LOOP_MS);
  });

  const corner: FootprintPoint[] = [
    north(0, 0), north(300, 240),
    { ...north(300, 480), longitude: 121.5 + 300 / (METRES_PER_DEGREE * Math.cos(25 * Math.PI / 180)) },
  ];

  it('follows recorded time and turns gradually from north to east', () => {
    expect(distanceMeters(footprintReplayFrame(corner, 2_000).coordinate, north(150, 0))).toBeLessThan(1);
    expect(footprintReplayFrame(corner, 2_000).heading).toBeCloseTo(0, 0);
    const turning = footprintReplayFrame(corner, 4_000).heading;
    expect(turning).toBeGreaterThan(30);
    expect(turning).toBeLessThan(60);
    expect(footprintReplayFrame(corner, 6_000).heading).toBeCloseTo(90, 0);
  });

  it('rests at the end, is invisible at the jump, and repeats exactly', () => {
    const loop = footprintReplayLoopMs(minutes(8));
    expect(footprintReplayFrame(corner, loop)).toMatchObject({ opacity: 1, coordinate: { latitude: corner[2].latitude } });
    expect(footprintReplayFrame(corner, loop + 899).opacity).toBeLessThan(0.01);
    expect(footprintReplayFrame(corner, loop + 900).opacity).toBe(0);
    expect(footprintReplayFrame(corner, loop + 900 + 2_000)).toEqual(footprintReplayFrame(corner, 2_000));
  });

  it('keeps the walking direction while standing still', () => {
    const paused = [north(0, 0), north(100, 80), north(108, 80 + 3_600), north(200, 3_760)];
    expect(footprintReplayFrame(paused, 15_000).heading).toBeCloseTo(0, 0);
  });
});
