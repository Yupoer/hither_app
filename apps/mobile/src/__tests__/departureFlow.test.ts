import type { Coordinates, DailyAccommodation, Destination } from '../types';
import {
  departureOrigin,
  departureTimeFromNow,
  detectDeparture,
  nextDepartureLeg,
  nextStopAfter,
  postponedMeetAt,
  stayDestinationIds,
  upcomingRollCall,
  type DepartureDetectionInput,
  type DepartureFix,
} from '../utils/departureFlow';

const M_PER_DEG_LAT = 111_194.93;
const ORIGIN: Coordinates = { latitude: 25, longitude: 121.5 };

function offset(northM: number, eastM = 0): Coordinates {
  return {
    latitude: ORIGIN.latitude + northM / M_PER_DEG_LAT,
    longitude: ORIGIN.longitude + eastM / (M_PER_DEG_LAT * Math.cos((ORIGIN.latitude * Math.PI) / 180)),
  };
}

const NOW = Date.parse('2026-12-12T03:00:00.000Z');
const NEXT = offset(1000);

function fix(userId: string, at: Coordinates | null, overrides: Partial<DepartureFix> = {}): DepartureFix {
  return { userId, coordinates: at, capturedAtMs: NOW - 60_000, accuracyM: 20, ...overrides };
}

function input(members: DepartureFix[], overrides: Partial<DepartureDetectionInput> = {}): DepartureDetectionInput {
  return { origin: ORIGIN, next: { coordinates: NEXT }, hasActiveSession: false, nowMs: NOW, leaderId: 'leader', members, ...overrides };
}

const moving = (id: string, extra: Partial<DepartureFix> = {}) => fix(id, offset(400), extra);
const staying = (id: string) => fix(id, offset(20));

describe('detectDeparture', () => {
  it('fires when the leader and one other member have both left toward the next stop', () => {
    expect(detectDeparture(input([moving('leader'), moving('a'), staying('b')])))
      .toEqual({ kind: 'departed', movingIds: ['leader', 'a'] });
    expect(detectDeparture(input([moving('leader'), staying('a'), staying('b')])))
      .toEqual({ kind: 'idle', reason: 'not_moving' });
  });

  it('never fires while a navigation session is active', () => {
    expect(detectDeparture(input([moving('leader'), moving('a')], { hasActiveSession: true })))
      .toEqual({ kind: 'idle', reason: 'active_session' });
  });

  it('waits for the scheduled start when the next departure time is under 10 minutes away', () => {
    const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
    const members = [moving('leader'), moving('a')];
    expect(detectDeparture(input(members, { next: { coordinates: NEXT, meetAt: at(9.99) } })).kind).toBe('idle');
    expect(detectDeparture(input(members, { next: { coordinates: NEXT, meetAt: at(10) } })).kind).toBe('departed');
    expect(detectDeparture(input(members, { next: { coordinates: NEXT, meetAt: null } })).kind).toBe('departed');
  });

  it('ignores legs shorter than 500 m', () => {
    const near = input([fix('leader', offset(400)), fix('a', offset(400))], { next: { coordinates: offset(495) } });
    expect(detectDeparture(near)).toEqual({ kind: 'idle', reason: 'short_leg' });
    const far = input([fix('leader', offset(350)), fix('a', offset(350))], { next: { coordinates: offset(505) } });
    expect(detectDeparture(far).kind).toBe('departed');
  });

  it('counts a member only 300 m or more from the origin', () => {
    expect(detectDeparture(input([fix('leader', offset(305)), fix('a', offset(305))])).kind).toBe('departed');
    expect(detectDeparture(input([fix('leader', offset(295)), fix('a', offset(305))])).kind).toBe('idle');
  });

  it('counts a member only when 150 m closer to the next stop than the origin is', () => {
    const toward = offset(261.4, 400);
    const sideways = offset(238.7, 400);
    expect(detectDeparture(input([fix('leader', toward), fix('a', offset(400))])).kind).toBe('departed');
    expect(detectDeparture(input([fix('leader', sideways), fix('a', offset(400))])).kind).toBe('idle');
  });

  it('treats a fix older than 15 minutes or less accurate than 150 m as unusable', () => {
    const fresh = input([moving('leader', { capturedAtMs: NOW - 15 * 60_000 }), moving('a', { accuracyM: 150 })]);
    expect(detectDeparture(fresh).kind).toBe('departed');
    const old = input([moving('leader', { capturedAtMs: NOW - 15 * 60_000 - 1 }), moving('a')]);
    expect(detectDeparture(old).kind).toBe('idle');
    const blurry = input([moving('leader'), moving('a', { accuracyM: 151 })]);
    expect(detectDeparture(blurry).kind).toBe('idle');
  });

  it('does not fire while the leader with a usable fix is still at the origin', () => {
    expect(detectDeparture(input([staying('leader'), moving('a'), moving('b'), moving('c')])))
      .toEqual({ kind: 'idle', reason: 'not_moving' });
  });

  it('without a usable leader fix, needs two moving members and more than half of the scope', () => {
    const lost = fix('leader', null);
    expect(detectDeparture(input([lost, moving('a'), moving('b')])).kind).toBe('departed');
    expect(detectDeparture(input([lost, moving('a'), moving('b'), staying('c')])).kind).toBe('idle');
    expect(detectDeparture(input([lost, moving('a')])).kind).toBe('idle');
    expect(detectDeparture(input([fix('leader', offset(400), { capturedAtMs: NOW - 20 * 60_000 }), moving('a'), moving('b')])))
      .toEqual({ kind: 'departed', movingIds: ['a', 'b'] });
  });
});

const stop = (id: string, overrides: Partial<Destination> = {}): Destination =>
  ({ id, title: id, order: 0, day: 1, coordinates: ORIGIN, ...overrides }) as Destination;

describe('nextStopAfter', () => {
  it('returns the next open stop of the same day and scope', () => {
    const done = stop('done', { order: 1, day: 2 });
    const destinations = [
      done,
      stop('other-day', { order: 2, day: 3 }),
      stop('closed', { order: 2, day: 2, closedAt: '2026-12-12T02:00:00Z' }),
      stop('subgroup', { order: 2, day: 2, subgroupId: 'sub' }),
      stop('later', { order: 5, day: 2 }),
      stop('next', { order: 3, day: 2 }),
      stop('before', { order: 0, day: 2 }),
    ];
    expect(nextStopAfter(done, destinations, new Set())?.id).toBe('next');
  });

  it('skips a night stay, which has no departure time', () => {
    const done = stop('done', { order: 1 });
    const hotel = stop('hotel', { order: 2 });
    const stays: DailyAccommodation[] = [{ id: 's', groupId: 'g', stayDate: '2026-12-12', title: 'Hotel', coordinates: ORIGIN, sourceDestinationId: 'hotel' }];
    expect(nextStopAfter(done, [done, hotel, stop('legacy', { order: 3, kind: 'accommodation' })], stayDestinationIds(stays))).toBeNull();
  });
});

describe('departureOrigin', () => {
  const target = stop('target', { order: 4, day: 2 });
  const hotel: DailyAccommodation = { id: 'stay-1', groupId: 'g', stayDate: '2026-12-11', title: 'Hotel', coordinates: offset(-50) };

  it('prefers the stop an active session is gathering at', () => {
    expect(departureOrigin({
      target, destinations: [target], dailyAccommodations: [hotel], departureDate: '2026-12-11',
      gathering: { destinationId: 'museum', title: 'Museum', coordinates: offset(10) },
    })).toEqual({ kind: 'gathering', id: 'museum', title: 'Museum', coordinates: offset(10) });
  });

  it('falls back to the stop completed last that day', () => {
    const destinations = [
      target,
      stop('early', { day: 2, order: 1, closedAt: '2026-12-12T01:00:00Z' }),
      stop('latest', { day: 2, order: 2, closedAt: '2026-12-12T02:30:00Z' }),
      stop('yesterday', { day: 1, order: 9, closedAt: '2026-12-12T02:59:00Z' }),
    ];
    expect(departureOrigin({ target, destinations, gathering: null, dailyAccommodations: [hotel], departureDate: '2026-12-11' })?.id)
      .toBe('latest');
  });

  it('uses the previous night accommodation for the first stop of a day', () => {
    expect(departureOrigin({ target, destinations: [target], gathering: null, dailyAccommodations: [hotel], departureDate: '2026-12-11' }))
      .toEqual({ kind: 'stay', id: 'stay-1', title: 'Hotel', coordinates: hotel.coordinates });
    expect(departureOrigin({ target: stop('day1'), destinations: [], gathering: null, dailyAccommodations: [hotel], departureDate: '2026-12-11' }))
      .toBeNull();
  });
});

describe('meet time arithmetic', () => {
  it('postpones from the stored time, or from the next minute once it has passed', () => {
    expect(postponedMeetAt('2026-12-12T03:10:00.000Z', NOW, 5)).toBe('2026-12-12T03:15:00.000Z');
    expect(postponedMeetAt('2026-12-12T02:50:00.000Z', NOW + 20_000, 5)).toBe('2026-12-12T03:06:00.000Z');
  });

  it('offers departure times on whole minutes from now', () => {
    expect(departureTimeFromNow(NOW + 1_000, 30).toISOString()).toBe('2026-12-12T03:31:00.000Z');
  });
});

describe('upcomingRollCall', () => {
  it('opens the roll call for the soonest future departure, red minutes before it', () => {
    const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
    const call = upcomingRollCall([
      stop('past', { meetAt: at(-1) }),
      stop('later', { meetAt: at(90) }),
      stop('closed', { meetAt: at(5), closedAt: at(-30) }),
      stop('soon', { meetAt: at(20), meetRedMinutes: 15 }),
      stop('untimed'),
    ], NOW, 10);
    expect(call).toEqual({ stop: expect.objectContaining({ id: 'soon' }), key: `soon:${at(20)}`, warnAtMs: NOW + 5 * 60_000, meetAtMs: NOW + 20 * 60_000 });
    expect(upcomingRollCall([stop('later', { meetAt: at(90) })], NOW, 10)?.warnAtMs).toBe(NOW + 80 * 60_000);
    expect(upcomingRollCall([], NOW, 10)).toBeNull();
  });
});

describe('nextDepartureLeg', () => {
  const done = stop('done', { day: 2, order: 1, closedAt: '2026-12-12T02:00:00Z' });
  const next = stop('next', { day: 2, order: 2 });

  it('pairs the next open stop with the stop completed before it today', () => {
    expect(nextDepartureLeg({ destinations: [stop('after', { day: 2, order: 3 }), next, done], dailyAccommodations: [], departureDate: '2026-12-11', today: 2 }))
      .toEqual({ origin: expect.objectContaining({ kind: 'completed', id: 'done' }), next });
  });

  it('does nothing when the next stop is another day or has no origin', () => {
    expect(nextDepartureLeg({ destinations: [next, done], dailyAccommodations: [], departureDate: '2026-12-11', today: 1 })).toBeNull();
    expect(nextDepartureLeg({ destinations: [next], dailyAccommodations: [], departureDate: '2026-12-11', today: null })).toBeNull();
    expect(nextDepartureLeg({ destinations: [], dailyAccommodations: [], departureDate: null, today: null })).toBeNull();
  });
});

