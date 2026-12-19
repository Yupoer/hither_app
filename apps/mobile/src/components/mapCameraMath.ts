import type { Coordinates } from '../types';

/** Default region span used by centerOn / recenter. */
export const DEFAULT_LATITUDE_DELTA = 0.01;

/** Safe first camera while a newly-created group has no locations yet. */
export const DEFAULT_MAP_CENTER: Coordinates = {
  latitude: 25.0478,
  longitude: 121.517,
};

export interface MapRegion {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

/** Always return a native-map-safe region, including an empty new group. */
export function initialRegionFor(
  center?: Coordinates,
  latOffset = 0,
): MapRegion {
  const target = center ?? DEFAULT_MAP_CENTER;
  return {
    latitude: target.latitude - latOffset,
    longitude: target.longitude,
    latitudeDelta: DEFAULT_LATITUDE_DELTA,
    longitudeDelta: DEFAULT_LATITUDE_DELTA,
  };
}

export function cameraCenterForTarget(cameraCenter: Coordinates, target: Coordinates, projectedPoint: Coordinates): Coordinates {
  return {
    latitude: cameraCenter.latitude + target.latitude - projectedPoint.latitude,
    longitude: cameraCenter.longitude + target.longitude - projectedPoint.longitude,
  };
}

/** Locate-me camera — neighborhood scale (not street-close). */
export const LOCATE_ZOOM = 15;
export const LOCATE_ALTITUDE = 1600;

/** Framing when jumping to a searched / newly added place — wider still. */
export const PLACE_ZOOM = 13;
export const PLACE_ALTITUDE = 4000;

/**
 * Latitude shift so a target pin lands at the vertical midpoint of the
 * unobstructed band between topPad (carousel) and bottomPad (sheet).
 * Positive → pin appears above geometric screen center.
 */
export function latOffsetForVisibleBand(
  latitudeDelta: number,
  topPad: number,
  bottomPad: number,
  windowHeight: number,
): number {
  if (windowHeight <= 0) return 0;
  return (latitudeDelta * (bottomPad - topPad)) / (2 * windowHeight);
}

/** Screen rows (points from the window top) that no sheet or search bar covers. */
export type VisibleBand = { top: number; bottom: number };

export function visibleBandCenterY(band: VisibleBand): number {
  return (band.top + band.bottom) / 2;
}

export type CameraScale = { altitude?: number; zoom?: number };

/**
 * How many times more ground one screen point spans after moving from `current` to `next`.
 * Apple Maps scales with altitude; Google zoom halves the span per level and shrinks it toward the poles.
 */
export function cameraScaleRatio(
  current: CameraScale,
  next: Required<CameraScale>,
  latitudes: { current: number; next: number },
  unit: 'altitude' | 'zoom',
): number {
  if (unit === 'altitude') return current.altitude && current.altitude > 0 ? next.altitude / current.altitude : 1;
  if (current.zoom == null) return 1;
  const toRadians = Math.PI / 180;
  return 2 ** (current.zoom - next.zoom) * Math.cos(latitudes.next * toRadians) / Math.cos(latitudes.current * toRadians);
}

/**
 * Camera center that shows `target` `offsetDown` points below the screen position of the camera center.
 * `latitudePerPointDown` is the signed latitude change per point moved down the screen, negative north-up.
 */
export function cameraCenterForScreenOffset(target: Coordinates, offsetDown: number, latitudePerPointDown: number): Coordinates {
  return { latitude: target.latitude - offsetDown * latitudePerPointDown, longitude: target.longitude };
}
