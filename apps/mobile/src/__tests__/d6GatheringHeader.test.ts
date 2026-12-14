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

  it('keeps a configured meeting time and its approaching countdown', () => {
    const meetAt = new Date(now + 600_000).toISOString();
    expect(d6MeetingDisplay({ ...stop, meetAt }, 'ready', 4980, now, 'zh-TW'))
      .toEqual({ kind: 'time', value: '10', unit: true, hot: true });
    expect(d6MeetingDisplay({ ...stop, meetAt }, 'going', 4980, now, 'zh-TW'))
      .toEqual({ kind: 'duration', hours: 1, minutes: 23 });
  });

  it.each([
    [3540, { kind: 'time', value: '59', unit: true, hot: true }],
    [3541, { kind: 'duration', hours: 1, minutes: 0 }],
    [3600, { kind: 'duration', hours: 1, minutes: 0 }],
    [4980, { kind: 'duration', hours: 1, minutes: 23 }],
    [35940, { kind: 'duration', hours: 9, minutes: 59 }],
    [36000, { kind: 'duration', hours: 10, minutes: 0 }],
  ])('shows a complete duration for an ETA of %s seconds', (eta, expected) => {
    expect(d6MeetingDisplay(stop, 'going', eta, now, 'zh-TW')).toEqual(expected);
  });

  it('separates calculating, arrival and localized travel facts', () => {
    expect(d6MeetingDisplay(stop, 'going', null, now, 'en-GB')).toEqual({ kind: 'status', status: 'calculating' });
    expect(d6MeetingDisplay(stop, 'going', Infinity, now, 'en-GB')).toEqual({ kind: 'status', status: 'calculating' });
    expect(d6MeetingDisplay(stop, 'arrived', 0, now, 'en-GB')).toEqual({ kind: 'none' });
    expect(d6TravelTime(4980, true)).toBe('1 時 23 分');
    expect(d6TravelTime(4980, false)).toBe('1 h 23 min');
    expect(d6TravelTime(120, true)).toBe('2 分');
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
