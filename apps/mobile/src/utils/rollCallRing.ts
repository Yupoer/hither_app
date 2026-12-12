/** Geometry for the segmented roll-call ring and the check that flies into it. */

export interface Point {
  x: number;
  y: number;
}

export interface RingSegment {
  index: number;
  /** Degrees clockwise from 12 o'clock. */
  startDeg: number;
  sweepDeg: number;
}

export const RING_GAP_DEG = 14;
export const ARRIVAL_STAGGER_MS = 120;

/** Degrees a round stroke cap of `strokeWidth` extends past each end of an arc of `radius`. */
export function roundCapDeg(strokeWidth: number, radius: number): number {
  return (strokeWidth / 2 / radius) * (180 / Math.PI);
}

/**
 * One arc per member, clockwise from the top. `gapDeg` is the empty space a
 * reader sees between neighbours; `capDeg` is how far each round cap reaches
 * past its arc end, so the drawn arcs leave that space open.
 */
export function ringSegments(total: number, gapDeg = RING_GAP_DEG, capDeg = 0): RingSegment[] {
  if (total <= 0) return [];
  const slot = 360 / total;
  if (total === 1) return [{ index: 0, startDeg: 0, sweepDeg: 360 }];
  const gap = Math.min(slot, Math.min(gapDeg, slot * 0.4) + 2 * capDeg);
  return Array.from({ length: total }, (_, index) => ({
    index,
    startDeg: index * slot + gap / 2,
    sweepDeg: slot - gap,
  }));
}

/** Segment that the k-th check of one update lands in, after `filledBefore` filled ones. */
export function arrivalSegmentIndex(filledBefore: number, k: number, total: number): number {
  return Math.max(0, Math.min(total - 1, filledBefore + k));
}

/** Centre of a segment's arc, in the ring's own coordinates. */
export function segmentMidpoint(segment: RingSegment, center: Point, radius: number): Point & { angleDeg: number } {
  const angleDeg = segment.startDeg + segment.sweepDeg / 2;
  const radians = ((angleDeg - 90) * Math.PI) / 180;
  return { x: center.x + radius * Math.cos(radians), y: center.y + radius * Math.sin(radians), angleDeg };
}

/** SVG path of a ring segment's arc, clockwise from its start. */
export function segmentArcPath(segment: RingSegment, center: Point, radius: number): string {
  const point = (deg: number) => {
    const radians = ((deg - 90) * Math.PI) / 180;
    return `${(center.x + radius * Math.cos(radians)).toFixed(2)} ${(center.y + radius * Math.sin(radians)).toFixed(2)}`;
  };
  if (segment.sweepDeg >= 360) {
    const half = segment.startDeg + 180;
    return `M ${point(segment.startDeg)} A ${radius} ${radius} 0 1 1 ${point(half)} A ${radius} ${radius} 0 1 1 ${point(segment.startDeg)}`;
  }
  const large = segment.sweepDeg > 180 ? 1 : 0;
  return `M ${point(segment.startDeg)} A ${radius} ${radius} 0 ${large} 1 ${point(segment.startDeg + segment.sweepDeg)}`;
}

/** Control point that bends a straight flight into an upward arc. */
export function flightControlPoint(from: Point, to: Point, lift = 0.35): Point {
  const midX = (from.x + to.x) / 2;
  const midY = (from.y + to.y) / 2;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return { x: midX, y: midY };
  let nx = -dy / length;
  let ny = dx / length;
  if (ny > 0) {
    nx = -nx;
    ny = -ny;
  }
  return { x: midX + nx * length * lift, y: midY + ny * length * lift };
}

export function quadraticPoint(from: Point, control: Point, to: Point, t: number): Point {
  'worklet';
  const u = 1 - t;
  return {
    x: u * u * from.x + 2 * u * t * control.x + t * t * to.x,
    y: u * u * from.y + 2 * u * t * control.y + t * t * to.y,
  };
}

export function arrivalDelayMs(k: number): number {
  return k * ARRIVAL_STAGGER_MS;
}
