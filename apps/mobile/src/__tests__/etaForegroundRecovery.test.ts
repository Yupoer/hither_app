import React from 'react';
import { getDirections } from '../native/maps';
import {
  arrivalCountdownSeconds,
  clampEtaToPhysicalBound,
  maxReasonableEtaSeconds,
  smoothArrivalEstimate,
} from '../utils/etaSmoothing';
import { derivePersonalProgress } from '../utils/personalProgress';
import { usePersonalProgressSurfaces, type PersonalProgressSurfaces } from '../screens/MapScreen/hooks/usePersonalProgressSurfaces';
import { useMapKitRoutes } from '../screens/MapScreen/hooks/useMapKitRoutes';

jest.mock('../native/maps', () => ({ getDirections: jest.fn(), directionsAvailable: jest.fn(() => true) }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { act, create } = require('react-test-renderer') as {
  act: (callback: () => void | Promise<void>) => void | Promise<void>;
  create: (element: React.ReactElement) => {
    update: (next: React.ReactElement) => void;
    unmount: () => void;
  };
};

const mockGetDirections = getDirections as jest.MockedFunction<typeof getDirections>;
const LAT_M = 110_540;
const HOME = { latitude: 25.071, longitude: 121.608 };
const metersSouth = (m: number) => ({ latitude: HOME.latitude - m / LAT_M, longitude: HOME.longitude });

describe('ETA physical sanity bounds', () => {
  it('caps 129 m ETA far below 10-27 minutes for both pin and arrival boundary', () => {
    expect(maxReasonableEtaSeconds(129, 50)).toBeLessThan(150);
    expect(maxReasonableEtaSeconds(129, 0)).toBeLessThan(210);
    expect(maxReasonableEtaSeconds(0, 50)).toBe(0);
    expect(maxReasonableEtaSeconds(40, 50)).toBe(0);
    expect(clampEtaToPhysicalBound(27 * 60, 129, 50)).toBeLessThan(150);
    expect(clampEtaToPhysicalBound(Number.NaN, 129, 50)).toBe(0);
  });

  it('prevents derivePersonalProgress from outputting an unphysical 27-minute ETA at 129 m', () => {
    const model = derivePersonalProgress({
      deviceCoords: metersSouth(129),
      targetCoords: HOME,
      initialDistanceM: 3_000,
      hasDepartedStart: true,
      travelMode: 'transit',
      distanceSource: 'route',
      routeDistanceM: 129,
      routeEtaSeconds: 27 * 60,
      arrivalRadiusM: 50,
    });
    expect(model.distanceMeters).toBe(129);
    expect(model.etaSeconds).not.toBeNull();
    expect(model.etaSeconds!).toBeLessThan(150);
    expect(model.etaToPinSeconds!).toBeLessThan(210);
  });

  it('clamps smoothArrivalEstimate immediately even when elapsed <= 0', () => {
    const initial = smoothArrivalEstimate(null, {
      etaSeconds: 27 * 60,
      nowMs: 100_000,
      remainingDistanceM: 3_000,
      arrivalRadiusM: 50,
    });
    const sameMsAt129m = smoothArrivalEstimate(initial, {
      etaSeconds: 56,
      nowMs: 100_000,
      remainingDistanceM: 129,
      arrivalRadiusM: 50,
    });
    expect(arrivalCountdownSeconds(sameMsAt129m, 100_000)!).toBeLessThan(150);
  });
});

describe('lock-screen to foreground ETA recalculation (129 m after cycling)', () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    jest.useFakeTimers();
    jest.setSystemTime(1_000_000);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('immediately resets EMA on foreground resume and shows ~1 min instead of 27 min at 129 m', async () => {
    let surfaces!: PersonalProgressSurfaces;
    function Harness(props: {
      coords: { latitude: number; longitude: number };
      foregroundActive: boolean;
      routeDistanceM?: number | null;
      routeEtaSeconds?: number | null;
      gen: number;
    }) {
      surfaces = usePersonalProgressSurfaces({
        resetKey: 'trip:home:sess-1',
        foregroundActive: props.foregroundActive,
        deviceCoords: props.coords,
        targetCoords: HOME,
        initialDistanceM: 3_000,
        hasDepartedStart: true,
        travelMode: 'walk',
        distanceSource: 'route',
        routeDistanceM: props.routeDistanceM,
        routeEtaSeconds: props.routeEtaSeconds,
        routeResultGeneration: props.gen,
        arrivalRadiusM: 50,
        sampleAgeMs: 0,
      });
      return null;
    }

    let tree!: ReturnType<typeof create>;
    const farAway = metersSouth(3_000);
    await act(async () => {
      tree = create(React.createElement(Harness, {
        coords: farAway,
        foregroundActive: true,
        routeDistanceM: 3_000,
        routeEtaSeconds: 35 * 60,
        gen: 1,
      }));
    });
    expect(Math.round(surfaces.gatheringCard.etaSeconds! / 60)).toBeGreaterThanOrEqual(30);

    // User locks screen while cycling for 8 minutes to 129 m from home.
    await act(async () => {
      tree.update(React.createElement(Harness, {
        coords: farAway,
        foregroundActive: false,
        routeDistanceM: 3_000,
        routeEtaSeconds: 35 * 60,
        gen: 1,
      }));
    });

    jest.advanceTimersByTime(8 * 60_000);

    // Render 1 on unlock: App becomes active while stale pre-lock coordinates are still in state.
    await act(async () => {
      tree.update(React.createElement(Harness, {
        coords: farAway,
        foregroundActive: true,
        routeDistanceM: 3_000,
        routeEtaSeconds: 35 * 60,
        gen: 1,
      }));
    });

    // Render 2 (1 second later): fresh GPS arrives at 129 m from home (YouBike parked).
    jest.advanceTimersByTime(1_000);
    await act(async () => {
      tree.update(React.createElement(Harness, {
        coords: metersSouth(129),
        foregroundActive: true,
        routeDistanceM: 3_000,
        routeEtaSeconds: 35 * 60,
        gen: 1,
      }));
    });

    expect(surfaces.gatheringCard.distanceMeters!).toBeCloseTo(129, -1);
    expect(surfaces.gatheringCard.etaSeconds!).toBeLessThan(150);
    expect(surfaces.gatheringCard.etaSeconds!).toBeGreaterThan(20);
    expect(surfaces.liveActivityPayload.etaSeconds).toBe(surfaces.gatheringCard.etaSeconds);

    // Render 3 (2 seconds later): fresh MapKit route arrives with exact 129 m / 92 s.
    jest.advanceTimersByTime(2_000);
    await act(async () => {
      tree.update(React.createElement(Harness, {
        coords: metersSouth(129),
        foregroundActive: true,
        routeDistanceM: 129,
        routeEtaSeconds: 92,
        gen: 2,
      }));
    });

    expect(surfaces.gatheringCard.distanceMeters).toBe(129);
    expect(surfaces.gatheringCard.etaSeconds!).toBeCloseTo(92 * (129 - 50) / 129, 0);

    await act(async () => { tree.unmount(); });
  });

  it('snaps ETA immediately when freshness recovers from stale to live after slow GPS reacquisition', async () => {
    let surfaces!: PersonalProgressSurfaces;
    function Harness(props: {
      coords: { latitude: number; longitude: number };
      sampleAgeMs: number;
      routeDistanceM?: number | null;
      routeEtaSeconds?: number | null;
      gen: number;
    }) {
      surfaces = usePersonalProgressSurfaces({
        resetKey: 'trip:home:sess-2',
        foregroundActive: true,
        deviceCoords: props.coords,
        targetCoords: HOME,
        initialDistanceM: 2_000,
        hasDepartedStart: true,
        travelMode: 'walk',
        distanceSource: 'route',
        routeDistanceM: props.routeDistanceM,
        routeEtaSeconds: props.routeEtaSeconds,
        routeResultGeneration: props.gen,
        arrivalRadiusM: 50,
        sampleAgeMs: props.sampleAgeMs,
        staleAfterMs: 30_000,
      });
      return null;
    }

    let tree!: ReturnType<typeof create>;
    await act(async () => {
      tree = create(React.createElement(Harness, {
        coords: metersSouth(600),
        sampleAgeMs: 0,
        routeDistanceM: 600,
        routeEtaSeconds: 500,
        gen: 1,
      }));
    });
    expect(surfaces.gatheringCard.etaSeconds!).toBeGreaterThan(400);

    jest.advanceTimersByTime(45_000);
    await act(async () => {
      tree.update(React.createElement(Harness, {
        coords: metersSouth(600),
        sampleAgeMs: 45_000,
        routeDistanceM: 600,
        routeEtaSeconds: 500,
        gen: 1,
      }));
    });
    expect(surfaces.personalProgress.freshness).toBe('stale');

    jest.advanceTimersByTime(1_000);
    await act(async () => {
      tree.update(React.createElement(Harness, {
        coords: metersSouth(200),
        sampleAgeMs: 0,
        routeDistanceM: 200,
        routeEtaSeconds: 140,
        gen: 2,
      }));
    });
    expect(surfaces.personalProgress.freshness).toBe('live');
    expect(surfaces.gatheringCard.etaSeconds!).toBeCloseTo(140 * (200 - 50) / 200, 0);

    await act(async () => { tree.unmount(); });
  });

  it('recomputes MapKit directions immediately on foreground resume after moving during screen lock', async () => {
    mockGetDirections.mockReset();
    mockGetDirections
      .mockResolvedValueOnce({
        distanceMeters: 2_000,
        expectedTravelTimeSeconds: 1_500,
        points: [metersSouth(2_000), HOME],
      })
      .mockResolvedValueOnce({
        distanceMeters: 129,
        expectedTravelTimeSeconds: 92,
        points: [metersSouth(129), HOME],
      });

    let routes!: ReturnType<typeof useMapKitRoutes>;
    const onSelfRoute = jest.fn();
    function Harness(props: { coords: { latitude: number; longitude: number }; foregroundActive: boolean }) {
      routes = useMapKitRoutes({
        selfCoordinates: props.coords,
        members: [],
        gathering: { id: 'home', coordinates: HOME },
        travelMode: 'walk',
        highAccuracy: true,
        arrivalRadiusM: 50,
        foregroundActive: props.foregroundActive,
        onSelfRoute,
      });
      return routes.lifecycle;
    }

    let tree!: ReturnType<typeof create>;
    await act(async () => {
      tree = create(React.createElement(Harness, { coords: metersSouth(2_000), foregroundActive: true }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockGetDirections).toHaveBeenCalledTimes(1);

    await act(async () => {
      tree.update(React.createElement(Harness, { coords: metersSouth(2_000), foregroundActive: false }));
    });
    // Even if only 3 seconds elapsed (< 9 s near-target interval), returning to foreground at a new position recomputes immediately.
    jest.advanceTimersByTime(3_000);
    await act(async () => {
      tree.update(React.createElement(Harness, { coords: metersSouth(129), foregroundActive: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockGetDirections).toHaveBeenCalledTimes(2);
    expect(routes.selfRoute?.distanceMeters).toBe(129);
    expect(onSelfRoute).toHaveBeenCalledTimes(2);
    await act(async () => { tree.unmount(); });
  });
});
