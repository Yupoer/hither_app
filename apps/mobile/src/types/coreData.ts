/**
 * OTA-04 Local-first core data types.
 *
 * First batch: group snapshot, itinerary, active gathering state, and personal
 * navigation announcement responses. Transport-neutral so Supabase (now) and a
 * future Nearby spike can carry the same operation contract.
 */

import type { DailyAccommodation, Destination, DestinationKind, Group, GroupState } from './index';

/** Global journey phase (OTA-01). Not a third clickable "started" button. */
export type JourneyPhase = 'staying' | 'en_route';

/** Per gathering-point status (OTA-01). */
export type GatheringPointStatus = 'pending' | 'en_route' | 'completed';

/**
 * Personal navigation announcement response (OTA-02 shape, user-scoped).
 * Never merged into team gathering phase.
 */
export type NavigationAnnouncementResponseKind =
  | 'acknowledged'
  | 'late'
  | 'needs_help';

export type CoreEntityType =
  | 'group_snapshot'
  | 'active_gathering'
  | 'navigation_response'
  | 'itinerary';

export type CoreOperationType =
  | 'send_command'
  | 'leader_correct_arrival'
  | 'record_arrival'
  | 'replace_snapshot'
  | 'start_gathering'
  | 'switch_gathering'
  | 'end_gathering'
  | 'set_navigation_response'
  | 'add_destination'
  | 'edit_destination'
  | 'delete_destination'
  | 'reorder_destinations'
  | 'set_destination_meet_time'
  | 'complete_destination'
  | 'set_solo'
  | 'set_trip_details'
  | 'set_daily_accommodation'
  | 'clear_daily_accommodation'
  | 'submit_gather_point_request'
  | 'resolve_gather_point_request';

export type CoreOperationStatus =
  | 'pending'
  | 'inflight'
  | 'acked'
  | 'conflict'
  | 'failed';

/** How the local snapshot was obtained. */
export type CoreSnapshotSource = 'remote' | 'local_optimistic' | 'local_cache';

/**
 * Durable gathering state with a resumable destination cursor.
 * `pointStatuses` is keyed by destination id; missing keys default to pending.
 *
 * While `en_route`, `activeDestinationId` is the travelling stop. Optimistic
 * End keeps that open stop as a resumable cursor while `staying`; an
 * authoritative remote projection can clear it. The live `teamGatheringState`
 * model separates the next pending cursor from its active travel id.
 */
export interface ActiveGatheringState {
  groupId: string;
  journeyPhase: JourneyPhase;
  /** Travelling destination while en_route, or the next Start cursor while staying. */
  activeDestinationId: string | null;
  pointStatuses: Record<string, GatheringPointStatus>;
  /** Epoch ms when phase last changed. */
  phaseChangedAt: number;
  entityVersion: number;
}

/** User-scoped navigation response; never updates team phase. */
export interface NavigationAnnouncementResponse {
  sessionId: string;
  userId: string;
  groupId: string;
  response: NavigationAnnouncementResponseKind | null;
  entityVersion: number;
  updatedAt: number;
}

/**
 * First-batch core snapshot: group + itinerary (+ derived gathering).
 * Members/live GPS are best-effort cache only and not required offline.
 */
export interface CoreGroupSnapshot {
  projectedDestinationOperationIds?: GroupState['projectedDestinationOperationIds'];
  groupId: string;
  /** Actor that owns unpublished local projection, absent for authoritative data. */
  ownerActorId?: string;
  group: Group;
  destinations: Destination[];
  /** Optional for snapshots saved before durable stay editing was introduced. */
  dailyAccommodations?: GroupState['dailyAccommodations'];
  /** Optional member cache for offline UI; live GPS is out of scope. */
  members?: GroupState['members'];
  subgroups?: GroupState['subgroups'];
  activeGathering: ActiveGatheringState;
  /** Snapshot entity version (monotone per group). */
  entityVersion: number;
  /** Independent itinerary entity version used by destination CRUD operations. */
  itineraryVersion?: number;
  /** Epoch ms when this snapshot was last confirmed from remote. */
  syncedAt: number;
  /** Epoch ms of the latest local write. */
  updatedAt: number;
  source: CoreSnapshotSource;
}

/** Retained failure receipt; automatic recovery never asks the user to merge. */
export interface CoreConflictResult {
  code:
    | 'stale_version'
    | 'invalid_transition'
    | 'unauthorized'
    | 'validation'
    | 'dependency_missing'
    | 'account_changed'
    | 'unknown';
  message: string;
  serverEntityVersion?: number;
  serverState?: unknown;
  operationId: string;
  entityType: CoreEntityType;
  entityId: string;
  occurredAt: number;
}

/** Transport-neutral mutation carried by the operation outbox. */
export interface CoreOperation {
  id: string;
  /** Auth actor bound at creation. Undefined is retained only for old rows/tests. */
  actorId?: string;
  groupId: string;
  entityType: CoreEntityType;
  entityId: string;
  /** Base entity version this op was built against. */
  entityVersion: number;
  operationType: CoreOperationType;
  payload: Record<string, unknown>;
  /** Monotone durable client sequence scoped to actor + group. */
  sequence?: number;
  /** Accepted operation ids that must precede this operation. */
  dependencyIds?: string[];
  /** Diagnostic fields retained across restart; not part of the server payload. */
  inflightStartedAt?: number;
  lastError?: string;
  createdAt: number;
  status: CoreOperationStatus;
  attempts: number;
  nextAttemptAt: number;
  conflictResult: CoreConflictResult | null;
  updatedAt: number;
}

export type CoreSnapshotReadOutcome =
  | { kind: 'hit'; snapshot: CoreGroupSnapshot }
  | { kind: 'empty' }
  | { kind: 'stale'; snapshot: CoreGroupSnapshot; ageMs: number };

/** UI-facing freshness classification. */
export type CoreSnapshotFreshness =
  | { unit: 'fresh' }
  | { unit: 'aging'; ageMs: number }
  | { unit: 'stale'; ageMs: number }
  | { unit: 'missing' };

export interface ApplyCoreOperationAccepted {
  status: 'accepted';
  operationId: string;
  entityVersion: number;
  /** Optional authoritative entity snapshot after apply. */
  entity?: unknown;
  effects?: Record<string, unknown>;
}

export interface ApplyCoreOperationDuplicate {
  status: 'duplicate';
  operationId: string;
  entityVersion: number;
  entity?: unknown;
  effects?: Record<string, unknown>;
}

export interface ApplyCoreOperationConflict {
  status: 'conflict';
  operationId: string;
  conflict: CoreConflictResult;
}

export type ApplyCoreOperationResult =
  | ApplyCoreOperationAccepted
  | ApplyCoreOperationDuplicate
  | ApplyCoreOperationConflict;

export interface EditDestinationPatch {
  title?: string;
  hasAddress: boolean;
  address?: string;
  hasDay: boolean;
  day: number | null;
  hasSubgroupId: boolean;
  subgroupId?: string;
  kind?: DestinationKind;
  hasStayAnchor: boolean;
  stayAnchor: boolean;
  hasProviderPlaceId: boolean;
  providerPlaceId?: string;
  hasEmoji: boolean;
  emoji: string | null;
  hasMarkerColor: boolean;
  markerColor: string | null;
  hasMeetAt: boolean;
  meetAt?: string;
  hasMeetRedMinutes: boolean;
  meetRedMinutes?: number;
  hasLatitude: boolean;
  latitude: number;
  hasLongitude: boolean;
  longitude: number;
}

export interface ReorderDestinationUpdate {
  id: string;
  position?: number;
  hasDay: boolean;
  day: number | null;
  hasMeetAt: boolean;
  meetAt?: string;
  hasStayAnchor: boolean;
  stayAnchor: boolean;
}

export type CoreOperationProjectionIntent =
  | {
      operationType: 'add_destination';
      destinationId: string;
      title: string;
      day: number | null;
      address?: string;
      latitude: number;
      longitude: number;
      subgroupId?: string;
      kind: DestinationKind;
      stayAnchor: boolean;
      providerPlaceId?: string;
      hasEmoji: boolean;
      emoji: string | null;
      hasMarkerColor: boolean;
      markerColor: string | null;
      placement?: 'firstStop';
    }
  | {
      operationType: 'delete_destination';
      destinationId: string;
    }
  | {
      operationType: 'edit_destination';
      destinationId: string;
      patch: EditDestinationPatch;
    }
  | {
      operationType: 'complete_destination';
      destinationId: string;
      createdAt: number;
    }
  | {
      operationType: 'set_destination_meet_time';
      destinationId: string;
      hasMeetAt: boolean;
      meetAt?: string;
      hasMeetRedMinutes: boolean;
      meetRedMinutes?: number;
    }
  | {
      operationType: 'reorder_destinations';
      updates: ReorderDestinationUpdate[];
    }
  | {
      operationType: 'set_solo';
      actorId?: string;
      userId: string;
      solo: boolean;
    }
  | {
      operationType: 'set_trip_details';
      tripDays: number;
      departureDate: string;
    }
  | {
      operationType: 'set_daily_accommodation';
      stayDate: string;
      day?: number;
      daily: DailyAccommodation;
    }
  | {
      operationType: 'clear_daily_accommodation';
      stayDate: string;
      day?: number;
    };

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseDailyAccommodation(value: unknown): DailyAccommodation | null {
  if (!isObjectRecord(value)) return null;
  if (
    typeof value.id !== 'string' ||
    typeof value.groupId !== 'string' ||
    typeof value.stayDate !== 'string' ||
    typeof value.title !== 'string' ||
    !isObjectRecord(value.coordinates) ||
    typeof value.coordinates.latitude !== 'number' ||
    typeof value.coordinates.longitude !== 'number'
  ) {
    return null;
  }
  return {
    id: value.id,
    groupId: value.groupId,
    stayDate: value.stayDate,
    title: value.title,
    ...(typeof value.address === 'string' ? { address: value.address } : {}),
    coordinates: {
      latitude: value.coordinates.latitude,
      longitude: value.coordinates.longitude,
    },
    ...(value.sourceDestinationId === null || typeof value.sourceDestinationId === 'string'
      ? { sourceDestinationId: value.sourceDestinationId }
      : {}),
  };
}

export function parseCoreOperationProjectionIntent(
  operation: CoreOperation,
): CoreOperationProjectionIntent | null {
  const payload = operation.payload;
  const destinationId =
    typeof payload.destinationId === 'string' ? payload.destinationId : operation.entityId;
  switch (operation.operationType) {
    case 'add_destination':
      return {
        operationType: 'add_destination',
        destinationId,
        title: String(payload.title ?? ''),
        day: typeof payload.day === 'number' ? payload.day : null,
        address: typeof payload.address === 'string' ? payload.address : undefined,
        latitude: Number(payload.latitude ?? 0),
        longitude: Number(payload.longitude ?? 0),
        subgroupId: typeof payload.subgroupId === 'string' ? payload.subgroupId : undefined,
        kind: payload.kind === 'accommodation' ? 'accommodation' : 'stop',
        stayAnchor: payload.stayAnchor === true,
        providerPlaceId: typeof payload.providerPlaceId === 'string' ? payload.providerPlaceId : undefined,
        hasEmoji: Object.prototype.hasOwnProperty.call(payload, 'emoji'),
        emoji: typeof payload.emoji === 'string' ? payload.emoji : null,
        hasMarkerColor: Object.prototype.hasOwnProperty.call(payload, 'markerColor'),
        markerColor: typeof payload.markerColor === 'string' ? payload.markerColor : null,
        placement: payload.placement === 'firstStop' ? 'firstStop' : undefined,
      };
    case 'delete_destination':
      return { operationType: 'delete_destination', destinationId };
    case 'edit_destination': {
      const rawPatch = isObjectRecord(payload.patch) ? payload.patch : {};
      return {
        operationType: 'edit_destination',
        destinationId,
        patch: {
          ...(Object.prototype.hasOwnProperty.call(rawPatch, 'title') && typeof rawPatch.title === 'string'
            ? { title: rawPatch.title }
            : {}),
          hasAddress: Object.prototype.hasOwnProperty.call(rawPatch, 'address'),
          address: typeof rawPatch.address === 'string' ? rawPatch.address : undefined,
          hasDay: Object.prototype.hasOwnProperty.call(rawPatch, 'day'),
          day: typeof rawPatch.day === 'number' ? rawPatch.day : null,
          hasSubgroupId: Object.prototype.hasOwnProperty.call(rawPatch, 'subgroupId'),
          subgroupId: typeof rawPatch.subgroupId === 'string' ? rawPatch.subgroupId : undefined,
          kind: rawPatch.kind === 'stop' || rawPatch.kind === 'accommodation' ? rawPatch.kind : undefined,
          hasStayAnchor: Object.prototype.hasOwnProperty.call(rawPatch, 'stayAnchor'),
          stayAnchor: rawPatch.stayAnchor === true,
          hasProviderPlaceId: Object.prototype.hasOwnProperty.call(rawPatch, 'providerPlaceId'),
          providerPlaceId: typeof rawPatch.providerPlaceId === 'string' ? rawPatch.providerPlaceId : undefined,
          hasEmoji: Object.prototype.hasOwnProperty.call(rawPatch, 'emoji'),
          emoji: typeof rawPatch.emoji === 'string' ? rawPatch.emoji : null,
          hasMarkerColor: Object.prototype.hasOwnProperty.call(rawPatch, 'markerColor'),
          markerColor: typeof rawPatch.markerColor === 'string' ? rawPatch.markerColor : null,
          hasMeetAt: Object.prototype.hasOwnProperty.call(rawPatch, 'meetAt'),
          meetAt: typeof rawPatch.meetAt === 'string' ? rawPatch.meetAt : undefined,
          hasMeetRedMinutes: Object.prototype.hasOwnProperty.call(rawPatch, 'meetRedMinutes'),
          meetRedMinutes: typeof rawPatch.meetRedMinutes === 'number' ? rawPatch.meetRedMinutes : undefined,
          hasLatitude: Object.prototype.hasOwnProperty.call(rawPatch, 'latitude'),
          latitude: Number(rawPatch.latitude),
          hasLongitude: Object.prototype.hasOwnProperty.call(rawPatch, 'longitude'),
          longitude: Number(rawPatch.longitude),
        },
      };
    }
    case 'complete_destination':
      return { operationType: 'complete_destination', destinationId, createdAt: operation.createdAt };
    case 'set_destination_meet_time':
      return {
        operationType: 'set_destination_meet_time',
        destinationId,
        hasMeetAt: Object.prototype.hasOwnProperty.call(payload, 'meetAt'),
        meetAt: typeof payload.meetAt === 'string' ? payload.meetAt : undefined,
        hasMeetRedMinutes: Object.prototype.hasOwnProperty.call(payload, 'meetRedMinutes'),
        meetRedMinutes: typeof payload.meetRedMinutes === 'number' ? payload.meetRedMinutes : undefined,
      };
    case 'reorder_destinations': {
      if (!Array.isArray(payload.updates)) return null;
      const updates: ReorderDestinationUpdate[] = [];
      for (const item of payload.updates) {
        if (!isObjectRecord(item)) continue;
        updates.push({
          id: String(item.id),
          position: typeof item.position === 'number' ? item.position : undefined,
          hasDay: Object.prototype.hasOwnProperty.call(item, 'day'),
          day: typeof item.day === 'number' ? item.day : null,
          hasMeetAt: Object.prototype.hasOwnProperty.call(item, 'meetAt'),
          meetAt: typeof item.meetAt === 'string' ? item.meetAt : undefined,
          hasStayAnchor: Object.prototype.hasOwnProperty.call(item, 'stayAnchor'),
          stayAnchor: item.stayAnchor === true,
        });
      }
      return { operationType: 'reorder_destinations', updates };
    }
    case 'set_solo':
      return {
        operationType: 'set_solo',
        actorId: operation.actorId,
        userId: typeof payload.userId === 'string' ? payload.userId : '',
        solo: payload.solo === true,
      };
    case 'set_trip_details':
      return {
        operationType: 'set_trip_details',
        tripDays: Number(payload.tripDays),
        departureDate: String(payload.departureDate),
      };
    case 'set_daily_accommodation': {
      const daily = parseDailyAccommodation(payload.daily);
      if (!daily) return null;
      return {
        operationType: 'set_daily_accommodation',
        stayDate: String(payload.stayDate),
        day: typeof payload.day === 'number' ? payload.day : undefined,
        daily,
      };
    }
    case 'clear_daily_accommodation':
      return {
        operationType: 'clear_daily_accommodation',
        stayDate: String(payload.stayDate),
        day: typeof payload.day === 'number' ? payload.day : undefined,
      };
    default:
      return null;
  }
}
