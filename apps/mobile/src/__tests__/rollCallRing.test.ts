import {
  arrivalDelayMs,
  arrivalSegmentIndex,
  flightControlPoint,
  quadraticPoint,
  ringSegments,
  roundCapDeg,
  segmentArcPath,
  segmentMidpoint,
} from '../utils/rollCallRing';

describe('roll-call ring geometry', () => {
  it('splits the ring into one gapped arc per member, clockwise from the top', () => {
    expect(ringSegments(4, 10)).toEqual([
      { index: 0, startDeg: 5, sweepDeg: 80 },
      { index: 1, startDeg: 95, sweepDeg: 80 },
      { index: 2, startDeg: 185, sweepDeg: 80 },
      { index: 3, startDeg: 275, sweepDeg: 80 },
    ]);
    expect(ringSegments(1)).toEqual([{ index: 0, startDeg: 0, sweepDeg: 360 }]);
    expect(ringSegments(0)).toEqual([]);
  });

  it('keeps the requested empty space between round-capped neighbours', () => {
    const cap = roundCapDeg(5, 20.5);
    const [first, second] = ringSegments(6, 14, cap);
    const drawnEnd = first.startDeg + first.sweepDeg + cap;
    const drawnStart = second.startDeg - cap;
    expect(drawnStart - drawnEnd).toBeCloseTo(14);
    for (const segment of ringSegments(30, 14, cap)) expect(segment.sweepDeg).toBeGreaterThanOrEqual(0);
  });

  it('lands the k-th check of an update in the next empty segment', () => {
    expect(arrivalSegmentIndex(2, 0, 6)).toBe(2);
    expect(arrivalSegmentIndex(2, 1, 6)).toBe(3);
    expect(arrivalSegmentIndex(5, 3, 6)).toBe(5);
    expect([0, 1, 2].map(arrivalDelayMs)).toEqual([0, 120, 240]);
  });

  it('places a segment centre on the ring at its mid angle', () => {
    const [first, second] = ringSegments(4, 10);
    const top = segmentMidpoint(first, { x: 20, y: 20 }, 10);
    expect(top.angleDeg).toBe(45);
    expect(top.x).toBeCloseTo(20 + 10 * Math.SQRT1_2);
    expect(top.y).toBeCloseTo(20 - 10 * Math.SQRT1_2);
    const right = segmentMidpoint(second, { x: 0, y: 0 }, 10);
    expect(right.angleDeg).toBe(135);
    expect(right.y).toBeGreaterThan(0);
  });

  it('bends the flight upward and passes through both ends', () => {
    const from = { x: 20, y: 300 };
    const to = { x: 260, y: 40 };
    const control = flightControlPoint(from, to);
    const middle = quadraticPoint(from, control, to, 0.5);
    const straightMiddle = { x: 140, y: 170 };
    expect(middle.y).toBeLessThan(straightMiddle.y);
    expect(quadraticPoint(from, control, to, 0)).toEqual(from);
    expect(quadraticPoint(from, control, to, 1)).toEqual(to);
    expect(flightControlPoint({ x: 0, y: 50 }, { x: 100, y: 50 }).y).toBeLessThan(50);
  });

  it('draws each segment as a clockwise arc and a lone member as a full circle', () => {
    const [first] = ringSegments(4, 10);
    expect(segmentArcPath(first, { x: 10, y: 10 }, 10)).toBe('M 10.87 0.04 A 10 10 0 0 1 19.96 9.13');
    const [whole] = ringSegments(1);
    expect(segmentArcPath(whole, { x: 10, y: 10 }, 10)).toBe('M 10.00 0.00 A 10 10 0 1 1 10.00 20.00 A 10 10 0 1 1 10.00 0.00');
    expect(segmentArcPath({ index: 0, startDeg: 0, sweepDeg: 200 }, { x: 0, y: 0 }, 1)).toContain(' 0 1 1 ');
  });
});
