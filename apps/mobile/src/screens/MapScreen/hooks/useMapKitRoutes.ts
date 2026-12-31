import { createElement, useState, type Dispatch, type ReactElement, type SetStateAction } from 'react';
import { useMountEffect } from '../../../hooks/useMountEffect';
import type { Coordinates } from '../../../types';
import { distanceMeters } from '../../../utils/geo';
import { cachedRouteRequest, type RouteCacheEntry } from '../../../utils/routeRequestCache';
import {
  getDirections,
  directionsAvailable,
  type DirectionsResult,
  type TravelMode,
} from '../../../native/maps';
import {
  routeLocationPolicy,
  quantizeCoordinates,
  shouldRecomputeRoute,
  type LocationGateState,
} from '../../../utils/locationPolicy';

interface RouteMember {
  userId: string;
  coordinates?: Coordinates;
}

interface RouteTarget {
  id?: string;
  coordinates: Coordinates;
}

interface MapKitRouteInputs {
  selfCoordinates?: Coordinates;
  members: RouteMember[];
  gathering?: RouteTarget | null;
  travelMode: TravelMode;
  highAccuracy?: boolean;
  arrivalRadiusM?: number;
  foregroundActive?: boolean;
  onSelfRoute?: (route: DirectionsResult | null) => void;
}

export interface MapKitRoutesState {
  selfRoute: DirectionsResult | null;
  memberRoutes: Record<string, DirectionsResult>;
  /**
   * Monotonic id for the latest accepted self directions completion.
   * Bumps even when distance_m equals the previous result so consumers can
   * re-anchor GPS estimates (#145 route-result freshness).
   */
  selfRouteGeneration: number;
}

type RouteGetter = typeof getDirections;

export async function loadMapKitRoutes(
  {
    selfCoordinates,
    members,
    gathering,
    travelMode,
    /** Default false: flock uses haversine ETA; MapKit only for self path. */
    includeMemberRoutes = false,
  }: MapKitRouteInputs & { includeMemberRoutes?: boolean },
  getRoute: RouteGetter = getDirections,
): Promise<MapKitRoutesState> {
  if (!gathering) {
    return { selfRoute: null, memberRoutes: {}, selfRouteGeneration: 0 };
  }

  // Member MapKit directions are N network/native calls per tick — only when
  // explicitly requested (off by default to save radio + CPU).
  const memberList = includeMemberRoutes ? members : [];

  const [selfRoute, entries] = await Promise.all([
    selfCoordinates
      ? getRoute(selfCoordinates, gathering.coordinates, travelMode)
      : Promise.resolve(null),
    Promise.all(
      memberList.map(async (member) => {
        if (!member.coordinates) return null;
        const route = await getRoute(
          member.coordinates,
          gathering.coordinates,
          travelMode,
        );
        return route ? ([member.userId, route] as const) : null;
      }),
    ),
  ]);

  return {
    selfRoute,
    memberRoutes: Object.fromEntries(entries.filter((entry) => entry !== null)),
    selfRouteGeneration: 0,
  };
}

export function routeCacheKey(
  from: Coordinates,
  to: Coordinates,
  mode: TravelMode,
  decimals: number,
): string {
  return [
    mode,
    quantizeCoordinates(from, decimals),
    quantizeCoordinates(to, decimals),
  ].join('|');
}

/** Stable signature of member positions for gate comparison. */
export function membersRouteSignature(
  members: RouteMember[],
  decimals: number,
): string {
  return members
    .map((m) =>
      m.coordinates
        ? `${m.userId}:${quantizeCoordinates(m.coordinates, decimals)}`
        : `${m.userId}:-`,
    )
    .sort()
    .join(';');
}

export function useMapKitRoutes(inputs: MapKitRouteInputs): MapKitRoutesState & { lifecycle: ReactElement } {
  const {
    selfCoordinates,
    gathering,
    travelMode,
    highAccuracy = false,
    arrivalRadiusM = 50,
    foregroundActive = true,
    onSelfRoute,
  } = inputs;
  const targetKey = gathering
    ? [gathering.id ?? '', gathering.coordinates.latitude,
        gathering.coordinates.longitude, travelMode].join('|')
    : '-';
  const [state, setState] = useState<MapKitRoutesState & { targetKey: string }>({
    targetKey,
    selfRoute: null,
    memberRoutes: {},
    selfRouteGeneration: 0,
  });
  const [owner] = useState<MapKitRouteOwner>(() => ({
    cache: new Map(), selfRouteGate: { lastCoords: null, lastAtMs: 0 },
    routedSelf: undefined, lastEffectKey: '', retryAt: null, requestGeneration: 0,
    selfRouteGeneration: 0, wasForeground: foregroundActive, resumePending: false, onSelfRoute, setState,
  }));
  owner.onSelfRoute = onSelfRoute;
  const lifecycle = createElement(MapKitRouteLifecycle, { owner,
    selfCoordinates, gathering, travelMode, highAccuracy, arrivalRadiusM, foregroundActive, targetKey });
  if (state.targetKey !== targetKey) {
    return { selfRoute: null, memberRoutes: {},
      selfRouteGeneration: state.selfRouteGeneration, lifecycle };
  }
  return { ...state, lifecycle };
}

type CommittedRouteInput = Pick<MapKitRouteInputs,
  'selfCoordinates' | 'gathering' | 'travelMode'> & {
  highAccuracy: boolean; arrivalRadiusM: number; foregroundActive: boolean; targetKey: string; generation: number;
};
interface MapKitRouteOwner {
  cache: Map<string, RouteCacheEntry>;
  selfRouteGate: LocationGateState;
  routedSelf: Coordinates | undefined;
  lastEffectKey: string;
  retryAt: number | null;
  requestGeneration: number;
  selfRouteGeneration: number;
  wasForeground: boolean;
  resumePending: boolean;
  onSelfRoute?: (route: DirectionsResult | null) => void;
  setState: Dispatch<SetStateAction<MapKitRoutesState & { targetKey: string }>>;
}

function MapKitRouteLifecycle({ owner, selfCoordinates, gathering, travelMode, highAccuracy, arrivalRadiusM, foregroundActive, targetKey }: {
  owner: MapKitRouteOwner;
} & Omit<CommittedRouteInput, 'generation'>): ReactElement {
  const [routeInput, setRouteInput] = useState(() => ({
    selfCoordinates, gathering, travelMode, highAccuracy, arrivalRadiusM, foregroundActive, targetKey, generation: 0,
  }));
  if (!Object.is(routeInput.selfCoordinates, selfCoordinates)
    || !Object.is(routeInput.gathering, gathering)
    || !Object.is(routeInput.travelMode, travelMode)
    || !Object.is(routeInput.highAccuracy, highAccuracy)
    || !Object.is(routeInput.arrivalRadiusM, arrivalRadiusM)
    || !Object.is(routeInput.foregroundActive, foregroundActive)
    || !Object.is(routeInput.targetKey, targetKey)) {
    setRouteInput({ selfCoordinates, gathering, travelMode, highAccuracy, arrivalRadiusM, foregroundActive, targetKey,
      generation: routeInput.generation + 1 });
  }
  useMountEffect(() => () => {
    owner.requestGeneration += 1;
    owner.lastEffectKey = '';
  });
  return createElement(MapKitRouteRequest, { key: routeInput.generation, owner, input: routeInput });
}

function MapKitRouteRequest({ owner, input }: {
  owner: MapKitRouteOwner; input: CommittedRouteInput;
}): null {
  useMountEffect(() => {
    const { selfCoordinates, gathering, travelMode, highAccuracy, arrivalRadiusM, foregroundActive, targetKey } = input;
    if (!owner.wasForeground && foregroundActive) {
      owner.resumePending = true;
    }
    owner.wasForeground = foregroundActive;
    const policy = routeLocationPolicy(highAccuracy, Boolean(selfCoordinates && gathering
      && distanceMeters(selfCoordinates, gathering.coordinates) <= arrivalRadiusM + 300));
    const now = Date.now();
    const decimals = policy.routeCoordDecimals;

    let routedSelf = owner.routedSelf;
    if (selfCoordinates) {
      const movedSinceGate = owner.selfRouteGate.lastCoords
        ? distanceMeters(owner.selfRouteGate.lastCoords, selfCoordinates)
        : Number.POSITIVE_INFINITY;
      const resumeRecompute = owner.resumePending && movedSinceGate >= policy.routeMinDistanceM;
      if (
        resumeRecompute
        || shouldRecomputeRoute(
          selfCoordinates,
          now,
          owner.selfRouteGate,
          policy,
        )
      ) {
        owner.selfRouteGate = {
          lastCoords: selfCoordinates,
          lastAtMs: now,
        };
        routedSelf = selfCoordinates;
        owner.routedSelf = selfCoordinates;
        owner.resumePending = false;
      } else if (!routedSelf) {
        routedSelf = selfCoordinates;
        owner.routedSelf = selfCoordinates;
        owner.selfRouteGate = {
          lastCoords: selfCoordinates,
          lastAtMs: now,
        };
      }
    } else {
      routedSelf = undefined;
      owner.routedSelf = undefined;
      owner.selfRouteGate = { lastCoords: null, lastAtMs: 0 };
    }

    // Member positions no longer trigger MapKit (haversine flock ETA) — omit
    // from the effect key so peer GPS pings do not re-hit directions.
    const selfKey = routedSelf
      ? quantizeCoordinates(routedSelf, decimals)
      : '-';
    const effectKey = [
      selfKey,
      targetKey,
      travelMode,
      highAccuracy ? 'h' : 'n',
    ].join('#');

    if (effectKey === owner.lastEffectKey && (owner.retryAt == null || now < owner.retryAt)) {
      return;
    }
    owner.lastEffectKey = effectKey;
    owner.retryAt = null;

    // Only a meaningful request change invalidates the previous completion.
    // Raw GPS/target object rerenders with the same key keep it eligible.
    const requestGeneration = ++owner.requestGeneration;
    const cachedGetRoute: RouteGetter = (from, to, mode) => {
      // Origin quantization avoids jitter requests; a changed destination must
      // not reuse another stop's geometry even within the same GPS bucket.
      const key = [routeCacheKey(from, to, mode, decimals), to.latitude, to.longitude].join('|');
      return cachedRouteRequest(owner.cache, key, () => getDirections(from, to, mode));
    };

    if (gathering && !routedSelf) {
      owner.setState(current => current.targetKey === targetKey ? current : {
        targetKey, selfRoute: null, memberRoutes: {}, selfRouteGeneration: owner.selfRouteGeneration,
      });
      return;
    }
    if (!gathering || !directionsAvailable(travelMode)) {
      if (gathering) owner.retryAt = now + policy.routeMinIntervalMs;
      owner.selfRouteGeneration += 1;
      owner.setState({
        targetKey,
        selfRoute: null,
        memberRoutes: {},
        selfRouteGeneration: owner.selfRouteGeneration,
      });
      return;
    }

    void loadMapKitRoutes(
      {
        selfCoordinates: routedSelf,
        members: [],
        gathering,
        travelMode,
        includeMemberRoutes: false,
      },
      cachedGetRoute,
    ).then((next) => {
      if (requestGeneration !== owner.requestGeneration) return;
      if (!next.selfRoute) owner.retryAt = Date.now() + policy.routeMinIntervalMs;
      // Fail-closed: empty/failed directions clear the previous polyline so
      // UI falls back to haversine distance + local 估算 ETA (never a stale path).
      // Out-of-order responses are ignored when the request generation changes.
      // Always bump generation so equal-distance results still re-anchor (#145).
      owner.selfRouteGeneration += 1;
      owner.onSelfRoute?.(next.selfRoute);
      owner.setState({
        targetKey,
        selfRoute: next.selfRoute,
        memberRoutes: next.memberRoutes,
        selfRouteGeneration: owner.selfRouteGeneration,
      });
    });
  });
  return null;
}
