import type { Coordinates } from '../types';
import type { RollCallMember } from './rollCall';

const M_PER_DEG_LAT = 111_194.93;

function offsetFrom(origin: Coordinates, northM: number, eastM: number): Coordinates {
  return {
    latitude: origin.latitude + northM / M_PER_DEG_LAT,
    longitude: origin.longitude + eastM / (M_PER_DEG_LAT * Math.cos((origin.latitude * Math.PI) / 180)),
  };
}

/** Approaching members: starting distance and the second they reach the origin. */
const APPROACHING = [
  { userId: 'demo-d', name: '小安', startM: 260, arriveS: 4 },
  { userId: 'demo-e', name: 'Mika', startM: 420, arriveS: 7 },
  { userId: 'demo-f', name: '阿翔', startM: 610, arriveS: 10 },
] as const;

export const ROLL_CALL_DEMO_DURATION_MS = 12_000;

export const ROLL_CALL_DEMO_ORIGIN = { title: '台北 101', coordinates: { latitude: 25.0339, longitude: 121.5645 } } as const;

/**
 * Scripted QA roster for the roll call: two members already at the origin,
 * one with an 18-minute-old fix, and three who walk in a few seconds apart.
 */
export function rollCallDemoMembers(elapsedMs: number, nowMs: number): RollCallMember[] {
  const origin = ROLL_CALL_DEMO_ORIGIN.coordinates;
  const fresh = new Date(nowMs - 5_000).toISOString();
  const elapsedS = Math.max(0, elapsedMs / 1000);
  return [
    { userId: 'demo-a', name: '曉雯', coordinates: offsetFrom(origin, 12, 4), capturedAt: fresh },
    { userId: 'demo-b', name: 'Ken', coordinates: offsetFrom(origin, -20, 25), capturedAt: fresh },
    { userId: 'demo-c', name: '小林', coordinates: offsetFrom(origin, 140, 0), capturedAt: new Date(nowMs - 18 * 60_000).toISOString() },
    ...APPROACHING.map(({ userId, name, startM, arriveS }) => {
      const remainingM = elapsedS >= arriveS ? 15 : 15 + (startM - 15) * (1 - elapsedS / arriveS);
      return { userId, name, coordinates: offsetFrom(origin, remainingM, 0), capturedAt: fresh };
    }),
  ];
}
