import type { Coordinates } from '../types';
import { buildRollCall, type RollCallMember } from '../utils/rollCall';

const ORIGIN: Coordinates = { latitude: 25, longitude: 121.5 };
const NOW = Date.parse('2026-12-12T03:00:00.000Z');
const north = (m: number): Coordinates => ({ latitude: ORIGIN.latitude + m / 111_194.93, longitude: ORIGIN.longitude });
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

function member(userId: string, overrides: Partial<RollCallMember> = {}): RollCallMember {
  return { userId, name: userId, coordinates: north(0), capturedAt: ago(1), ...overrides };
}

describe('buildRollCall', () => {
  it('separates members inside the radius from those still on the way', () => {
    const call = buildRollCall([
      member('here', { coordinates: north(40) }),
      member('edge', { coordinates: north(50) }),
      member('near', { coordinates: north(120) }),
      member('far', { coordinates: north(800) }),
    ], ORIGIN, NOW, 50);
    expect(call.arrived.map(row => row.userId)).toEqual(['here', 'edge']);
    expect(call.pending.map(row => [row.userId, row.status])).toEqual([
      ['near', { kind: 'away', distanceM: 120 }],
      ['far', { kind: 'away', distanceM: 800 }],
    ]);
    expect(call.total).toBe(4);
  });

  it('does not trust a fix older than 15 minutes and reports members without one', () => {
    const call = buildRollCall([
      member('old', { coordinates: north(0), capturedAt: ago(18) }),
      member('limit', { coordinates: north(0), capturedAt: ago(15) }),
      member('none', { coordinates: null, capturedAt: null }),
      member('uploaded', { coordinates: north(300), capturedAt: null, uploadedAt: ago(2) }),
    ], ORIGIN, NOW, 50);
    expect(call.arrived.map(row => row.userId)).toEqual(['limit']);
    expect(call.pending.map(row => [row.userId, row.status])).toEqual([
      ['uploaded', { kind: 'away', distanceM: 300 }],
      ['old', { kind: 'stale', ageMinutes: 18 }],
      ['none', { kind: 'no_fix' }],
    ]);
  });

  it('leaves solo members out of the count', () => {
    const call = buildRollCall([member('a'), member('solo', { solo: true, coordinates: north(900) })], ORIGIN, NOW, 50);
    expect(call.total).toBe(1);
    expect(call.pending).toEqual([]);
  });
});
