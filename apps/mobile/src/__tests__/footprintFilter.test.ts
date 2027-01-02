import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Coordinates } from '../types';
import {
  liveFootprintRoute,
  liveFootprintRoutes,
  mergeFootprintRouteLegs,
  nextFootprint,
  purgeFootprints,
  readFootprints,
  recordFootprint,
  recordFootprintRoute,
  thinFootprints,
  type FootprintPoint,
} from '../state/journeyFootprints';
import {
  classifyFootprintPoints,
  detectFootprintStays,
  filterFootprintTrail,
  FOOTPRINT_STAY_MIN_DURATION_MS,
} from '../utils/footprintFilter';
import { distanceMeters } from '../utils/geo';

jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'));

const LAT_M = 110_540;
const LNG_M = 111_320 * Math.cos((25 * Math.PI) / 180);
const BASE_LAT = 25.07;
const BASE_LNG = 121.6;
const T0 = 1_800_000_000_000;

function coordXY(eastM: number, northM: number): Coordinates {
  return {
    latitude: BASE_LAT + northM / LAT_M,
    longitude: BASE_LNG + eastM / LNG_M,
  };
}

function pt(eastM: number, northM: number, seconds: number): FootprintPoint {
  return { ...coordXY(eastM, northM), t: T0 + seconds * 1_000 };
}

beforeEach(async () => {
  await purgeFootprints();
  await AsyncStorage.clear();
});

describe('footprintFilter: moving drift vs road turn vs indoor stay', () => {
  it('snaps steady-speed lateral drift cutting across a city block back onto the road', () => {
    const road: Coordinates[] = [
      coordXY(0, 0),
      coordXY(0, 100),
      coordXY(0, 200),
      coordXY(0, 300),
    ];
    const driftingTrail: FootprintPoint[] = [
      pt(0, 0, 0),
      pt(2, 40, 25),
      pt(32, 90, 55),
      pt(35, 140, 85),
      pt(30, 190, 115),
      pt(3, 240, 145),
      pt(0, 290, 175),
    ];

    expect(classifyFootprintPoints(driftingTrail).every(kind => kind === 'moving')).toBe(true);

    const filtered = filterFootprintTrail(driftingTrail, { referenceRoute: road });
    expect(filtered.length).toBeGreaterThanOrEqual(driftingTrail.length);
    for (const point of filtered) {
      const eastOffsetM = Math.abs((point.longitude - BASE_LNG) * LNG_M);
      expect(eastOffsetM).toBeLessThan(1.5);
    }
  });

  it('densifies a low-sampling straight chord around a corner instead of slicing through the block', () => {
    const lShapedRoad: Coordinates[] = [
      coordXY(0, 0),
      coordXY(0, 100),
      coordXY(100, 100),
    ];
    const sparseMoving: FootprintPoint[] = [
      pt(0, 10, 0),
      pt(0, 40, 20),
      pt(80, 100, 95),
      pt(100, 100, 110),
    ];

    const filtered = filterFootprintTrail(sparseMoving, { referenceRoute: lShapedRoad });
    const hasCorner = filtered.some(point => distanceMeters(point, coordXY(0, 100)) < 2);
    expect(hasCorner).toBe(true);
    for (let i = 1; i < filtered.length; i += 1) {
      expect(filtered[i]!.t).toBeGreaterThan(filtered[i - 1]!.t);
    }
  });

  it('removes transient GPS jumps into buildings even without a reference route', () => {
    const trailWithSpike: FootprintPoint[] = [
      pt(0, 0, 0),
      pt(0, 30, 20),
      pt(42, 45, 30),
      pt(0, 60, 40),
      pt(0, 90, 60),
    ];

    const filtered = filterFootprintTrail(trailWithSpike);
    expect(filtered).toHaveLength(4);
    expect(filtered.every(point => Math.abs((point.longitude - BASE_LNG) * LNG_M) < 2)).toBe(true);

    const teleportTrail: FootprintPoint[] = [
      pt(0, 0, 0),
      pt(0, 30, 20),
      pt(300, 40, 23),
      pt(0, 45, 26),
      pt(0, 75, 46),
    ];
    const cleanedTeleport = filterFootprintTrail(teleportTrail);
    expect(cleanedTeleport).toHaveLength(4);
    expect(cleanedTeleport.some(point => Math.abs((point.longitude - BASE_LNG) * LNG_M) > 100)).toBe(false);
  });

  it('preserves a normal 90-degree turn along a road both with and without a reference route', () => {
    const normalTurn: FootprintPoint[] = [
      pt(0, 0, 0),
      pt(0, 30, 20),
      pt(0, 60, 40),
      pt(0, 90, 60),
      pt(30, 90, 80),
      pt(60, 90, 100),
      pt(90, 90, 120),
    ];

    const withoutRoute = filterFootprintTrail(normalTurn);
    expect(withoutRoute).toHaveLength(normalTurn.length);
    expect(withoutRoute.some(point => distanceMeters(point, coordXY(0, 90)) < 1)).toBe(true);

    const alternateRoad: Coordinates[] = [coordXY(0, 0), coordXY(0, 200)];
    const offRouteTurn = filterFootprintTrail(normalTurn, { referenceRoute: alternateRoad });
    expect(offRouteTurn.some(point => distanceMeters(point, coordXY(90, 90)) < 1)).toBe(true);
  });

  it('preserves indoor points when entering a convenience store for 5 minutes and exiting', () => {
    const road: Coordinates[] = [
      coordXY(0, 0),
      coordXY(0, 100),
      coordXY(0, 200),
    ];
    const storeStop: FootprintPoint[] = [
      pt(0, 0, 0),
      pt(0, 30, 20),
      pt(0, 60, 40),
      pt(24, 65, 60),
      pt(28, 70, 150),
      pt(23, 66, 250),
      pt(26, 68, 360),
      pt(0, 85, 385),
      pt(0, 120, 410),
      pt(0, 160, 438),
    ];

    const stays = detectFootprintStays(storeStop);
    expect(stays[3]).toBe(1);
    expect(stays[4]).toBe(1);
    expect(stays[5]).toBe(1);
    expect(stays[6]).toBe(1);
    expect(stays[0]).toBe(0);
    expect(stays[9]).toBe(0);

    const filtered = filterFootprintTrail(storeStop, { referenceRoute: road });
    const indoorPoints = filtered.filter(point => (point.longitude - BASE_LNG) * LNG_M > 20);
    expect(indoorPoints.length).toBe(4);
    expect(indoorPoints[indoorPoints.length - 1]!.t - indoorPoints[0]!.t)
      .toBeGreaterThanOrEqual(FOOTPRINT_STAY_MIN_DURATION_MS);
  });

  it('preserves a single-fix completely stationary 5-minute indoor stay without pulling it to the road', () => {
    const road: Coordinates[] = [coordXY(0, 0), coordXY(0, 200)];
    const singleFixStore: FootprintPoint[] = [
      pt(0, 0, 0),
      pt(0, 40, 28),
      pt(25, 50, 50),
      pt(0, 60, 355),
      pt(0, 100, 385),
    ];

    const stays = detectFootprintStays(singleFixStore);
    expect(stays[2]).toBe(1);

    const filtered = filterFootprintTrail(singleFixStore, { referenceRoute: road });
    expect(filtered.some(point => (point.longitude - BASE_LNG) * LNG_M > 20)).toBe(true);
  });

  it('preserves an indoor store point when the 5-minute dwell gap happens before the indoor fix or exits 55 m away', () => {
    const road: Coordinates[] = [coordXY(0, 0), coordXY(0, 200)];

    const dwellBeforeIndoor: FootprintPoint[] = [
      pt(0, 0, 0),
      pt(0, 60, 40),
      pt(25, 65, 350),
      pt(0, 85, 370),
      pt(0, 125, 400),
    ];
    const filteredBefore = filterFootprintTrail(dwellBeforeIndoor, { referenceRoute: road });
    expect(filteredBefore.some(point => (point.longitude - BASE_LNG) * LNG_M > 20)).toBe(true);

    const lateExitReacquire: FootprintPoint[] = [
      pt(0, 0, 0),
      pt(0, 40, 28),
      pt(25, 65, 60),
      pt(0, 115, 385),
      pt(0, 160, 420),
    ];
    const filteredLate = filterFootprintTrail(lateExitReacquire, { referenceRoute: road });
    expect(filteredLate.some(point => (point.longitude - BASE_LNG) * LNG_M > 20)).toBe(true);
  });
});

describe('journeyFootprints integration with corner sampling, thinning, and reference route', () => {
  it('captures a turn vertex below 25 m and rejects impossible-speed teleports in nextFootprint', () => {
    const p0 = pt(0, 0, 0);
    const p1 = pt(0, 30, 20);
    const corner = nextFootprint([p0, p1], {
      coordinates: coordXY(16, 30),
      timestamp: T0 + 30_000,
      accuracy: 8,
    });
    expect(corner).not.toBeNull();

    const teleport = nextFootprint([p0, p1], {
      coordinates: coordXY(500, 30),
      timestamp: T0 + 22_000,
      accuracy: 10,
    });
    expect(teleport).toBeNull();
  });

  it('preserves stay clusters and corners when thinning a full trail', () => {
    const full: FootprintPoint[] = [];
    for (let i = 0; i < 1_500; i += 1) {
      if (i >= 500 && i <= 505) {
        full.push(pt(25, 500 * 25, i * 20));
      } else if (i > 505) {
        full.push(pt((i - 505) * 25, 500 * 25, i * 20));
      } else {
        full.push(pt(0, i * 25, i * 20));
      }
    }
    const thinned = thinFootprints(full);
    expect(thinned.length).toBeLessThanOrEqual(751);
    expect(thinned[0]).toEqual(full[0]);
    expect(thinned.at(-1)).toEqual(full.at(-1));
    expect(thinned.some(point => point.t === full[502]!.t)).toBe(true);
  });

  it('persists and applies the stored reference route on readFootprints and cleans it on purge', async () => {
    const owner = { userId: 'me', groupId: 'g1', destinationId: 'stop-1' };
    const road: Coordinates[] = [coordXY(0, 0), coordXY(0, 120), coordXY(0, 240)];
    await recordFootprintRoute(owner, road);
    expect(liveFootprintRoute(owner).length).toBeGreaterThanOrEqual(2);

    await recordFootprint(owner, { coordinates: coordXY(0, 0), timestamp: T0, accuracy: 8 });
    await recordFootprint(owner, { coordinates: coordXY(30, 60), timestamp: T0 + 40_000, accuracy: 12 });
    await recordFootprint(owner, { coordinates: coordXY(32, 120), timestamp: T0 + 80_000, accuracy: 12 });
    await recordFootprint(owner, { coordinates: coordXY(0, 180), timestamp: T0 + 120_000, accuracy: 8 });

    const reviewed = await readFootprints(owner);
    expect(reviewed.length).toBeGreaterThanOrEqual(4);
    for (const point of reviewed) {
      expect(Math.abs((point.longitude - BASE_LNG) * LNG_M)).toBeLessThan(1.5);
    }

    await purgeFootprints();
    expect(liveFootprintRoute(owner)).toEqual([]);
    expect(liveFootprintRoutes(owner)).toEqual([]);
  });

  it('preserves the already-walked road prefix when mid-journey route refreshes shrink to the remaining leg', async () => {
    const owner = { userId: 'me', groupId: 'g1', destinationId: 'stop-2' };
    const fullRoad: Coordinates[] = [coordXY(0, 0), coordXY(0, 200), coordXY(0, 500)];
    const remainingRoad: Coordinates[] = [coordXY(0, 380), coordXY(0, 500)];
    const detourRoad: Coordinates[] = [coordXY(150, 100), coordXY(150, 300)];

    await recordFootprintRoute(owner, fullRoad);
    await recordFootprintRoute(owner, remainingRoad);
    expect(liveFootprintRoutes(owner)).toHaveLength(1);
    expect(liveFootprintRoute(owner)[0]!.latitude).toBeCloseTo(fullRoad[0]!.latitude, 5);

    const mergedWithDetour = mergeFootprintRouteLegs(liveFootprintRoutes(owner), detourRoad);
    expect(mergedWithDetour).toHaveLength(2);

    await recordFootprint(owner, { coordinates: coordXY(0, 0), timestamp: T0, accuracy: 8 });
    await recordFootprint(owner, { coordinates: coordXY(30, 100), timestamp: T0 + 60_000, accuracy: 12 });
    await recordFootprint(owner, { coordinates: coordXY(28, 220), timestamp: T0 + 120_000, accuracy: 12 });
    await recordFootprint(owner, { coordinates: coordXY(0, 420), timestamp: T0 + 240_000, accuracy: 8 });

    const reviewed = await readFootprints(owner);
    for (const point of reviewed) {
      expect(Math.abs((point.longitude - BASE_LNG) * LNG_M)).toBeLessThan(2);
    }
  });
});
