import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  liveFootprints, nextFootprint, purgeFootprints, readFootprints, recordFootprint, subscribeFootprints,
  summarizeFootprints, thinFootprints, type FootprintPoint,
} from '../state/journeyFootprints';
import { simulateJourney } from './fixtures/journeySimulation';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

const METRES_PER_DEGREE = 111_320;
const at = (northM: number, t: number, accuracy = 8) => ({
  coordinates: { latitude: 25 + northM / METRES_PER_DEGREE, longitude: 121.5 }, timestamp: t, accuracy,
});
const owner = { userId: 'me', groupId: 'team', destinationId: 'stop' };

beforeEach(async () => {
  await purgeFootprints();
  await AsyncStorage.clear();
});

describe('footprint sampling', () => {
  it('drops a dot every 25 m, every 90 s while crawling, and none while standing or on a poor fix', () => {
    const first = nextFootprint([], at(0, 0))!;
    expect(first).toMatchObject({ t: 0 });
    expect(nextFootprint([first], at(20, 10_000))).toBeNull();
    expect(nextFootprint([first], at(26, 10_000))).not.toBeNull();
    expect(nextFootprint([first], at(9, 95_000))).not.toBeNull();
    expect(nextFootprint([first], at(3, 600_000))).toBeNull();
    expect(nextFootprint([first], at(100, 10_000, 80))).toBeNull();
    expect(nextFootprint([first], at(100, -1))).toBeNull();
  });

  it('keeps about one dot per 25 m on a simulated walk-bike-drive trip and bounds very long trails', () => {
    const journey = simulateJourney([
      { kind: 'move', mode: 'walk', minutes: 6, cruise: 1.35, stopEvery: 120, wait: [20, 60] },
      { kind: 'move', mode: 'bicycle', minutes: 10, cruise: 4.8, stopEvery: 100, wait: [15, 45] },
      { kind: 'pause', minutes: 4 },
      { kind: 'move', mode: 'drive', minutes: 8, cruise: 11, stopEvery: 80, wait: [15, 50] },
    ], { seed: 7 });
    let points: FootprintPoint[] = [];
    for (const second of journey) {
      const point = second.sample && nextFootprint(points, second.sample);
      if (point) points = thinFootprints([...points, point]);
    }
    const travelled = journey.reduce((sum, second) => sum + second.speed, 0);
    expect(points.length).toBeGreaterThan(travelled / 25 * 0.7);
    expect(points.length).toBeLessThan(travelled / 25 * 1.3);
    const long = Array.from({ length: 1_500 }, (_, index) => ({ latitude: 25, longitude: 121, t: index }));
    const thinned = thinFootprints(long);
    expect(thinned.length).toBeLessThanOrEqual(751);
    expect(thinned[0].t).toBe(0);
    expect(thinned.at(-1)?.t).toBe(1_499);
  });
});

describe('footprint storage', () => {
  it('persists the trail per account and stop, notifies live viewers, and erases everything on purge', async () => {
    const notified = jest.fn();
    const unsubscribe = subscribeFootprints(notified);
    await recordFootprint(owner, at(0, 1_000));
    await recordFootprint(owner, at(30, 20_000));
    await recordFootprint(owner, at(35, 25_000));
    expect(liveFootprints(owner)).toHaveLength(2);
    expect(notified).toHaveBeenCalledTimes(2);
    expect(liveFootprints({ ...owner, userId: 'someone-else' })).toHaveLength(0);

    await purgeFootprints();
    expect(await readFootprints(owner)).toEqual([]);
    expect((await AsyncStorage.getAllKeys()).filter(key => key.startsWith('hither.footprint'))).toEqual([]);
    unsubscribe();
  });

  it('reloads a stored trail after the app restarts', async () => {
    await recordFootprint(owner, at(0, 1_000));
    await recordFootprint(owner, at(40, 30_000));
    const stored = await AsyncStorage.getItem('hither.footprint.v1:me:team:stop');
    await purgeFootprints();
    await AsyncStorage.setItem('hither.footprint.v1:me:team:stop', stored!);
    expect((await readFootprints(owner)).map(point => point.t)).toEqual([1_000, 30_000]);
  });
});

describe('footprint storage limits and failures', () => {
  it('keeps the 80 most recent trails per account and evicts the oldest', async () => {
    for (let index = 0; index < 82; index += 1) {
      await recordFootprint({ ...owner, destinationId: `stop-${index}` }, at(0, 1_000 + index));
    }
    const stored = (await AsyncStorage.getAllKeys()).filter(key => key.startsWith('hither.footprint.v1:me:'));
    expect(stored).toHaveLength(80);
    expect(stored).not.toContain('hither.footprint.v1:me:team:stop-0');
    expect(stored).not.toContain('hither.footprint.v1:me:team:stop-1');
    expect(stored).toContain('hither.footprint.v1:me:team:stop-81');
    expect(await readFootprints({ ...owner, destinationId: 'stop-0' })).toEqual([]);
  });

  it('keeps recording in memory when device storage fails, and purge still clears memory', async () => {
    const failure = () => Promise.reject(new Error('disk full'));
    const storage = AsyncStorage as unknown as Record<string, unknown>;
    const methods = ['getItem', 'setItem', 'multiRemove', 'getAllKeys'];
    const originals = methods.map(name => storage[name]);
    for (const name of methods) storage[name] = failure;
    try {
      await expect(recordFootprint(owner, at(0, 1_000))).resolves.toBeUndefined();
      await expect(recordFootprint(owner, at(30, 20_000))).resolves.toBeUndefined();
      expect(liveFootprints(owner)).toHaveLength(2);
      await expect(purgeFootprints()).resolves.toBeUndefined();
      expect(liveFootprints(owner)).toHaveLength(0);
    } finally {
      methods.forEach((name, index) => { storage[name] = originals[index]; });
    }
  });
});

describe('footprint review summary', () => {
  const target = { latitude: 25 + 1_000 / METRES_PER_DEGREE, longitude: 121.5 };
  const trail = [0, 300, 600, 960, 990, 1_000].map((north, index) => ({
    latitude: 25 + north / METRES_PER_DEGREE, longitude: 121.5, t: Date.UTC(2026, 11, 14, 2, index * 5),
  }));

  it('runs from the first dot to the first dot inside the arrival radius', () => {
    const summary = summarizeFootprints(trail, target, 50)!;
    expect(summary.startedAt).toBe(trail[0].t);
    expect(summary.endedAt).toBe(trail[3].t);
    expect(summary.durationMs).toBe(15 * 60_000);
    expect(summary.distanceM).toBeCloseTo(960, -1);
  });

  it('falls back to the closing time, then the last dot, and has nothing to show without dots', () => {
    const short = trail.slice(0, 3);
    expect(summarizeFootprints(short, target, 50, new Date(trail[0].t + 40 * 60_000).toISOString())!.durationMs).toBe(40 * 60_000);
    expect(summarizeFootprints(short, target, 50)!.endedAt).toBe(short[2].t);
    expect(summarizeFootprints([], target, 50)).toBeNull();
  });
});
