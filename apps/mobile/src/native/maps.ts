/**
 * Maps boundary — place search and directions.
 *
 * This is the ONLY module the JS layer uses for geocoding / place search.
 *
 * Resolution order:
 *  1. Native module non-empty hits (MapKit on iOS Dev Build).
 *  2. Authenticated Google Places/Routes proxy (required on Android production).
 *  3. Photon / Nominatim free geocoders — development / web / iOS Expo Go only;
 *     not used as Android production autocomplete.
 *
 * Empty native results are never treated as a successful terminal search.
 */
import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import type { Coordinates } from '../types';
import { distanceMeters, type TravelMode } from '../utils/geo';
import { normalizePlaceSearchResults } from '../utils/normalizePlaceSearchResults';
import { parseCoordinatePair } from '../utils/coordinateDestination';
import { decodePlusCode, extractPlusCode } from '../utils/plusCode';
import { requestWithDeadline } from '../utils/requestDeadline';
import {
  MapsProxyError,
  isMapsServiceCircuitOpen,
  proxyGetDirections,
  proxySearchPlaces,
} from './googleMapsProxy';
import { energyObservability } from '../state/energyObservability';
import type { MapChromeLayout } from '../utils/mapChromeLayout';

/** Custom native module; `null` in Expo Go / when not built. */
const HitherMaps = requireOptionalNativeModule<{
  searchPlaces(query: string, region?: MapRegion): Promise<PlaceResult[]>;
  getDirections(
    from: Coordinates,
    to: Coordinates,
    travelMode: TravelMode,
  ): Promise<DirectionsResult>;
  getTravelETA?(id: string, from: Coordinates, to: Coordinates, travelMode: TravelMode): Promise<unknown>;
  cancelTravelETA?(id: string): Promise<void>;
}>('HitherMaps');

let travelETASequence = 0;

/** A search hit the "next gathering point" picker can drop on the map. */
export interface PlaceResult {
  id: string;
  /** Provider-owned identity, never synthesized from coordinate proximity. */
  providerPlaceId?: string;
  name: string;
  address?: string;
  coordinates: Coordinates;
}

/** A district-only match must not finish a multi-term business search. */
export function matchesPlaceQuery(place: PlaceResult, query: string): boolean {
  const text = `${place.name} ${place.address ?? ''}`.normalize('NFKC').toLocaleLowerCase();
  return query.normalize('NFKC').toLocaleLowerCase().split(/\s+/).filter(Boolean)
    .every(term => text.includes(term));
}

async function searchWithTimeout<T>(request: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([request, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('search_timeout')), 8_000);
    })]);
  } finally { clearTimeout(timer); }
}

/** Map viewport used to bias search results toward what the user sees. */
export interface MapRegion {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

export type { TravelMode } from '../utils/geo';

/** Where a route geometry / ETA came from — drives UI labels. */
export type RouteSource = 'native' | 'google' | 'estimate';

export interface DirectionsResult {
  distanceMeters: number;
  expectedTravelTimeSeconds: number;
  points: Coordinates[];
  /** Omitted on older callers; UI treats missing as native when points exist. */
  source?: RouteSource;
}

const PHOTON = 'https://photon.komoot.io/api';
const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const USER_AGENT = 'HitheraApp/0.1 (gathering-point search)';

function viewboxParam(region?: MapRegion): string | null {
  if (!region) {
    return null;
  }
  const left = region.longitude - region.longitudeDelta / 2;
  const right = region.longitude + region.longitudeDelta / 2;
  const top = region.latitude + region.latitudeDelta / 2;
  const bottom = region.latitude - region.latitudeDelta / 2;
  // Nominatim viewbox order: left,top,right,bottom
  return `${left},${top},${right},${bottom}`;
}

/** Re-rank by real distance from the viewport centre (closest first). */
function rankByDistance(
  results: PlaceResult[],
  region?: MapRegion,
): PlaceResult[] {
  if (!region) {
    return results;
  }
  const centre: Coordinates = {
    latitude: region.latitude,
    longitude: region.longitude,
  };
  return [...results].sort(
    (a, b) =>
      distanceMeters(a.coordinates, centre) -
      distanceMeters(b.coordinates, centre),
  );
}

interface PhotonFeature {
  properties?: {
    osm_id?: number;
    osm_type?: string;
    name?: string;
    housenumber?: string;
    street?: string;
    city?: string;
    state?: string;
    country?: string;
  };
  geometry?: { coordinates?: [number, number] };
}

function photonAddress(p: NonNullable<PhotonFeature['properties']>): string {
  const line = [p.housenumber, p.street].filter(Boolean).join(' ');
  return [line, p.city, p.state, p.country].filter(Boolean).join(', ');
}

/** Primary free geocoder for dev/web/iOS Expo Go. */
async function searchPhoton(
  query: string,
  region?: MapRegion,
): Promise<PlaceResult[]> {
  const params = new URLSearchParams({ q: query, limit: '10' });
  if (region) {
    params.set('lat', String(region.latitude));
    params.set('lon', String(region.longitude));
  }
  const res = await fetch(`${PHOTON}?${params.toString()}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
  });
  if (!res.ok) {
    return [];
  }
  const body = (await res.json()) as { features?: PhotonFeature[] };
  return (body.features ?? [])
    .map((f, i): PlaceResult | null => {
      const coords = f.geometry?.coordinates;
      const props = f.properties;
      if (!coords || !props) {
        return null;
      }
      const address = photonAddress(props);
      return {
        id: props.osm_id ? `${props.osm_type ?? 'p'}${props.osm_id}` : `ph${i}`,
        name: props.name || address.split(',')[0] || query,
        address: address || undefined,
        coordinates: { latitude: coords[1], longitude: coords[0] },
      };
    })
    .filter((r): r is PlaceResult => r !== null);
}

interface NominatimHit {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
  name?: string;
}

/** Fallback free geocoder. */
async function searchNominatim(
  query: string,
  region?: MapRegion,
): Promise<PlaceResult[]> {
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    addressdetails: '0',
    limit: '10',
    'accept-language': 'zh-TW,zh,en',
  });
  const viewbox = viewboxParam(region);
  if (viewbox) {
    params.set('viewbox', viewbox);
    params.set('bounded', query.length <= 4 ? '1' : '0');
  }

  const res = await fetch(`${NOMINATIM}?${params.toString()}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
  });
  if (!res.ok) {
    return [];
  }
  const hits = (await res.json()) as NominatimHit[];
  return hits.map((h) => ({
    id: String(h.place_id),
    name: h.name || h.display_name.split(',')[0],
    address: h.display_name,
    coordinates: {
      latitude: Number.parseFloat(h.lat),
      longitude: Number.parseFloat(h.lon),
    },
  }));
}

/** Apple Maps frames the camera by altitude; Google Maps by zoom level. */
export const MAP_CAMERA_SCALE_UNIT: 'altitude' | 'zoom' = Platform.OS === 'android' ? 'zoom' : 'altitude';

/** Photon/Nominatim only off Android production. */
function allowPublicGeocoderFallback(): boolean {
  if (Platform.OS !== 'android') return true;
  return typeof __DEV__ !== 'undefined' && __DEV__;
}

/**
 * Provider-specific map defaults for transit orientation.
 *
 * Platform selection lives here (native boundary), not in UI components.
 * - Android Google Maps: `showsTransit` (requires Maps SDK ≥ 20 + patch).
 * - iOS MapKit: no network-layer toggle; keep standard POIs (incl. transit).
 */
export type MapTransitDefaultProps = {
  showsTransit?: boolean;
  showsPointsOfInterests?: boolean;
  showsBuildings?: boolean;
};

export function defaultMapTransitProps(): MapTransitDefaultProps {
  if (Platform.OS === 'android') {
    // Cast surface for patched react-native-maps prop (not in stock types).
    return { showsTransit: true };
  }
  if (Platform.OS === 'ios') return {
    showsPointsOfInterests: true,
    showsBuildings: false,
  };
  return {};
}

export type MapUserLocationChangeEvent = {
  nativeEvent: {
    coordinate?: {
      latitude: number;
      longitude: number;
      accuracy?: number;
      timestamp?: number;
    };
  };
};

export type PlatformizedMapViewProps = MapTransitDefaultProps & {
  /** iOS MapKit owns the compass cone; Android ignores this prop. */
  showsUserHeadingIndicator?: boolean;
  provider?: 'google';
  compassOffset?: MapChromeLayout['compassOffset'];
  appleLogoInsets?: MapChromeLayout['appleLogoInsets'];
  onMapReady?: () => void;
  onMapLoaded?: () => void;
  onUserLocationChange?: (event: MapUserLocationChangeEvent) => void;
};

export type PlatformizedMapViewOptions = {
  /** Enable the native iOS heading indicator only while the map is foregrounded. */
  headingEnabled?: boolean;
  chrome?: MapChromeLayout;
  onMapReady?: () => void;
  /** First frame drawn with loaded map data (iOS didFinishRenderingMap fully rendered, Android onMapLoaded). */
  onMapRendered?: () => void;
  onAndroidMapReady?: () => void;
  onAndroidMapLoaded?: () => void;
  onAndroidMapMount?: () => void;
  onAndroidMapUnmount?: () => void;
  onUserLocationSample?: (sample: {
    coordinates: Coordinates;
    accuracy: number | null;
    timestamp: number;
  }) => void;
};

/**
 * Normalize the iOS location event at the native boundary. The caller may
 * install this as a MapView callback without branching on Platform.OS.
 */
export function handlePlatformizedUserLocationChange(
  event: MapUserLocationChangeEvent,
  onUserLocationSample?: PlatformizedMapViewOptions['onUserLocationSample'],
): void {
  if (Platform.OS !== 'ios' || !onUserLocationSample) return;
  energyObservability.increment('location_callback');
  const coordinate = event.nativeEvent.coordinate;
  if (!coordinate) return;
  const { latitude, longitude, accuracy, timestamp } = coordinate;
  if (timestamp == null || !Number.isFinite(timestamp)) return;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
  onUserLocationSample({
    coordinates: { latitude, longitude },
    accuracy: accuracy != null && Number.isFinite(accuracy) ? accuracy : null,
    timestamp: timestamp!,
  });
}

/**
 * Complete platform seam for the MapView surface. GroupMap owns map intent;
 * this boundary owns provider selection, MapKit chrome, lifecycle scoping and
 * the iOS-only user-location callback. Unsupported runtimes get safe defaults.
 */
export function platformizedMapViewProps(
  options: PlatformizedMapViewOptions = {},
): PlatformizedMapViewProps {
  const isAndroid = Platform.OS === 'android';
  const isIOS = Platform.OS === 'ios';
  const props: PlatformizedMapViewProps = {
    ...defaultMapTransitProps(),
  };

  if (isIOS) props.showsUserHeadingIndicator = options.headingEnabled === true;
  if (isAndroid) props.provider = 'google';
  if (isIOS && options.chrome) {
    props.compassOffset = options.chrome.compassOffset;
    props.appleLogoInsets = options.chrome.appleLogoInsets;
  }
  if (options.onMapReady || (isAndroid && options.onAndroidMapReady)) {
    props.onMapReady = () => {
      options.onMapReady?.();
      if (isAndroid) options.onAndroidMapReady?.();
    };
  }
  if (options.onMapRendered || (isAndroid && options.onAndroidMapLoaded)) {
    props.onMapLoaded = () => {
      options.onMapRendered?.();
      if (isAndroid) options.onAndroidMapLoaded?.();
    };
  }
  if (isIOS && options.onUserLocationSample) {
    props.onUserLocationChange = (event) =>
      handlePlatformizedUserLocationChange(event, options.onUserLocationSample);
  }
  return props;
}

/** Android-only surface lifecycle seam used for diagnostics, not billing. */
export function platformizedMapLifecycle(options: {
  onAndroidMapMount?: () => void;
  onAndroidMapUnmount?: () => void;
}): () => void {
  if (Platform.OS !== 'android') return () => undefined;
  options.onAndroidMapMount?.();
  return () => options.onAndroidMapUnmount?.();
}

/**
 * Search for places by free text, biased toward `region` when given.
 * Returns [] on total failure so the picker degrades gracefully.
 */
export async function searchPlaces(
  query: string,
  region?: MapRegion,
  options?: { throwOnError?: boolean },
): Promise<PlaceResult[]> {
  const trimmed = query.trim();
  if (!trimmed) {
    return [];
  }

  const coordinatePair = parseCoordinatePair(trimmed);
  if (coordinatePair) {
    return [{
      id: `coordinates:${coordinatePair.latitude},${coordinatePair.longitude}`,
      name: trimmed,
      coordinates: coordinatePair,
    }];
  }

  const plusCode = extractPlusCode(trimmed);
  const plusCodeCoordinates = plusCode
    ? decodePlusCode(
      plusCode,
      region ? { latitude: region.latitude, longitude: region.longitude } : undefined,
    )
    : null;
  if (plusCode && plusCodeCoordinates) {
    // A Plus Code identifies a coordinate rectangle, not necessarily a named
    // POI. Ask the authenticated Places proxy for the nearest display name;
    // retain the locally decoded coordinate even when Google snaps the result
    // to a nearby place. If lookup is unavailable, the add-time title editor
    // remains the guaranteed fallback.
    try {
      const namedPlaces = await proxySearchPlaces(plusCode, region);
      const nearest = namedPlaces?.length
        ? [...namedPlaces].sort(
          (a, b) =>
            distanceMeters(a.coordinates, plusCodeCoordinates) -
            distanceMeters(b.coordinates, plusCodeCoordinates),
        )[0]
        : null;
      if (nearest) {
        return [{
          ...nearest,
          id: `plus-code:${plusCode}`,
          // The selected coordinate is the Plus Code, not the nearest named
          // POI. Its provider identity must not merge these distinct targets.
          providerPlaceId: undefined,
          coordinates: plusCodeCoordinates,
        }];
      }
    } catch {
      // Keep the decoded coordinate usable when Places is offline or out of quota.
    }
    return [{
      id: `plus-code:${plusCode}`,
      name: plusCode,
      coordinates: plusCodeCoordinates,
    }];
  }

  // Native non-empty only — empty arrays must not short-circuit the proxy.
  if (HitherMaps) {
    try {
      const native = await searchWithTimeout(HitherMaps.searchPlaces(trimmed, region));
      const matching = Array.isArray(native) ? native.filter(place => matchesPlaceQuery(place, trimmed)) : [];
      if (matching.length > 0) {
        return normalizePlaceSearchResults(matching);
      }
    } catch {
      // fall through
    }
  }

  try {
    const proxy = await searchWithTimeout(proxySearchPlaces(trimmed, region));
    if (proxy !== null) {
      return normalizePlaceSearchResults(proxy);
    }
  } catch (err) {
    if (options?.throwOnError && !allowPublicGeocoderFallback()) throw err;
    // Fail-closed for auth/quota: do not pretend free geocoders are production Places.
    if (err instanceof MapsProxyError) {
      if (err.code === 'quota_exceeded' || err.code === 'unauthorized') {
        if (!allowPublicGeocoderFallback()) return [];
      }
    }
  }

  if (!allowPublicGeocoderFallback()) {
    if (options?.throwOnError) throw new Error('search_unavailable');
    return [];
  }

  try {
    const photon = await searchWithTimeout(searchPhoton(trimmed, region));
    if (photon.length > 0) {
      return normalizePlaceSearchResults(rankByDistance(photon, region));
    }
    return normalizePlaceSearchResults(rankByDistance(await searchWithTimeout(searchNominatim(trimmed, region)), region));
  } catch (error) {
    if (options?.throwOnError) throw error;
    return [];
  }
}

export function directionsAvailable(travelMode: TravelMode): boolean {
  const nativeMode = HitherMaps && travelMode !== 'bicycle'
    && !(Platform.OS === 'ios' && travelMode === 'transit');
  return Boolean(nativeMode) || !isMapsServiceCircuitOpen();
}

export async function getTravelETA(
  { from, to, travelMode, signal }: { from: Coordinates; to: Coordinates; travelMode: TravelMode; signal: AbortSignal },
): Promise<number | null> {
  if (!HitherMaps?.getTravelETA || !HitherMaps.cancelTravelETA) return null;
  const calculate = HitherMaps.getTravelETA.bind(HitherMaps);
  const cancel = HitherMaps.cancelTravelETA.bind(HitherMaps);
  const id = String(++travelETASequence);
  try {
    const seconds = await requestWithDeadline(async requestSignal => {
      const cancelOnAbort = () => { void cancel(id).catch(() => undefined); };
      requestSignal.addEventListener('abort', cancelOnAbort, { once: true });
      try {
        return await calculate(id, from, to, travelMode);
      } finally {
        requestSignal.removeEventListener('abort', cancelOnAbort);
      }
    }, 5_000, signal);
    return typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  } catch {
    return null;
  }
}

export async function getDirections(
  from: Coordinates,
  to: Coordinates,
  travelMode: TravelMode,
): Promise<DirectionsResult | null> {
  energyObservability.increment('route_recalc');
  const spanToken = energyObservability.beginSpan('route_calculation');
  // Public MapKit transit supports ETA, not route geometry. Use the existing
  // authenticated Routes proxy for the in-app transit polyline on iOS.
  try {
    // Native MapKit has no cycling directions; its default would be walking.
    if (HitherMaps && travelMode !== 'bicycle' && !(Platform.OS === 'ios' && travelMode === 'transit')) {
      try {
        const route = await HitherMaps.getDirections(from, to, travelMode);
        if (route && route.points.length > 0) {
          return {
            ...route,
            // Provider geometry stays complete. Display-only LOD is applied
            // by the map surface after it knows the settled viewport.
            points: route.points.slice(),
            source: route.source ?? 'native',
          };
        }
      } catch {
        // fall through to proxy
      }
    }

    try {
      const route = await proxyGetDirections(from, to, travelMode);
      return route ? { ...route, points: route.points.slice() } : null;
    } catch {
      return null;
    }
  } finally {
    energyObservability.endSpan('route_calculation', spanToken ?? undefined);
  }
}
