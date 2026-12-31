import type { Coordinates } from '../types';
import type { FootprintPoint } from '../state/journeyFootprints';
import { distanceMeters } from './geo';

const METERS_PER_DEGREE_LATITUDE = 110_540;
const METERS_PER_DEGREE_LONGITUDE = 111_320;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export const FOOTPRINT_STAY_RADIUS_M = 35;
export const FOOTPRINT_STAY_MIN_DURATION_MS = 45_000;
const STAY_SINGLE_SEGMENT_MAX_M = 40;
const STAY_LONG_GAP_MAX_M = 75;
const STAY_MAX_SPEED_MPS = 0.45;
const STAY_LONG_GAP_MAX_SPEED_MPS = 0.3;
const STAY_IMPLIED_WALK_MPS = 1.2;

const TELEPORT_SPIKE_MPS = 55;
const MAX_SPIKE_SPAN_MS = 45_000;
const MIN_SPIKE_DEVIATION_M = 18;
const MIN_SPIKE_DETOUR_RATIO = 1.45;
const SHARP_SPIKE_ANGLE_DEG = 120;
const SHARP_SPIKE_DETOUR_RATIO = 1.75;
const CONTINUITY_HEADING_MAX_DEG = 50;

export const FOOTPRINT_ROAD_SNAP_MAX_M = 65;
const MIN_CORNER_DENSIFY_DEV_M = 8;
const MAX_DENSIFY_DETOUR_RATIO = 2.5;
const MAX_DENSIFY_DETOUR_SLACK_M = 120;
const MAX_DENSIFY_SPEED_MPS = 45;
const MIN_POINT_SEPARATION_M = 1;

export type FootprintPointKind = 'moving' | 'stay';

export interface FootprintFilterOptions {
  referenceRoute?: readonly Coordinates[] | null;
  referenceRoutes?: readonly (readonly Coordinates[])[] | null;
}

interface ProjectedPoint {
  point: Coordinates;
  distanceM: number;
  routeS: number;
  segmentIndex: number;
  routeIndex: number;
}

function localOffset(from: Coordinates, to: Coordinates): { x: number; y: number } {
  const cosLat = Math.cos(((from.latitude + to.latitude) * 0.5) * DEG_TO_RAD);
  const xScale = METERS_PER_DEGREE_LONGITUDE * (cosLat > 0.15 ? cosLat : 0.15);
  return {
    x: (to.longitude - from.longitude) * xScale,
    y: (to.latitude - from.latitude) * METERS_PER_DEGREE_LATITUDE,
  };
}

function pointToSegmentMeters(point: Coordinates, start: Coordinates, end: Coordinates): number {
  const seg = localOffset(start, end);
  const rel = localOffset(start, point);
  const lenSq = seg.x * seg.x + seg.y * seg.y;
  if (lenSq === 0) return Math.hypot(rel.x, rel.y);
  const ratio = Math.max(0, Math.min(1, (rel.x * seg.x + rel.y * seg.y) / lenSq));
  return Math.hypot(rel.x - ratio * seg.x, rel.y - ratio * seg.y);
}

function vectorAngleDegrees(ax: number, ay: number, bx: number, by: number): number | null {
  const aLen = Math.hypot(ax, ay);
  const bLen = Math.hypot(bx, by);
  if (aLen === 0 || bLen === 0) return null;
  const cosine = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (aLen * bLen)));
  return Math.acos(cosine) * RAD_TO_DEG;
}

function turnAngleDegrees(prev: Coordinates, curr: Coordinates, next: Coordinates): number | null {
  const incoming = localOffset(prev, curr);
  const outgoing = localOffset(curr, next);
  return vectorAngleDegrees(incoming.x, incoming.y, outgoing.x, outgoing.y);
}

export function detectFootprintStays(points: readonly FootprintPoint[]): Uint8Array {
  const count = points.length;
  const stayMask = new Uint8Array(count);
  if (count < 2) return stayMask;

  for (let start = 0; start < count - 1; start += 1) {
    let sumLat = points[start]!.latitude;
    let sumLng = points[start]!.longitude;
    let end = start;
    for (let cursor = start + 1; cursor < count; cursor += 1) {
      const candidate = points[cursor]!;
      const len = cursor - start;
      const centroid: Coordinates = { latitude: sumLat / len, longitude: sumLng / len };
      if (
        distanceMeters(points[start]!, candidate) > FOOTPRINT_STAY_RADIUS_M
        || distanceMeters(centroid, candidate) > FOOTPRINT_STAY_RADIUS_M
      ) {
        break;
      }
      sumLat += candidate.latitude;
      sumLng += candidate.longitude;
      end = cursor;
    }
    if (end > start && points[end]!.t - points[start]!.t >= FOOTPRINT_STAY_MIN_DURATION_MS) {
      for (let index = start; index <= end; index += 1) stayMask[index] = 1;
    }
  }

  for (let index = 0; index < count - 1; index += 1) {
    const from = points[index]!;
    const to = points[index + 1]!;
    const dtMs = to.t - from.t;
    if (dtMs < FOOTPRINT_STAY_MIN_DURATION_MS) continue;
    const dist = distanceMeters(from, to);
    const speed = dist / (dtMs / 1_000);
    if (dist <= STAY_SINGLE_SEGMENT_MAX_M && speed <= STAY_MAX_SPEED_MPS) {
      stayMask[index] = 1;
      stayMask[index + 1] = 1;
      continue;
    }
    const impliedDwellMs = dtMs - (dist / STAY_IMPLIED_WALK_MPS) * 1_000;
    if (
      dist <= STAY_LONG_GAP_MAX_M
      && speed <= STAY_LONG_GAP_MAX_SPEED_MPS
      && impliedDwellMs >= FOOTPRINT_STAY_MIN_DURATION_MS
    ) {
      stayMask[index] = 1;
    }
  }

  return stayMask;
}

export function classifyFootprintPoints(points: readonly FootprintPoint[]): FootprintPointKind[] {
  const mask = detectFootprintStays(points);
  const kinds: FootprintPointKind[] = new Array(points.length);
  for (let index = 0; index < points.length; index += 1) {
    kinds[index] = mask[index] === 1 ? 'stay' : 'moving';
  }
  return kinds;
}

function hasAlignedCorridor(
  points: readonly FootprintPoint[],
  prevIndex: number,
  nextIndex: number,
): boolean {
  const hasBefore = prevIndex > 0;
  const hasAfter = nextIndex < points.length - 1;
  const chord = localOffset(points[prevIndex]!, points[nextIndex]!);
  if (hasBefore && hasAfter) {
    const before = localOffset(points[prevIndex - 1]!, points[prevIndex]!);
    const after = localOffset(points[nextIndex]!, points[nextIndex + 1]!);
    const throughAngle = vectorAngleDegrees(before.x, before.y, after.x, after.y);
    const inChord = vectorAngleDegrees(before.x, before.y, chord.x, chord.y);
    const outChord = vectorAngleDegrees(chord.x, chord.y, after.x, after.y);
    return throughAngle != null && throughAngle <= CONTINUITY_HEADING_MAX_DEG
      && inChord != null && inChord <= CONTINUITY_HEADING_MAX_DEG
      && outChord != null && outChord <= CONTINUITY_HEADING_MAX_DEG;
  }
  if (hasBefore) {
    const before = localOffset(points[prevIndex - 1]!, points[prevIndex]!);
    const inChord = vectorAngleDegrees(before.x, before.y, chord.x, chord.y);
    return inChord != null && inChord <= CONTINUITY_HEADING_MAX_DEG;
  }
  if (hasAfter) {
    const after = localOffset(points[nextIndex]!, points[nextIndex + 1]!);
    const outChord = vectorAngleDegrees(chord.x, chord.y, after.x, after.y);
    return outChord != null && outChord <= CONTINUITY_HEADING_MAX_DEG;
  }
  return false;
}

function removeMovingSpikes(points: readonly FootprintPoint[], stayMask: Uint8Array): {
  points: FootprintPoint[];
  stayMask: Uint8Array;
} {
  let current = points.slice();
  let currentStay = Uint8Array.from(stayMask);

  for (let pass = 0; pass < 3 && current.length >= 3; pass += 1) {
    const drop = new Uint8Array(current.length);
    let droppedAny = false;

    for (let index = 1; index < current.length - 1; index += 1) {
      if (currentStay[index] === 1 || drop[index] === 1) continue;
      const prev = current[index - 1]!;
      const curr = current[index]!;
      const next = current[index + 1]!;
      const dtIn = (curr.t - prev.t) / 1_000;
      const dtOut = (next.t - curr.t) / 1_000;
      const dIn = distanceMeters(prev, curr);
      const dOut = distanceMeters(curr, next);
      const dChord = distanceMeters(prev, next);
      if (
        dtIn > 0 && dtOut > 0
        && dIn / dtIn > TELEPORT_SPIKE_MPS
        && dOut / dtOut > TELEPORT_SPIKE_MPS
        && dChord < (dIn + dOut) * 0.65
      ) {
        drop[index] = 1;
        droppedAny = true;
      }
    }

    for (const burstLen of [1, 2]) {
      for (let index = 1; index < current.length - 1; index += 1) {
        const nextIndex = index + burstLen;
        if (nextIndex >= current.length) continue;
        let blocked = drop[index - 1] === 1 || drop[nextIndex] === 1;
        for (let k = index; k < nextIndex && !blocked; k += 1) {
          if (currentStay[k] === 1 || drop[k] === 1) blocked = true;
        }
        if (blocked) continue;
        const prev = current[index - 1]!;
        const next = current[nextIndex]!;
        if (next.t - prev.t > MAX_SPIKE_SPAN_MS) continue;
        const dChord = distanceMeters(prev, next);
        let dPath = 0;
        let maxDev = 0;
        let minDev = Number.POSITIVE_INFINITY;
        for (let k = index; k <= nextIndex; k += 1) {
          dPath += distanceMeters(current[k - 1]!, current[k]!);
          if (k < nextIndex) {
            const dev = pointToSegmentMeters(current[k]!, prev, next);
            if (dev > maxDev) maxDev = dev;
            if (dev < minDev) minDev = dev;
          }
        }
        if (
          maxDev < MIN_SPIKE_DEVIATION_M
          || minDev < MIN_SPIKE_DEVIATION_M * 0.6
          || dPath < dChord * MIN_SPIKE_DETOUR_RATIO
        ) {
          continue;
        }
        const aligned = hasAlignedCorridor(current, index - 1, nextIndex);
        const sharpBounce = burstLen === 1
          && dPath >= dChord * SHARP_SPIKE_DETOUR_RATIO
          && (turnAngleDegrees(prev, current[index]!, next) ?? 0) >= SHARP_SPIKE_ANGLE_DEG;
        if (aligned || sharpBounce) {
          for (let k = index; k < nextIndex; k += 1) drop[k] = 1;
          droppedAny = true;
          index = nextIndex - 1;
        }
      }
    }

    if (!droppedAny) break;
    const nextPoints: FootprintPoint[] = [];
    const nextStay: number[] = [];
    for (let index = 0; index < current.length; index += 1) {
      if (drop[index] === 0) {
        nextPoints.push(current[index]!);
        nextStay.push(currentStay[index]!);
      }
    }
    current = nextPoints;
    currentStay = Uint8Array.from(nextStay);
  }

  return { points: current, stayMask: currentStay };
}

function buildRouteDistances(route: readonly Coordinates[]): Float64Array {
  const cum = new Float64Array(route.length);
  for (let index = 1; index < route.length; index += 1) {
    cum[index] = cum[index - 1]! + distanceMeters(route[index - 1]!, route[index]!);
  }
  return cum;
}

function projectOntoRoute(
  coord: Coordinates,
  route: readonly Coordinates[],
  cumDist: Float64Array,
  routeIndex: number,
): ProjectedPoint | null {
  if (route.length < 2) return null;
  let bestDist = Number.POSITIVE_INFINITY;
  let bestPoint: Coordinates = route[0]!;
  let bestRouteS = 0;
  let bestSegment = 0;

  for (let index = 0; index < route.length - 1; index += 1) {
    const start = route[index]!;
    const end = route[index + 1]!;
    const seg = localOffset(start, end);
    const rel = localOffset(start, coord);
    const lenSq = seg.x * seg.x + seg.y * seg.y;
    const ratio = lenSq === 0 ? 0 : Math.max(0, Math.min(1, (rel.x * seg.x + rel.y * seg.y) / lenSq));
    const dx = rel.x - ratio * seg.x;
    const dy = rel.y - ratio * seg.y;
    const dist = Math.hypot(dx, dy);
    if (dist < bestDist) {
      bestDist = dist;
      bestSegment = index;
      bestPoint = ratio === 0
        ? start
        : ratio === 1
          ? end
          : {
              latitude: start.latitude + (end.latitude - start.latitude) * ratio,
              longitude: start.longitude + (end.longitude - start.longitude) * ratio,
            };
      bestRouteS = cumDist[index]! + (cumDist[index + 1]! - cumDist[index]!) * ratio;
    }
  }

  return { point: bestPoint, distanceM: bestDist, routeS: bestRouteS, segmentIndex: bestSegment, routeIndex };
}

function snapMovingToReferenceRoutes(
  points: readonly FootprintPoint[],
  stayMask: Uint8Array,
  referenceRoutes: readonly (readonly Coordinates[])[],
): FootprintPoint[] {
  if (points.length < 2 || referenceRoutes.length === 0) return points.slice();
  const cumDists = referenceRoutes.map(route => buildRouteDistances(route));
  const projections: (ProjectedPoint | null)[] = points.map((point, index) => {
    if (stayMask[index] === 1) return null;
    let best: ProjectedPoint | null = null;
    for (let routeIndex = 0; routeIndex < referenceRoutes.length; routeIndex += 1) {
      const proj = projectOntoRoute(point, referenceRoutes[routeIndex]!, cumDists[routeIndex]!, routeIndex);
      if (proj && proj.distanceM <= FOOTPRINT_ROAD_SNAP_MAX_M && (!best || proj.distanceM < best.distanceM)) {
        best = proj;
      }
    }
    return best;
  });

  const out: FootprintPoint[] = [];
  const pushPoint = (point: FootprintPoint) => {
    const last = out[out.length - 1];
    if (last && point.t <= last.t) return;
    if (last && distanceMeters(last, point) < MIN_POINT_SEPARATION_M && point.t - last.t < FOOTPRINT_STAY_MIN_DURATION_MS) {
      return;
    }
    out.push(point);
  };

  for (let index = 0; index < points.length; index += 1) {
    const curr = points[index]!;
    const currProj = projections[index];
    const currPoint: FootprintPoint = currProj
      ? { latitude: currProj.point.latitude, longitude: currProj.point.longitude, t: curr.t }
      : curr;

    if (index > 0) {
      const prev = points[index - 1]!;
      const prevProj = projections[index - 1];
      if (
        prevProj
        && currProj
        && prevProj.routeIndex === currProj.routeIndex
        && stayMask[index - 1] === 0
        && stayMask[index] === 0
      ) {
        const referenceRoute = referenceRoutes[currProj.routeIndex]!;
        const cumDist = cumDists[currProj.routeIndex]!;
        const routeDelta = currProj.routeS - prevProj.routeS;
        const routeArcLen = Math.abs(routeDelta);
        const dtMs = curr.t - prev.t;
        const chordLen = distanceMeters(prevProj.point, currProj.point);
        if (
          routeArcLen > MIN_CORNER_DENSIFY_DEV_M
          && dtMs > 1_000
          && routeArcLen <= Math.max(chordLen * MAX_DENSIFY_DETOUR_RATIO, chordLen + MAX_DENSIFY_DETOUR_SLACK_M)
          && routeArcLen / (dtMs / 1_000) <= MAX_DENSIFY_SPEED_MPS
        ) {
          const forward = routeDelta >= 0;
          const intermediate: { coord: Coordinates; s: number }[] = [];
          if (forward) {
            for (let v = prevProj.segmentIndex + 1; v <= currProj.segmentIndex; v += 1) {
              const s = cumDist[v]!;
              if (s > prevProj.routeS + MIN_POINT_SEPARATION_M && s < currProj.routeS - MIN_POINT_SEPARATION_M) {
                intermediate.push({ coord: referenceRoute[v]!, s });
              }
            }
          } else {
            for (let v = prevProj.segmentIndex; v >= currProj.segmentIndex + 1; v -= 1) {
              const s = cumDist[v]!;
              if (s < prevProj.routeS - MIN_POINT_SEPARATION_M && s > currProj.routeS + MIN_POINT_SEPARATION_M) {
                intermediate.push({ coord: referenceRoute[v]!, s });
              }
            }
          }
          const maxBendDev = intermediate.reduce(
            (max, item) => Math.max(max, pointToSegmentMeters(item.coord, prevProj.point, currProj.point)),
            0,
          );
          if (maxBendDev >= MIN_CORNER_DENSIFY_DEV_M) {
            let lastT = out[out.length - 1]?.t ?? prev.t;
            for (const item of intermediate) {
              const fraction = Math.abs(item.s - prevProj.routeS) / routeArcLen;
              const t = Math.min(curr.t - 1, Math.max(lastT + 1, Math.round(prev.t + fraction * dtMs)));
              if (t > lastT && t < curr.t) {
                pushPoint({ latitude: item.coord.latitude, longitude: item.coord.longitude, t });
                lastT = t;
              }
            }
          }
        }
      }
    }

    pushPoint(currPoint);
  }

  return out;
}

export function filterFootprintTrail(
  points: readonly FootprintPoint[],
  options: FootprintFilterOptions = {},
): FootprintPoint[] {
  if (points.length <= 2) return points.slice();
  const stayMask = detectFootprintStays(points);
  const despiked = removeMovingSpikes(points, stayMask);
  const routes: (readonly Coordinates[])[] = [];
  if (options.referenceRoutes) {
    for (const candidate of options.referenceRoutes) {
      if (candidate.length >= 2) routes.push(candidate);
    }
  }
  if (options.referenceRoute && options.referenceRoute.length >= 2) {
    routes.push(options.referenceRoute);
  }
  if (routes.length > 0) {
    return snapMovingToReferenceRoutes(despiked.points, despiked.stayMask, routes);
  }
  return despiked.points;
}
