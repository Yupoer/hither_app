import { d6MeetingDisplay, d6TravelTime } from '../screens/MapScreen/d6GatheringHeader';
import { journeyBubblesAt, liquidFillOutline, liquidFrontX } from '../utils/journeyFill';
import type { Destination } from '../types';

const stop: Destination = { id: 'stop', title: '集合點', coordinates: { latitude: 25, longitude: 121 }, order: 0, day: 1 };
const now = Date.parse('2026-11-14T08:00:00Z');

describe('D6 gathering header', () => {
  it('leaves the title rail free before departure without a meeting time', () => {
    expect(d6MeetingDisplay(stop, 'ready', 4980, now, 'zh-TW')).toEqual({ kind: 'none' });
    expect(d6MeetingDisplay({ ...stop, meetAt: 'invalid' }, 'ready', null, now, 'zh-TW')).toEqual({ kind: 'none' });
  });

  it('shows a second-precision countdown inside the reminder window and clock time outside', () => {
    const inWindow = new Date(now + 594_000).toISOString();
    expect(d6MeetingDisplay({ ...stop, meetAt: inWindow }, 'ready', 4980, now, 'zh-TW'))
      .toEqual({ kind: 'countdown', minutes: 9, seconds: 54, label: '9:54', hot: true, reminder: '即將出發' });
    expect(d6MeetingDisplay({ ...stop, meetAt: new Date(now + 42_000).toISOString() }, 'ready', 4980, now, 'en-GB'))
      .toEqual({ kind: 'countdown', minutes: 0, seconds: 42, label: '0:42', hot: true, reminder: 'Departing soon' });

    const outsideWindow = new Date(now + 660_000).toISOString();
    const expectedClock = new Date(outsideWindow).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    expect(d6MeetingDisplay({ ...stop, meetAt: outsideWindow }, 'ready', 4980, now, 'zh-TW'))
      .toEqual({ kind: 'time', value: expectedClock, reminder: '集合出發' });
    expect(d6MeetingDisplay({ ...stop, meetAt: new Date(now + 360_000).toISOString(), meetRedMinutes: 5 }, 'ready', 4980, now, 'en-GB'))
      .toMatchObject({ kind: 'time', reminder: 'Departure' });
    expect(d6MeetingDisplay({ ...stop, meetAt: new Date(now + 300_000).toISOString(), meetRedMinutes: 5 }, 'ready', 4980, now, 'en-GB'))
      .toEqual({ kind: 'countdown', minutes: 5, seconds: 0, label: '5:00', hot: true, reminder: 'Departing soon' });
  });

  it('attaches late or meeting-time reminders while going when meetAt is configured', () => {
    const meetAtLate = new Date(now + 600_000).toISOString();
    expect(d6MeetingDisplay({ ...stop, meetAt: meetAtLate }, 'going', 4980, now, 'zh-TW'))
      .toEqual({ kind: 'duration', hours: 1, minutes: 23, reminder: '可能遲到' });
    expect(d6MeetingDisplay({ ...stop, meetAt: meetAtLate }, 'going', 900, now, 'en-GB'))
      .toEqual({ kind: 'countdown', minutes: 15, seconds: 0, label: '15:00', hot: true, reminder: 'May be late' });

    const meetAtOnTime = new Date(now + 3_600_000).toISOString();
    const clockZh = new Date(meetAtOnTime).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    const clockEn = new Date(meetAtOnTime).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    expect(d6MeetingDisplay({ ...stop, meetAt: meetAtOnTime }, 'going', 900, now, 'zh-TW'))
      .toEqual({ kind: 'countdown', minutes: 15, seconds: 0, label: '15:00', hot: true, reminder: `${clockZh} 集合` });
    expect(d6MeetingDisplay({ ...stop, meetAt: meetAtOnTime }, 'going', 900, now, 'en-GB'))
      .toEqual({ kind: 'countdown', minutes: 15, seconds: 0, label: '15:00', hot: true, reminder: `Meet ${clockEn}` });
  });

  it.each([
    [0, { kind: 'countdown', minutes: 0, seconds: 0, label: '0:00', hot: true }],
    [42, { kind: 'countdown', minutes: 0, seconds: 42, label: '0:42', hot: true }],
    [3540, { kind: 'countdown', minutes: 59, seconds: 0, label: '59:00', hot: true }],
    [3599, { kind: 'countdown', minutes: 59, seconds: 59, label: '59:59', hot: true }],
    [3600, { kind: 'duration', hours: 1, minutes: 0 }],
    [4980, { kind: 'duration', hours: 1, minutes: 23 }],
    [35940, { kind: 'duration', hours: 9, minutes: 59 }],
    [86340, { kind: 'duration', hours: 23, minutes: 59 }],
    [86400, { kind: 'daysDuration', days: 1, hours: 0 }],
    [93240, { kind: 'daysDuration', days: 1, hours: 1 }],
    [129600, { kind: 'daysDuration', days: 1, hours: 12 }],
  ])('formats going ETA of %s seconds across countdown, hours, and days', (eta, expected) => {
    expect(d6MeetingDisplay(stop, 'going', eta, now, 'zh-TW')).toEqual(expected);
  });

  it('separates calculating, arrival and localized travel facts', () => {
    expect(d6MeetingDisplay(stop, 'going', null, now, 'en-GB')).toEqual({ kind: 'status', status: 'calculating' });
    expect(d6MeetingDisplay(stop, 'going', Infinity, now, 'en-GB')).toEqual({ kind: 'status', status: 'calculating' });
    expect(d6MeetingDisplay(stop, 'arrived', 0, now, 'en-GB')).toEqual({ kind: 'none' });
    expect(d6TravelTime(4980, true)).toBe('1 時 23 分');
    expect(d6TravelTime(4980, false)).toBe('1 h 23 min');
    expect(d6TravelTime(120, true)).toBe('2 分');
    expect(d6TravelTime(86400, true)).toBe('1 天');
    expect(d6TravelTime(129600, false)).toBe('1 d 12 h');
    expect(d6TravelTime(null, true)).toBe('—');
  });
});

describe('journey button liquid', () => {
  it('moves bubbles to the right inside the filled part and keeps emission bounded throughout a long journey', () => {
    const first = journeyBubblesAt(500, 200, 50)[0];
    const later = journeyBubblesAt(600, 200, 50).find(bubble => bubble.radius === first.radius);
    expect(later!.x).toBeGreaterThan(first.x);
    for (const time of [1000, 60_000, 3_600_000]) {
      const bubbles = journeyBubblesAt(time, 200, 50);
      expect(bubbles.length).toBeGreaterThan(0);
      expect(bubbles.length).toBeLessThanOrEqual(40);
      for (const bubble of bubbles) {
        expect(bubble.x + bubble.radius).toBeLessThanOrEqual(200);
        expect(bubble.y).toBeGreaterThanOrEqual(bubble.radius);
        expect(bubble.y).toBeLessThanOrEqual(50 - bubble.radius);
      }
    }
    expect(journeyBubblesAt(5_000, 4, 50)).toEqual([]);
  });

  it('ends the fill in a moving wave that flattens when empty or full', () => {
    const front = [0, 10, 20, 30, 40, 50].map(y => liquidFrontX(y, 0, 150, 300, 50));
    expect(new Set(front.map(x => Math.round(x))).size).toBeGreaterThan(2);
    expect(Math.max(...front.map(x => Math.abs(x - 150)))).toBeLessThanOrEqual(5);
    expect(liquidFrontX(25, 400, 150, 300, 50)).not.toBeCloseTo(liquidFrontX(25, 0, 150, 300, 50), 1);
    expect(liquidFrontX(25, 400, 300, 300, 50)).toBe(300);
    expect(liquidFrontX(25, 400, 0, 300, 50)).toBe(0);
    const outline = liquidFillOutline(400, 0.5, 300, 50);
    for (let index = 0; index < outline.length; index += 2) {
      expect(outline[index]).toBeGreaterThanOrEqual(0);
      expect(outline[index]).toBeLessThanOrEqual(300);
    }
  });
});
