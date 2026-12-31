import type { Coordinates } from '../types';
import { distanceMeters } from './geo';

const METERS_PER_DEGREE_LATITUDE = 110_540;
const METERS_PER_DEGREE_LONGITUDE = 111_320;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

const MAX_START_HOOK_PREFIX_M = 40;
const MAX_START_HOOK_STUB_M = 28;
const START_HOOK_PASS_RADIUS_M = 22;
const START_HOOK_REVERSE_DEG = 95;
const START_HOOK_MERGE_CAP_M = 18;
const SAME_POINT_M = 0.75;

const MAX_NOTCH_VERTICES = 14;
const MIN_NOTCH_SPAN_M = 2;
const MAX_NOTCH_SPAN_M = 55;
const MAX_NOTCH_ARC_M = 95;
const MIN_NOTCH_DETOUR_RATIO = 1.15;
const MIN_NOTCH_DEPTH_M = 2.5;
const MAX_NOTCH_DEPTH_M = 28;
const NOTCH_ALONG_SLACK_M = 10;
const NOTCH_CORRIDOR_MAX_DEG = 22;
const NOTCH_MAX_LATERAL_SHIFT_M = 6;
const NOTCH_MIN_DEPARTURE_DEG = 35;
const NOTCH_ENTRY_PREFILTER_COS = Math.cos(10 * DEG_TO_RAD);
const NOTCH_MIN_TURN_FROM_CORRIDOR_DEG = NOTCH_MIN_DEPARTURE_DEG - NOTCH_CORRIDOR_MAX_DEG;
const CORRIDOR_LOOKAHEAD_M = 12;
const CORRIDOR_STEP_BEND_MAX_DEG = 20;

interface Vec2 {
  x: number;
  y: number;
}

function localOffset(from: Coordinates, to: Coordinates): Vec2 {
  const cosLat = Math.cos(((from.latitude + to.latitude) * 0.5) * DEG_TO_RAD);
  const xScale = METERS_PER_DEGREE_LONGITUDE * (cosLat > 0.15 ? cosLat : 0.15);
  return {
    x: (to.longitude - from.longitude) * xScale,
    y: (to.latitude - from.latitude) * METERS_PER_DEGREE_LATITUDE,
  };
}

function unitVector(vec: Vec2): Vec2 | null {
  const len = Math.hypot(vec.x, vec.y);
  if (len < 1e-6) return null;
  return { x: vec.x / len, y: vec.y / len };
}

function angleBetweenDegrees(a: Vec2, b: Vec2): number | null {
  const ua = unitVector(a);
  const ub = unitVector(b);
  if (!ua || !ub) return null;
  const cosine = Math.max(-1, Math.min(1, ua.x * ub.x + ua.y * ub.y));
  return Math.acos(cosine) * RAD_TO_DEG;
}

function projectPointToSegment(point: Coordinates, start: Coordinates, end: Coordinates): {
  ratio: number;
  distanceM: number;
  segLenM: number;
  projected: Coordinates;
} {
  const seg = localOffset(start, end);
  const rel = localOffset(start, point);
  const lenSq = seg.x * seg.x + seg.y * seg.y;
  const segLenM = Math.sqrt(lenSq);
  const ratio = lenSq === 0 ? 0 : Math.max(0, Math.min(1, (rel.x * seg.x + rel.y * seg.y) / lenSq));
  const dx = rel.x - ratio * seg.x;
  const dy = rel.y - ratio * seg.y;
  return {
    ratio,
    distanceM: Math.hypot(dx, dy),
    segLenM,
    projected: ratio === 0
      ? start
      : ratio === 1
        ? end
        : {
            latitude: start.latitude + (end.latitude - start.latitude) * ratio,
            longitude: start.longitude + (end.longitude - start.longitude) * ratio,
          },
  };
}

function interpolateSegment(start: Coordinates, end: Coordinates, ratio: number): Coordinates {
  const t = Math.max(0, Math.min(1, ratio));
  if (t <= 0) return start;
  if (t >= 1) return end;
  return {
    latitude: start.latitude + (end.latitude - start.latitude) * t,
    longitude: start.longitude + (end.longitude - start.longitude) * t,
  };
}

export function stripStartHook(points: readonly Coordinates[]): readonly Coordinates[] {
  if (points.length < 3) return points;
  const origin = points[0]!;
  const firstStep = localOffset(origin, points[1]!);
  const firstLen = Math.hypot(firstStep.x, firstStep.y);
  if (firstLen < SAME_POINT_M || firstLen > MAX_START_HOOK_STUB_M) return points;

  let cumLen = firstLen;
  for (let k = 1; k < points.length - 1 && cumLen <= MAX_START_HOOK_PREFIX_M; k += 1) {
    const segStart = points[k]!;
    const segEnd = points[k + 1]!;
    const segVec = localOffset(segStart, segEnd);
    const reverseAngle = angleBetweenDegrees(firstStep, segVec);
    if (reverseAngle != null && reverseAngle >= START_HOOK_REVERSE_DEG) {
      const proj = projectPointToSegment(origin, segStart, segEnd);
      if (proj.distanceM <= START_HOOK_PASS_RADIUS_M && distanceMeters(origin, segStart) <= MAX_START_HOOK_PREFIX_M) {
        const remainingM = (1 - proj.ratio) * proj.segLenM;
        const leadM = proj.distanceM >= SAME_POINT_M
          ? Math.min(remainingM, Math.min(START_HOOK_MERGE_CAP_M, proj.distanceM * 1.25))
          : 0;
        const out: Coordinates[] = [origin];
        if (proj.segLenM > SAME_POINT_M && remainingM - leadM > SAME_POINT_M) {
          const mergeRatio = proj.ratio + leadM / proj.segLenM;
          const mergePoint = interpolateSegment(segStart, segEnd, mergeRatio);
          if (distanceMeters(origin, mergePoint) >= SAME_POINT_M) {
            out.push(mergePoint);
          }
        }
        for (let idx = k + 1; idx < points.length; idx += 1) {
          const prev = out[out.length - 1]!;
          if (distanceMeters(prev, points[idx]!) >= SAME_POINT_M) {
            out.push(points[idx]!);
          }
        }
        return out;
      }
    }
    cumLen += distanceMeters(segStart, segEnd);
  }
  return points;
}

function corridorUnitDirection(points: readonly Coordinates[], anchorIndex: number, step: -1 | 1): Vec2 | null {
  const anchor = points[anchorIndex]!;
  let cursor = anchorIndex + step;
  if (cursor < 0 || cursor >= points.length) return null;
  let baseVec = step === -1 ? localOffset(points[cursor]!, anchor) : localOffset(anchor, points[cursor]!);
  let baseUnit = unitVector(baseVec);
  let bestVec = baseVec;
  let accumulated = Math.hypot(baseVec.x, baseVec.y);

  while (accumulated < CORRIDOR_LOOKAHEAD_M) {
    const nextCursor = cursor + step;
    if (nextCursor < 0 || nextCursor >= points.length) break;
    const stepVec = step === -1
      ? localOffset(points[nextCursor]!, points[cursor]!)
      : localOffset(points[cursor]!, points[nextCursor]!);
    const stepUnit = unitVector(stepVec);
    if (!stepUnit) {
      cursor = nextCursor;
      continue;
    }
    if (baseUnit) {
      const bend = angleBetweenDegrees(baseUnit, stepUnit);
      if (bend != null && bend > CORRIDOR_STEP_BEND_MAX_DEG) break;
    } else {
      baseUnit = stepUnit;
    }
    bestVec = step === -1 ? localOffset(points[nextCursor]!, anchor) : localOffset(anchor, points[nextCursor]!);
    accumulated += Math.hypot(stepVec.x, stepVec.y);
    cursor = nextCursor;
  }

  return unitVector(bestVec);
}

function isSmoothArc(points: readonly Coordinates[], startIndex: number, endIndex: number): boolean {
  let sign = 0;
  let gentleTurns = 0;
  for (let index = startIndex + 1; index < endIndex; index += 1) {
    const incoming = localOffset(points[index - 1]!, points[index]!);
    const outgoing = localOffset(points[index]!, points[index + 1]!);
    const angle = angleBetweenDegrees(incoming, outgoing);
    if (angle == null || angle < 8) continue;
    const cross = incoming.x * outgoing.y - incoming.y * outgoing.x;
    const currentSign = cross > 0 ? 1 : cross < 0 ? -1 : 0;
    if (currentSign === 0) return false;
    if (sign !== 0 && currentSign !== sign) return false;
    sign = currentSign;
    if (angle < 48) gentleTurns += 1;
  }
  return gentleTurns >= 3;
}

function removeStraightRoadNotches(points: readonly Coordinates[]): readonly Coordinates[] {
  if (points.length < 5) return points;
  const out: Coordinates[] = [points[0]!];
  let index = 1;
  let removedAny = false;

  while (index < points.length - 1) {
    const b = index;
    let matchedEnd = -1;

    if (b <= points.length - 4) {
      const prevStep = localOffset(points[b - 1]!, points[b]!);
      const nextStep = localOffset(points[b]!, points[b + 1]!);
      const prevLen = Math.hypot(prevStep.x, prevStep.y);
      const nextLen = Math.hypot(nextStep.x, nextStep.y);
      const straightThrough = prevLen >= SAME_POINT_M * 0.5
        && nextLen >= SAME_POINT_M * 0.5
        && (prevStep.x * nextStep.x + prevStep.y * nextStep.y) / (prevLen * nextLen) > NOTCH_ENTRY_PREFILTER_COS;

      if (!straightThrough) {
        const uIn = corridorUnitDirection(points, b, -1);
        const maxEnd = Math.min(points.length - 2, b + MAX_NOTCH_VERTICES);
        let entryVec: Vec2 | null = null;
        for (let m = b + 1; m <= maxEnd; m += 1) {
          const step = localOffset(points[b]!, points[m]!);
          if (Math.hypot(step.x, step.y) >= SAME_POINT_M * 0.5) {
            entryVec = step;
            break;
          }
        }
        const entryTurnFromCorridor = uIn && entryVec ? angleBetweenDegrees(uIn, entryVec) : null;
        if (uIn && entryVec && entryTurnFromCorridor != null && entryTurnFromCorridor >= NOTCH_MIN_TURN_FROM_CORRIDOR_DEG) {
          for (let e = maxEnd; e >= b + 2; e -= 1) {
            const chordVec = localOffset(points[b]!, points[e]!);
            const span = Math.hypot(chordVec.x, chordVec.y);
            if (span < MIN_NOTCH_SPAN_M || span > MAX_NOTCH_SPAN_M) continue;
            const uChord = unitVector(chordVec);
            const uOut = corridorUnitDirection(points, e, 1);
            if (!uChord || !uOut) continue;

            const corridorAngle = angleBetweenDegrees(uIn, uOut);
            const inChordAngle = angleBetweenDegrees(uIn, uChord);
            const chordOutAngle = angleBetweenDegrees(uChord, uOut);
            if (
              corridorAngle == null || corridorAngle > NOTCH_CORRIDOR_MAX_DEG
              || inChordAngle == null || inChordAngle > NOTCH_CORRIDOR_MAX_DEG
              || chordOutAngle == null || chordOutAngle > NOTCH_CORRIDOR_MAX_DEG
            ) {
              continue;
            }
            const lateralShift = Math.abs(uIn.x * chordVec.y - uIn.y * chordVec.x);
            if (lateralShift > NOTCH_MAX_LATERAL_SHIFT_M) continue;

            let detourLen = 0;
            let maxPerp = 0;
            let outOfBounds = false;
            for (let m = b + 1; m <= e; m += 1) {
              const step = localOffset(points[m - 1]!, points[m]!);
              detourLen += Math.hypot(step.x, step.y);
              if (m < e) {
                const rel = localOffset(points[b]!, points[m]!);
                const along = rel.x * uChord.x + rel.y * uChord.y;
                const perp = Math.abs(rel.x * uChord.y - rel.y * uChord.x);
                if (along < -NOTCH_ALONG_SLACK_M || along > span + NOTCH_ALONG_SLACK_M) {
                  outOfBounds = true;
                  break;
                }
                if (perp > maxPerp) maxPerp = perp;
              }
            }
            if (outOfBounds) continue;
            if (detourLen > MAX_NOTCH_ARC_M || detourLen < span * MIN_NOTCH_DETOUR_RATIO) continue;
            if (maxPerp < MIN_NOTCH_DEPTH_M || maxPerp > MAX_NOTCH_DEPTH_M) continue;

            let exitVec: Vec2 | null = null;
            for (let m = e - 1; m >= b; m -= 1) {
              const step = localOffset(points[m]!, points[e]!);
              if (Math.hypot(step.x, step.y) >= SAME_POINT_M * 0.5) {
                exitVec = step;
                break;
              }
            }
            const entryAngle = angleBetweenDegrees(uChord, entryVec);
            const exitAngle = exitVec ? angleBetweenDegrees(exitVec, uChord) : null;
            if (
              entryAngle == null || entryAngle < NOTCH_MIN_DEPARTURE_DEG
              || exitAngle == null || exitAngle < NOTCH_MIN_DEPARTURE_DEG
            ) {
              continue;
            }
            if (e - b >= 4 && isSmoothArc(points, b, e)) continue;

            matchedEnd = e;
            break;
          }
        }
      }
    }

    out.push(points[b]!);
    if (matchedEnd > 0) {
      removedAny = true;
      index = matchedEnd;
    } else {
      index += 1;
    }
  }

  if (!removedAny) return points;
  out.push(points[points.length - 1]!);
  return out;
}

export function cleanRoutePolyline(points: readonly Coordinates[]): readonly Coordinates[] {
  if (points.length < 3) return points;
  return removeStraightRoadNotches(stripStartHook(points));
}
