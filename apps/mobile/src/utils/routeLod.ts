import type { Coordinates } from '../types';
import { getAdvancedRouteTailInfo } from './advanceRouteToCoordinate';

/** Camera state used only by the settled display projection. */
export interface RouteViewport {
  latitude: number;
  longitudeDelta: number;
  widthPx: number;
}

/** Maximum display error measured in pixels at the settled viewport. */
// A slightly wider display error keeps far-zoom routes visually smooth while
// still converging continuously to provider geometry as the map is enlarged.
export const DEFAULT_ROUTE_TARGET_PIXEL_ERROR = 2.5;

const METERS_PER_DEGREE_LATITUDE = 110_540;
const METERS_PER_DEGREE_LONGITUDE = 111_320;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const HIGH_CURVATURE_TURN_DEGREES = 40;
const U_TURN_MIN_TURN_DEGREES = 135;
const ROUNDABOUT_MIN_TURN_DEGREES = 8;
const ROUNDABOUT_MIN_TURNS = 3;
const ROUNDABOUT_MIN_TOTAL_TURN_DEGREES = 90;

/**
 * Estimate screen density without asking MapKit for compositor internals.
 * The result is a display-only hint; route distance and ETA never use it.
 */
export function routeMetersPerPixel(viewport: RouteViewport): number {
  const widthPx = Math.max(1, viewport.widthPx);
  const latitudeScale = Math.max(
    0.15,
    Math.cos((Math.max(-85, Math.min(85, viewport.latitude)) * Math.PI) / 180),
  );
  const longitudeDelta = Number.isFinite(viewport.longitudeDelta)
    ? Math.max(0, viewport.longitudeDelta)
    : 1;
  return (
    METERS_PER_DEGREE_LONGITUDE * latitudeScale * longitudeDelta
  ) / widthPx;
}

/** Normalize a settled region before it becomes the display projection key. */
export function routeViewportFromRegion(viewport: RouteViewport): RouteViewport {
  return {
    latitude: Number.isFinite(viewport.latitude) ? viewport.latitude : 0,
    longitudeDelta: Number.isFinite(viewport.longitudeDelta)
      ? Math.max(0, viewport.longitudeDelta)
      : 1,
    widthPx: Math.max(1, Number.isFinite(viewport.widthPx) ? viewport.widthPx : 1),
  };
}

/**
 * Derive tolerance directly from the settled viewport. There are no zoom
 * bands or threshold jumps: zooming out increases tolerance continuously and
 * zooming in converges continuously to the complete provider geometry.
 */
export function routeToleranceMeters(
  viewport: RouteViewport,
  targetPixelError = DEFAULT_ROUTE_TARGET_PIXEL_ERROR,
): number {
  const safeTarget = Number.isFinite(targetPixelError)
    ? Math.max(0, targetPixelError)
    : DEFAULT_ROUTE_TARGET_PIXEL_ERROR;
  return routeMetersPerPixel(routeViewportFromRegion(viewport)) * safeTarget;
}

function pointToSegmentDistSq(
  point: Coordinates,
  start: Coordinates,
  end: Coordinates,
): number {
  const cosLat = Math.cos(((start.latitude + end.latitude) * 0.5) * DEG_TO_RAD);
  const xScale = METERS_PER_DEGREE_LONGITUDE * (cosLat > 0.15 ? cosLat : 0.15);
  const endX = (end.longitude - start.longitude) * xScale;
  const endY = (end.latitude - start.latitude) * METERS_PER_DEGREE_LATITUDE;
  const pointX = (point.longitude - start.longitude) * xScale;
  const pointY = (point.latitude - start.latitude) * METERS_PER_DEGREE_LATITUDE;
  const lengthSquared = endX * endX + endY * endY;
  if (lengthSquared === 0) return pointX * pointX + pointY * pointY;
  let ratio = (pointX * endX + pointY * endY) / lengthSquared;
  if (ratio < 0) ratio = 0;
  else if (ratio > 1) ratio = 1;
  const dx = pointX - ratio * endX;
  const dy = pointY - ratio * endY;
  return dx * dx + dy * dy;
}

function pointToSegmentMeters(
  point: Coordinates,
  start: Coordinates,
  end: Coordinates,
): number {
  return Math.sqrt(pointToSegmentDistSq(point, start, end));
}

function computeAnchorMask(
  points: readonly Coordinates[],
  safeMinimumVisibleDeviation: number,
): Uint8Array {
  const count = points.length;
  const mask = new Uint8Array(count);
  mask[0] = 1;
  mask[count - 1] = 1;
  const minDevSq = safeMinimumVisibleDeviation * safeMinimumVisibleDeviation;

  let runStart = -1;
  let runEnd = -1;
  let runDirection: -1 | 0 | 1 = 0;
  let runTurns = 0;
  let runTotalTurn = 0;

  const flushRun = () => {
    if (
      runTurns >= ROUNDABOUT_MIN_TURNS
      && runTotalTurn >= ROUNDABOUT_MIN_TOTAL_TURN_DEGREES
    ) {
      // Keep the whole same-direction turn run. This protects the visible
      // entry, arc and exit of a roundabout from a single chord.
      const from = runStart - 1 > 1 ? runStart - 1 : 1;
      const to = runEnd + 1 < count - 2 ? runEnd + 1 : count - 2;
      for (let i = from; i <= to; i += 1) mask[i] = 1;
    }
    runStart = -1;
    runEnd = -1;
    runDirection = 0;
    runTurns = 0;
    runTotalTurn = 0;
  };

  for (let index = 1; index < count - 1; index += 1) {
    const prev = points[index - 1]!;
    const curr = points[index]!;
    const next = points[index + 1]!;

    const inCos = Math.cos(((prev.latitude + curr.latitude) * 0.5) * DEG_TO_RAD);
    const inX = (curr.longitude - prev.longitude) * METERS_PER_DEGREE_LONGITUDE * (inCos > 0.15 ? inCos : 0.15);
    const inY = (curr.latitude - prev.latitude) * METERS_PER_DEGREE_LATITUDE;
    const inLen = Math.sqrt(inX * inX + inY * inY);

    const outCos = Math.cos(((curr.latitude + next.latitude) * 0.5) * DEG_TO_RAD);
    const outX = (next.longitude - curr.longitude) * METERS_PER_DEGREE_LONGITUDE * (outCos > 0.15 ? outCos : 0.15);
    const outY = (next.latitude - curr.latitude) * METERS_PER_DEGREE_LATITUDE;
    const outLen = Math.sqrt(outX * outX + outY * outY);

    if (inLen === 0 || outLen === 0) {
      flushRun();
      continue;
    }

    let cosine = (inX * outX + inY * outY) / (inLen * outLen);
    if (cosine < -1) cosine = -1;
    else if (cosine > 1) cosine = 1;
    const angleDegrees = Math.acos(cosine) * RAD_TO_DEG;
    const cross = inX * outY - inY * outX;
    const direction: -1 | 0 | 1 = cross === 0 ? 0 : cross > 0 ? 1 : -1;

    if (angleDegrees >= U_TURN_MIN_TURN_DEGREES) {
      mask[index] = 1;
    } else if (
      angleDegrees >= HIGH_CURVATURE_TURN_DEGREES
      && pointToSegmentDistSq(curr, prev, next) > minDevSq
    ) {
      mask[index] = 1;
    }

    if (direction === 0 || angleDegrees < ROUNDABOUT_MIN_TURN_DEGREES) {
      flushRun();
      continue;
    }
    if (runDirection !== 0 && direction !== runDirection) flushRun();
    if (runDirection === 0) {
      runStart = index;
      runDirection = direction;
    }
    runEnd = index;
    runTurns += 1;
    runTotalTurn += angleDegrees;
  }
  flushRun();
  return mask;
}

/** Indices retained as display-only maneuver anchors before simplification. */
export function routeManeuverAnchorIndices(
  points: readonly Coordinates[],
  minimumVisibleDeviationMeters = 0,
): number[] {
  if (points.length <= 2) return points.map((_, index) => index);

  const safeMinimumVisibleDeviation = Number.isFinite(minimumVisibleDeviationMeters)
    ? Math.max(0, minimumVisibleDeviationMeters)
    : 0;
  const mask = computeAnchorMask(points, safeMinimumVisibleDeviation);
  const anchors: number[] = [];
  for (let index = 0; index < mask.length; index += 1) {
    if (mask[index]) anchors.push(index);
  }
  return anchors;
}

function markDouglasPeuckerRange(
  points: readonly Coordinates[],
  initialStart: number,
  initialEnd: number,
  toleranceSq: number,
  keepMask: Uint8Array,
  stack: number[],
): void {
  if (initialEnd - initialStart <= 1) return;
  let sp = 0;
  stack[sp++] = initialStart;
  stack[sp++] = initialEnd;

  while (sp > 0) {
    const endIdx = stack[--sp]!;
    const startIdx = stack[--sp]!;
    if (endIdx - startIdx <= 1) continue;

    const start = points[startIdx]!;
    const end = points[endIdx]!;
    const sLat = start.latitude;
    const sLng = start.longitude;
    const cosLat = Math.cos(((sLat + end.latitude) * 0.5) * DEG_TO_RAD);
    const xScale = METERS_PER_DEGREE_LONGITUDE * (cosLat > 0.15 ? cosLat : 0.15);
    const endX = (end.longitude - sLng) * xScale;
    const endY = (end.latitude - sLat) * METERS_PER_DEGREE_LATITUDE;
    const lengthSquared = endX * endX + endY * endY;

    let furthestIndex = -1;
    let furthestDistSq = toleranceSq;

    if (lengthSquared === 0) {
      for (let index = startIdx + 1; index < endIdx; index += 1) {
        const pt = points[index]!;
        const px = (pt.longitude - sLng) * xScale;
        const py = (pt.latitude - sLat) * METERS_PER_DEGREE_LATITUDE;
        const distSq = px * px + py * py;
        if (distSq > furthestDistSq) {
          furthestDistSq = distSq;
          furthestIndex = index;
        }
      }
    } else {
      const invLenSq = 1 / lengthSquared;
      for (let index = startIdx + 1; index < endIdx; index += 1) {
        const pt = points[index]!;
        const px = (pt.longitude - sLng) * xScale;
        const py = (pt.latitude - sLat) * METERS_PER_DEGREE_LATITUDE;
        let ratio = (px * endX + py * endY) * invLenSq;
        if (ratio < 0) ratio = 0;
        else if (ratio > 1) ratio = 1;
        const dx = px - ratio * endX;
        const dy = py - ratio * endY;
        const distSq = dx * dx + dy * dy;
        if (distSq > furthestDistSq) {
          furthestDistSq = distSq;
          furthestIndex = index;
        }
      }
    }

    if (furthestIndex >= 0) {
      keepMask[furthestIndex] = 1;
      if (endIdx - furthestIndex > 1) {
        stack[sp++] = furthestIndex;
        stack[sp++] = endIdx;
      }
      if (furthestIndex - startIdx > 1) {
        stack[sp++] = startIdx;
        stack[sp++] = furthestIndex;
      }
    }
  }
}

interface StaticRouteLodCache {
  tolerance: number;
  keptIndices: Int32Array;
}

const staticRouteLodCache = new WeakMap<readonly Coordinates[], StaticRouteLodCache>();

function computeStaticRouteLod(
  points: readonly Coordinates[],
  safeTolerance: number,
): StaticRouteLodCache {
  const cached = staticRouteLodCache.get(points);
  if (cached && cached.tolerance === safeTolerance) return cached;

  const keepMask = computeAnchorMask(points, safeTolerance);
  const toleranceSq = safeTolerance * safeTolerance;
  const stack: number[] = [];

  let prevAnchor = 0;
  for (let index = 1; index < points.length; index += 1) {
    if (keepMask[index]) {
      if (index - prevAnchor > 1) {
        markDouglasPeuckerRange(points, prevAnchor, index, toleranceSq, keepMask, stack);
      }
      prevAnchor = index;
    }
  }

  let keptCount = 0;
  for (let index = 0; index < points.length; index += 1) {
    if (keepMask[index]) keptCount += 1;
  }

  const keptIndices = new Int32Array(keptCount);
  let k = 0;
  for (let index = 0; index < points.length; index += 1) {
    if (keepMask[index]) keptIndices[k++] = index;
  }

  const entry: StaticRouteLodCache = { tolerance: safeTolerance, keptIndices };
  staticRouteLodCache.set(points, entry);
  return entry;
}

function lowerBound(arr: Int32Array, target: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (arr[mid]! < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Display-only Douglas-Peucker projection with maneuver anchor protection. */
export function simplifyRoutePointsForDisplay(
  points: readonly Coordinates[],
  toleranceMeters: number,
): Coordinates[] {
  const safeTolerance = Number.isFinite(toleranceMeters)
    ? Math.max(0, toleranceMeters)
    : 0;
  if (points.length <= 2 || safeTolerance <= 0) return [...points];

  const tailInfo = getAdvancedRouteTailInfo(points);
  if (tailInfo) {
    const { sourcePoints, tailStartIndex, headCount } = tailInfo;
    const cached = computeStaticRouteLod(sourcePoints, safeTolerance);
    // Join at the first cached kept vertex safely past the spliced head;
    // every downstream segment already satisfies <= safeTolerance and keeps all anchors.
    const cutPos = lowerBound(cached.keptIndices, tailStartIndex + 2);
    if (cutPos < cached.keptIndices.length) {
      const cutIndex = cached.keptIndices[cutPos]!;
      const prefixEnd = headCount + (cutIndex - tailStartIndex) + 1;
      if (prefixEnd < points.length - 16) {
        const prefix = points.slice(0, prefixEnd);
        const displayed = simplifyRoutePointsDirect(prefix, safeTolerance);
        for (let i = cutPos + 1; i < cached.keptIndices.length; i += 1) {
          displayed.push(sourcePoints[cached.keptIndices[i]!]!);
        }
        return displayed;
      }
    }
  }

  return simplifyRoutePointsDirect(points, safeTolerance);
}

function simplifyRoutePointsDirect(
  points: readonly Coordinates[],
  safeTolerance: number,
): Coordinates[] {
  const keepMask = computeAnchorMask(points, safeTolerance);
  const toleranceSq = safeTolerance * safeTolerance;
  const stack: number[] = [];

  let prevAnchor = 0;
  for (let index = 1; index < points.length; index += 1) {
    if (keepMask[index]) {
      if (index - prevAnchor > 1) {
        markDouglasPeuckerRange(points, prevAnchor, index, toleranceSq, keepMask, stack);
      }
      prevAnchor = index;
    }
  }

  const displayed: Coordinates[] = [];
  for (let index = 0; index < points.length; index += 1) {
    if (keepMask[index]) displayed.push(points[index]!);
  }
  return displayed;
}

/**
 * Project provider geometry for a settled viewport. Near zoom deliberately
 * returns every provider point so roundabouts, U-turns, bends and road
 * recesses are not lost. Distance/ETA callers must continue using the raw
 * DirectionsResult, not this function.
 */
export function displayRoutePoints(
  points: readonly Coordinates[],
  viewport: RouteViewport,
): Coordinates[] {
  return simplifyRoutePointsForDisplay(points, routeToleranceMeters(viewport));
}

/** Maximum provider-geometry deviation from the display projection in metres. */
export function maxScreenSpaceErrorMeters(
  source: readonly Coordinates[],
  displayed: readonly Coordinates[],
): number {
  if (source.length === 0) return 0;
  if (displayed.length === 0) return Number.POSITIVE_INFINITY;
  if (displayed.length === 1) {
    return Math.max(...source.map((point) => pointToSegmentMeters(point, displayed[0]!, displayed[0]!)));
  }
  return Math.max(...source.map((point) => {
    let closest = Number.POSITIVE_INFINITY;
    for (let index = 1; index < displayed.length; index += 1) {
      closest = Math.min(
        closest,
        pointToSegmentMeters(point, displayed[index - 1]!, displayed[index]!),
      );
    }
    return closest;
  }));
}
