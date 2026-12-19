/**
 * Pure camera orchestration helpers for long-press / place-add flows.
 * Call sites pass imperative map adapters; tests assert call counts/args.
 */

import type { Coordinates } from '../types';
import { PLACE_ALTITUDE, PLACE_ZOOM, type VisibleBand } from '../components/mapCameraMath';

type PlaceCameraOptions = { zoom?: number; altitude?: number; visibleBand?: VisibleBand };

export interface MapCameraAdapter {
  centerOn: (coordinates: Coordinates, options?: PlaceCameraOptions) => void;
  fitRoute: (coordinates: Coordinates[]) => void;
  focusOblique?: (coordinates: Coordinates, options?: PlaceCameraOptions) => void;
}

export function isValidMapCoordinate(c: Coordinates | null | undefined): c is Coordinates {
  return (
    c != null &&
    Number.isFinite(c.latitude) &&
    Number.isFinite(c.longitude) &&
    c.latitude >= -90 &&
    c.latitude <= 90 &&
    c.longitude >= -180 &&
    c.longitude <= 180
  );
}

/** Neighborhood zoom used by search pick and long-press pin confirm. */
export function neighborhoodCameraOptions(): { zoom: number; altitude: number } {
  return { zoom: PLACE_ZOOM, altitude: PLACE_ALTITUDE };
}

/**
 * On valid long-press: exactly one neighborhood zoom (same scale as search pick).
 * A `visibleBand` puts the place at the middle of the map rows the add sheet and search bar leave free.
 * Invalid coords → no camera call.
 */
export function cameraOnLongPress(
  map: MapCameraAdapter | null | undefined,
  coordinates: Coordinates,
  oblique = false,
  visibleBand?: VisibleBand | null,
): boolean {
  if (!map || !isValidMapCoordinate(coordinates)) return false;
  const options = visibleBand ? { ...neighborhoodCameraOptions(), visibleBand } : neighborhoodCameraOptions();
  if (oblique && map.focusOblique) map.focusOblique(coordinates, options);
  else map.centerOn(coordinates, options);
  return true;
}

/**
 * After successful add: fit self + destination when self is valid; else single-point.
 * Returns which strategy ran (for tests).
 */
export function cameraAfterSuccessfulAdd(
  map: MapCameraAdapter | null | undefined,
  destination: Coordinates,
  self: Coordinates | null | undefined,
  oblique = false,
): 'fit_self_and_dest' | 'center_dest' | 'none' {
  if (!map || !isValidMapCoordinate(destination)) return 'none';
  if (isValidMapCoordinate(self)) {
    map.fitRoute([self, destination]);
    return 'fit_self_and_dest';
  }
  if (oblique && map.focusOblique) map.focusOblique(destination, neighborhoodCameraOptions());
  else map.centerOn(destination, neighborhoodCameraOptions());
  return 'center_dest';
}

/** Search-pick path keeps single neighborhood center (no regression). */
export function cameraOnSearchPick(
  map: MapCameraAdapter | null | undefined,
  coordinates: Coordinates,
  oblique = false,
  visibleBand?: VisibleBand | null,
): boolean {
  return cameraOnLongPress(map, coordinates, oblique, visibleBand);
}
