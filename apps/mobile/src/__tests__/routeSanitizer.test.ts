import type { Coordinates } from '../types';
import { advanceRouteToCoordinate } from '../utils/advanceRouteToCoordinate';
import { distanceMeters } from '../utils/geo';
import { cleanRoutePolyline } from '../utils/routeSanitizer';

const LAT_M = 110_540;
const LNG_M = 111_320 * Math.cos((25.07 * Math.PI) / 180);
const BASE_LAT = 25.071;
const BASE_LNG = 121.608;

function xy(eastM: number, northM: number): Coordinates {
  return {
    latitude: BASE_LAT + northM / LAT_M,
    longitude: BASE_LNG + eastM / LNG_M,
  };
}

function perpMeters(point: Coordinates, start: Coordinates, end: Coordinates): number {
  const sx = (end.longitude - start.longitude) * LNG_M;
  const sy = (end.latitude - start.latitude) * LAT_M;
  const px = (point.longitude - start.longitude) * LNG_M;
  const py = (point.latitude - start.latitude) * LAT_M;
  const lenSq = sx * sx + sy * sy;
  if (lenSq === 0) return Math.hypot(px, py);
  const t = Math.max(0, Math.min(1, (px * sx + py * sy) / lenSq));
  return Math.hypot(px - t * sx, py - t * sy);
}

describe('cleanRoutePolyline: straight-road notch & start-hook removal', () => {
  it('flattens a rectangular U-shaped crosswalk notch on a straight road (Kangning Rd Sec 3 / Ln 56)', () => {
    const routeWithNotch: Coordinates[] = [
      xy(0, 0),
      xy(0, 45),
      xy(-12, 45),
      xy(-12, 59),
      xy(0, 59),
      xy(0, 129),
    ];

    const cleaned = cleanRoutePolyline(routeWithNotch);
    expect(cleaned).toHaveLength(4);
    for (const point of cleaned) {
      expect(perpMeters(point, xy(0, 0), xy(0, 129))).toBeLessThan(0.5);
    }
    expect(cleaned[0]).toEqual(routeWithNotch[0]);
    expect(cleaned.at(-1)).toEqual(routeWithNotch.at(-1));
  });

  it('flattens an angled trapezoidal jog on a straight road', () => {
    const routeWithJog: Coordinates[] = [
      xy(0, 0),
      xy(0, 35),
      xy(-9, 41),
      xy(-9, 53),
      xy(0, 58),
      xy(0, 120),
    ];

    const cleaned = cleanRoutePolyline(routeWithJog);
    expect(cleaned).toHaveLength(4);
    for (const point of cleaned) {
      expect(perpMeters(point, xy(0, 0), xy(0, 120))).toBeLessThan(0.5);
    }
  });

  it('flattens a notch even when duplicate consecutive vertices or dense corner subdivisions are present', () => {
    const denseNotch: Coordinates[] = [
      xy(0, 0),
      xy(0, 40),
      xy(0, 40),
      xy(-4, 40),
      xy(-11, 40),
      xy(-11, 47),
      xy(-11, 55),
      xy(-5, 55),
      xy(0, 55),
      xy(0, 55),
      xy(0, 129),
    ];

    const cleaned = cleanRoutePolyline(denseNotch);
    for (const point of cleaned) {
      expect(perpMeters(point, xy(0, 0), xy(0, 129))).toBeLessThan(0.5);
    }
  });

  it('strips a backward snapping hook at the route origin', () => {
    const routeWithStartHook: Coordinates[] = [
      xy(7, 10),
      xy(0, 0),
      xy(0, 80),
      xy(0, 140),
    ];

    const cleaned = cleanRoutePolyline(routeWithStartHook);
    expect(cleaned[0]).toEqual(xy(7, 10));
    expect(cleaned.at(-1)).toEqual(xy(0, 140));
    for (let i = 1; i < cleaned.length; i += 1) {
      expect(cleaned[i]!.latitude).toBeGreaterThanOrEqual(cleaned[i - 1]!.latitude - 1e-6);
    }
    expect(cleaned.some(point => distanceMeters(point, xy(0, 0)) < 2)).toBe(false);
  });

  it('preserves genuine 90-degree turns, large block detours, roundabouts, and side-alley destinations', () => {
    const realTurn: Coordinates[] = [
      xy(0, 0),
      xy(0, 60),
      xy(60, 60),
      xy(60, 120),
    ];
    expect(cleanRoutePolyline(realTurn)).toEqual(realTurn);

    const largeDetour: Coordinates[] = [
      xy(0, 0),
      xy(0, 40),
      xy(-45, 40),
      xy(-45, 110),
      xy(0, 110),
      xy(0, 160),
    ];
    expect(cleanRoutePolyline(largeDetour)).toEqual(largeDetour);

    const roundabout: Coordinates[] = [
      xy(0, -50),
      xy(0, -18),
      ...Array.from({ length: 7 }, (_, i) => {
        const angle = -Math.PI / 2 + (i * Math.PI) / 6;
        return xy(Math.cos(angle) * 18, Math.sin(angle) * 18);
      }),
      xy(0, 50),
    ];
    expect(cleanRoutePolyline(roundabout)).toEqual(roundabout);

    const alleyDestination: Coordinates[] = [
      xy(0, 0),
      xy(0, 80),
      xy(-15, 80),
    ];
    expect(cleanRoutePolyline(alleyDestination)).toEqual(alleyDestination);
  });
});

describe('advanceRouteToCoordinate: no start-point backward hook or L-jog', () => {
  it('merges a laterally offset sidewalk blue dot smoothly forward without a 90-degree or backward hook', () => {
    const road: Coordinates[] = [xy(0, 0), xy(0, 100)];
    const sidewalkDot = xy(8, 12);

    const advanced = advanceRouteToCoordinate(road, sidewalkDot);
    expect(advanced[0]).toEqual(sidewalkDot);
    expect(advanced.at(-1)).toEqual(xy(0, 100));
    expect(advanced.length).toBeGreaterThanOrEqual(2);
    expect(advanced[1]!.latitude).toBeGreaterThan(sidewalkDot.latitude);
  });

  it('drops a backward stub when the user stands right near the snapped route start', () => {
    const hookedRoute: Coordinates[] = [
      xy(6, 10),
      xy(0, 0),
      xy(0, 100),
    ];
    const userDot = xy(6, 10);

    const advanced = advanceRouteToCoordinate(hookedRoute, userDot);
    expect(advanced[0]).toEqual(userDot);
    expect(advanced.at(-1)).toEqual(xy(0, 100));
    expect(advanced.some(point => distanceMeters(point, xy(0, 0)) < 2)).toBe(false);
    for (let i = 1; i < advanced.length; i += 1) {
      expect(advanced[i]!.latitude).toBeGreaterThanOrEqual(advanced[i - 1]!.latitude - 1e-6);
    }
  });

  it('does not hook backward when the user is slightly behind the route origin', () => {
    const road: Coordinates[] = [xy(0, 15), xy(0, 120)];
    const behindOffset = xy(6, 20);
    const slightlyBeforeStart = xy(6, 10);

    const adv1 = advanceRouteToCoordinate(road, behindOffset);
    expect(adv1[1]!.latitude).toBeGreaterThan(behindOffset.latitude);

    const adv2 = advanceRouteToCoordinate(road, slightlyBeforeStart);
    expect(adv2[0]).toEqual(slightlyBeforeStart);
    expect(adv2[1]!.latitude).toBeGreaterThan(slightlyBeforeStart.latitude);
  });

  it('avoids a backward hook or L-jog when laterally offset near a short corner vertex', () => {
    const cornerRoute: Coordinates[] = [
      xy(0, -10),
      xy(0, 0),
      xy(-5, 0),
      xy(-5, 129),
    ];
    const userAheadRight = xy(8, 2);

    const advanced = advanceRouteToCoordinate(cornerRoute, userAheadRight);
    expect(advanced[0]).toEqual(userAheadRight);
    expect(advanced.at(-1)).toEqual(xy(-5, 129));
    expect(advanced.some(point => distanceMeters(point, xy(0, 0)) < 1)).toBe(false);
    expect(advanced[1]!.latitude).toBeGreaterThan(userAheadRight.latitude);
  });
});
