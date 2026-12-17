import type { Coordinates } from '../types';
import { distanceMeters } from './geo';

const METERS_PER_DEGREE_LATITUDE = 110_540;
const METERS_PER_DEGREE_LONGITUDE = 111_320;
const DEG_TO_RAD = Math.PI / 180;
const PASSED_END_M = 8;
const SAME_POINT_M = 0.75;
// Bounding-box shortcut strictly wider than SAME_POINT_M (~0.000007 deg lat).
const SAME_POINT_LAT_DEG = 1e-5;
const SAME_POINT_LNG_DEG = 1.5e-5;
const CHUNK_SHIFT = 6;
const CHUNK_SIZE = 1 << CHUNK_SHIFT;

interface RouteSegmentProjection {
  index: number;
  t: number;
  unclampedT: number;
  distanceM: number;
  point: Coordinates;
}

interface RouteSegmentTable {
  segmentCount: number;
  sLat: Float64Array;
  sLng: Float64Array;
  xScale: Float64Array;
  endX: Float64Array;
  endY: Float64Array;
  invLenSq: Float64Array;
  chunkCount: number;
  chunkMinLat: Float64Array;
  chunkMaxLat: Float64Array;
  chunkMinLng: Float64Array;
  chunkMaxLng: Float64Array;
  chunkMinXScale: Float64Array;
  hintChunk: number;
}

export interface AdvancedRouteTailInfo {
  sourcePoints: readonly Coordinates[];
  tailStartIndex: number;
  headCount: number;
}

const segmentTableCache = new WeakMap<readonly Coordinates[], RouteSegmentTable>();
const advancedRouteTailCache = new WeakMap<readonly Coordinates[], AdvancedRouteTailInfo>();

let lastProjPoints: readonly Coordinates[] | null = null;
let lastProjLat = Number.NaN;
let lastProjLng = Number.NaN;
let lastProjResult: RouteSegmentProjection | null = null;

export function getAdvancedRouteTailInfo(points: readonly Coordinates[]): AdvancedRouteTailInfo | undefined {
  return advancedRouteTailCache.get(points);
}

function getSegmentTable(points: readonly Coordinates[]): RouteSegmentTable {
  const cached = segmentTableCache.get(points);
  if (cached && cached.segmentCount === points.length - 1) return cached;

  const segmentCount = points.length - 1;
  const sLat = new Float64Array(segmentCount);
  const sLng = new Float64Array(segmentCount);
  const xScale = new Float64Array(segmentCount);
  const endX = new Float64Array(segmentCount);
  const endY = new Float64Array(segmentCount);
  const invLenSq = new Float64Array(segmentCount);
  const chunkCount = (segmentCount + CHUNK_SIZE - 1) >> CHUNK_SHIFT;
  const chunkMinLat = new Float64Array(chunkCount);
  const chunkMaxLat = new Float64Array(chunkCount);
  const chunkMinLng = new Float64Array(chunkCount);
  const chunkMaxLng = new Float64Array(chunkCount);
  const chunkMinXScale = new Float64Array(chunkCount);

  for (let c = 0; c < chunkCount; c += 1) {
    const startIdx = c << CHUNK_SHIFT;
    const endIdx = Math.min(segmentCount, startIdx + CHUNK_SIZE);
    let minLat = Number.POSITIVE_INFINITY;
    let maxLat = Number.NEGATIVE_INFINITY;
    let minLng = Number.POSITIVE_INFINITY;
    let maxLng = Number.NEGATIVE_INFINITY;
    let minXScale = Number.POSITIVE_INFINITY;

    for (let index = startIdx; index < endIdx; index += 1) {
      const start = points[index]!;
      const end = points[index + 1]!;
      const aLat = start.latitude;
      const aLng = start.longitude;
      const bLat = end.latitude;
      const bLng = end.longitude;
      const cosLat = Math.cos(((aLat + bLat) * 0.5) * DEG_TO_RAD);
      const scale = METERS_PER_DEGREE_LONGITUDE * (cosLat > 0.15 ? cosLat : 0.15);
      const ex = (bLng - aLng) * scale;
      const ey = (bLat - aLat) * METERS_PER_DEGREE_LATITUDE;
      const lenSq = ex * ex + ey * ey;

      sLat[index] = aLat;
      sLng[index] = aLng;
      xScale[index] = scale;
      endX[index] = ex;
      endY[index] = ey;
      invLenSq[index] = lenSq !== 0 ? 1 / lenSq : 0;

      if (aLat < minLat) minLat = aLat;
      if (bLat < minLat) minLat = bLat;
      if (aLat > maxLat) maxLat = aLat;
      if (bLat > maxLat) maxLat = bLat;
      if (aLng < minLng) minLng = aLng;
      if (bLng < minLng) minLng = bLng;
      if (aLng > maxLng) maxLng = aLng;
      if (bLng > maxLng) maxLng = bLng;
      if (scale < minXScale) minXScale = scale;
    }

    chunkMinLat[c] = minLat;
    chunkMaxLat[c] = maxLat;
    chunkMinLng[c] = minLng;
    chunkMaxLng[c] = maxLng;
    chunkMinXScale[c] = minXScale;
  }

  const table: RouteSegmentTable = {
    segmentCount,
    sLat,
    sLng,
    xScale,
    endX,
    endY,
    invLenSq,
    chunkCount,
    chunkMinLat,
    chunkMaxLat,
    chunkMinLng,
    chunkMaxLng,
    chunkMinXScale,
    hintChunk: 0,
  };
  segmentTableCache.set(points, table);
  return table;
}

/**
 * Find the nearest segment on `points` using precomputed segment geometry and
 * exact per-chunk AABB lower-bound pruning. Identical result to a full scan.
 */
function projectRouteToCoordinate(
  points: readonly Coordinates[],
  coord: Coordinates,
): RouteSegmentProjection | null {
  const segmentCount = points.length - 1;
  if (segmentCount <= 0) return null;

  const pLat = coord.latitude;
  const pLng = coord.longitude;
  if (points === lastProjPoints && pLat === lastProjLat && pLng === lastProjLng) {
    return lastProjResult;
  }

  let bestIndex = -1;
  let bestDistSq = Number.POSITIVE_INFINITY;
  let bestT = 0;
  let bestUnclampedT = 0;

  if (segmentCount < CHUNK_SIZE) {
    for (let index = 0; index < segmentCount; index += 1) {
      const start = points[index]!;
      const end = points[index + 1]!;
      const sLat = start.latitude;
      const sLng = start.longitude;
      const eLat = end.latitude;
      const eLng = end.longitude;
      const cosLat = Math.cos(((sLat + eLat) * 0.5) * DEG_TO_RAD);
      const xScale = METERS_PER_DEGREE_LONGITUDE * (cosLat > 0.15 ? cosLat : 0.15);
      const endX = (eLng - sLng) * xScale;
      const endY = (eLat - sLat) * METERS_PER_DEGREE_LATITUDE;
      const pointX = (pLng - sLng) * xScale;
      const pointY = (pLat - sLat) * METERS_PER_DEGREE_LATITUDE;
      const lengthSquared = endX * endX + endY * endY;

      let unclampedT = 0;
      let t = 0;
      let dx = pointX;
      let dy = pointY;
      if (lengthSquared !== 0) {
        unclampedT = (pointX * endX + pointY * endY) / lengthSquared;
        t = unclampedT <= 0 ? 0 : unclampedT >= 1 ? 1 : unclampedT;
        dx = pointX - t * endX;
        dy = pointY - t * endY;
      }
      const distSq = dx * dx + dy * dy;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestIndex = index;
        bestT = t;
        bestUnclampedT = unclampedT;
      }
    }
  } else {
    const table = getSegmentTable(points);
    const {
      sLat, sLng, xScale, endX, endY, invLenSq,
      chunkCount, chunkMinLat, chunkMaxLat, chunkMinLng, chunkMaxLng, chunkMinXScale,
    } = table;

    const scanChunk = (chunk: number) => {
      const from = chunk << CHUNK_SHIFT;
      const to = Math.min(segmentCount, from + CHUNK_SIZE);
      for (let index = from; index < to; index += 1) {
        const pointX = (pLng - sLng[index]!) * xScale[index]!;
        const pointY = (pLat - sLat[index]!) * METERS_PER_DEGREE_LATITUDE;
        const inv = invLenSq[index]!;
        let unclampedT = 0;
        let t = 0;
        let dx = pointX;
        let dy = pointY;
        if (inv !== 0) {
          const ex = endX[index]!;
          const ey = endY[index]!;
          unclampedT = (pointX * ex + pointY * ey) * inv;
          t = unclampedT <= 0 ? 0 : unclampedT >= 1 ? 1 : unclampedT;
          dx = pointX - t * ex;
          dy = pointY - t * ey;
        }
        const distSq = dx * dx + dy * dy;
        if (distSq < bestDistSq || (distSq === bestDistSq && index < bestIndex)) {
          bestDistSq = distSq;
          bestIndex = index;
          bestT = t;
          bestUnclampedT = unclampedT;
        }
      }
    };

    const hintChunk = table.hintChunk < chunkCount ? table.hintChunk : 0;
    scanChunk(hintChunk);
    if (hintChunk + 1 < chunkCount) scanChunk(hintChunk + 1);

    for (let c = 0; c < chunkCount; c += 1) {
      if (c === hintChunk || c === hintChunk + 1) continue;
      const minLat = chunkMinLat[c]!;
      const maxLat = chunkMaxLat[c]!;
      const dLat = pLat < minLat ? minLat - pLat : pLat > maxLat ? pLat - maxLat : 0;
      const dY = dLat * METERS_PER_DEGREE_LATITUDE;
      if (dY * dY > bestDistSq) continue;

      const minLng = chunkMinLng[c]!;
      const maxLng = chunkMaxLng[c]!;
      const dLng = pLng < minLng ? minLng - pLng : pLng > maxLng ? pLng - maxLng : 0;
      const dX = dLng * chunkMinXScale[c]!;
      if (dX * dX + dY * dY > bestDistSq) continue;

      scanChunk(c);
    }

    if (bestIndex >= 0) table.hintChunk = bestIndex >> CHUNK_SHIFT;
  }

  let result: RouteSegmentProjection | null = null;
  if (bestIndex >= 0) {
    const start = points[bestIndex]!;
    const end = points[bestIndex + 1]!;
    const point: Coordinates = bestT === 0
      ? start
      : {
          latitude: start.latitude + bestT * (end.latitude - start.latitude),
          longitude: start.longitude + bestT * (end.longitude - start.longitude),
        };
    result = {
      index: bestIndex,
      t: bestT,
      unclampedT: bestUnclampedT,
      distanceM: Math.sqrt(bestDistSq),
      point,
    };
  }

  lastProjPoints = points;
  lastProjLat = pLat;
  lastProjLng = pLng;
  lastProjResult = result;
  return result;
}

/** Index of the route segment nearest to `coord`, or -1 when the route has no segment. */
export function nearestRouteSegmentIndex(points: readonly Coordinates[], coord: Coordinates): number {
  const projection = projectRouteToCoordinate(points, coord);
  return projection ? projection.index : -1;
}

function pushUnique(out: Coordinates[], point: Coordinates): boolean {
  const last = out[out.length - 1];
  if (
    last
    && Math.abs(last.latitude - point.latitude) <= SAME_POINT_LAT_DEG
    && Math.abs(last.longitude - point.longitude) <= SAME_POINT_LNG_DEG
    && distanceMeters(last, point) < SAME_POINT_M
  ) {
    return false;
  }
  out.push(point);
  return true;
}

/**
 * Display-only: splice the current GPS sample onto the remaining polyline
 * without waiting for a network directions refresh.
 */
export function advanceRouteToCoordinate(
  points: readonly Coordinates[],
  coord: Coordinates,
): Coordinates[] {
  if (points.length === 0) return [];
  if (!Number.isFinite(coord.latitude) || !Number.isFinite(coord.longitude)) {
    return points.slice();
  }
  if (points.length === 1) {
    if (distanceMeters(coord, points[0]!) < PASSED_END_M) return [];
    return [coord, points[0]!];
  }

  const nearest = projectRouteToCoordinate(points, coord);
  if (!nearest) return points.slice();

  const last = points[points.length - 1]!;
  const onFinalSegment = nearest.index === points.length - 2;
  if (
    onFinalSegment
    && (nearest.unclampedT >= 1 || distanceMeters(coord, last) < PASSED_END_M)
  ) {
    return [];
  }

  const out: Coordinates[] = [];
  pushUnique(out, coord);
  if (nearest.t < 0.99 && distanceMeters(nearest.point, coord) >= SAME_POINT_M) {
    pushUnique(out, nearest.point);
  }
  const headCount = out.length;
  const tailStartIndex = nearest.index + 1;
  let tailContiguous = true;
  for (let index = tailStartIndex; index < points.length; index += 1) {
    if (!pushUnique(out, points[index]!)) tailContiguous = false;
  }
  if (tailContiguous && points.length >= CHUNK_SIZE) {
    advancedRouteTailCache.set(out, { sourcePoints: points, tailStartIndex, headCount });
  }
  return out;
}
