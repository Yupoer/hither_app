import { supabase } from '../supabase';
import { orThrow, requireUserId } from './_helpers';
import { mapApplyRpcResult } from './CoreDataService';
import { mapGroupRecoverySnapshot } from './GroupService';
import { mapBackgroundNavigationControl, type BackgroundNavigationControl } from './NavigationService';
import { operationWirePayload } from '../../state/itineraryRollback';
import type { ApplyCoreOperationResult, CoreOperation } from '../../types/coreData';
import type { LocationBatchEvent, LocationBatchResult, LocationRefreshResult, PendingLocationRefresh } from './LocationService';

export interface AcceptedLocationReceipt {
  id: string;
  groupId: string;
  capturedAt: number;
  receivedAt: string;
}
export interface GroupRefreshExchange {
  requestPeers?: boolean;
  requestedAt?: string;
  acknowledgements?: { requestedAt: string; eventId: string }[];
}
/** Work that rides one background upload beat instead of its own request. */
export interface BackgroundBeat {
  liveActivity?: {
    deviceId: string; destinationId: string; currentDistanceM: number; etaSeconds: number | null;
    progressBucket: number; accentHex?: string; updatedAt: string;
  };
  arrivingAck?: { sessionId: string; detail: Record<string, unknown> };
  /** Absent scope means the membership default; null is the main team. */
  control?: { scopeSubgroupId?: string | null; knownSessionId?: string | null };
}
export interface BackgroundBeatReply {
  liveActivityUpdated: boolean | null;
  arrivingAckAccepted: boolean | null;
  control: BackgroundNavigationControl | null;
}

/** An OTA can run ahead of the migration; once missing, the process keeps the separate-request path. */
let backgroundBeatAvailable = true;
export function isBackgroundBeatAvailable(): boolean { return backgroundBeatAvailable; }

function beatArgs(beat: BackgroundBeat) {
  const live = beat.liveActivity;
  const control = beat.control;
  return {
    p_live_activity: live ? { device_id: live.deviceId, destination_id: live.destinationId,
      current_distance_m: live.currentDistanceM, eta_seconds: live.etaSeconds, last_progress_bucket: live.progressBucket,
      ...(live.accentHex ? { accent_hex: live.accentHex } : {}), updated_at: live.updatedAt } : null,
    p_ack: beat.arrivingAck ? { session_id: beat.arrivingAck.sessionId, status: 'arriving', detail: beat.arrivingAck.detail } : null,
    p_control: control ? { ...(control.scopeSubgroupId !== undefined ? { scope_subgroup_id: control.scopeSubgroupId } : {}),
      ...(control.knownSessionId ? { known_session_id: control.knownSessionId } : {}) } : null,
  };
}

function beatReply(payload: Record<string, unknown>, beat: BackgroundBeat, actorId: string): BackgroundBeatReply {
  const flag = (value: unknown, key: string): boolean | null => {
    if (value == null) return null;
    const row = record(value);
    if (typeof row[key] !== (key === 'updated' ? 'number' : 'boolean')) throw new Error('background_beat_invalid_reply');
    return key === 'updated' ? (row[key] as number) > 0 : row[key] as boolean;
  };
  return {
    liveActivityUpdated: beat.liveActivity ? flag(payload.liveActivity, 'updated') : null,
    arrivingAckAccepted: beat.arrivingAck ? flag(payload.ack, 'accepted') : null,
    control: beat.control ? mapBackgroundNavigationControl(record(payload.control), actorId, beat.control.knownSessionId ?? null) : null,
  };
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('group_sync_invalid_response');
  return value as Record<string, unknown>;
}
function strings(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every(item => typeof item === 'string')) throw new Error('group_sync_invalid_ids');
  return value;
}

export async function exchangeGroup(input: {
  groupId: string; actorId: string; operations: CoreOperation[]; events: LocationBatchEvent[];
  refresh: GroupRefreshExchange; includeSnapshot?: boolean; signal?: AbortSignal; beat?: BackgroundBeat;
}) {
  if (await requireUserId() !== input.actorId
    || input.operations.some(operation => operation.actorId && operation.actorId !== input.actorId)) {
    throw Object.assign(new Error('account_changed'), { code: '28000' });
  }
  const core = input.operations.slice(0, 20).map(operation => ({
    operation_id: operation.id, entity_type: operation.entityType, entity_id: operation.entityId,
    entity_version: operation.entityVersion, operation_type: operation.operationType,
    payload: operationWirePayload(operation.payload), sequence: operation.sequence ?? 0,
    dependency_ids: operation.dependencyIds ?? [], created_at: new Date(operation.createdAt).toISOString(),
  }));
  const events = input.events.slice(0, 50);
  const args = { p_group_id: input.groupId, p_actor_id: input.actorId, p_core_operations: core,
    p_location_events: events, p_refresh: input.includeSnapshot === false
      ? { ...input.refresh, includeSnapshot: false } : input.refresh };
  const beat = input.beat && backgroundBeatAvailable ? input.beat : undefined;
  const beatValues = beat ? beatArgs(beat) : {};
  while (new TextEncoder().encode(JSON.stringify({ ...args, ...beatValues }, null, 1)).length > 262144) {
    if (events.length) events.pop();
    else if (core.length > 1) core.pop();
    else throw new Error('group_sync_payload_too_large');
  }
  const call = (name: 'sync_group' | 'background_beat', values: object) => {
    const query = supabase.rpc(name, values);
    return input.signal ? query.abortSignal(input.signal) : query;
  };
  let { data, error } = await (beat ? call('background_beat', { ...args, ...beatValues }) : call('sync_group', args));
  if (beat && (error as { code?: string } | null)?.code === 'PGRST202') {
    backgroundBeatAvailable = false;
    ({ data, error } = await call('sync_group', args));
  }
  orThrow(error);
  if (await requireUserId() !== input.actorId) throw new Error('account_changed');
  const payload = record(data);
  if (!Array.isArray(payload.coreResults)) throw new Error('group_sync_core_results_missing');
  const coreResults = new Map<string, ApplyCoreOperationResult | 'retry' | 'not_submitted'>();
  for (const value of payload.coreResults) {
    const row = record(value);
    const operation = input.operations.find(operation => operation.id === row.operation_id);
    if (!operation || !core.some(item => item.operation_id === operation.id)) continue;
    if (row.status === 'not_submitted' || row.status === 'retry') coreResults.set(operation.id, row.status);
    else if (row.status === 'accepted' || row.status === 'duplicate' || row.status === 'conflict') {
      if (row.status !== 'conflict' && typeof row.entity_version !== 'number') throw new Error('group_sync_core_version_missing');
      coreResults.set(operation.id, mapApplyRpcResult(operation, row));
    } else throw new Error('group_sync_core_status_invalid');
  }
  const location = record(payload.locationResult);
  const submitted = new Set(events.map(event => event.id));
  if (!Array.isArray(location.rejected)) throw new Error('group_sync_location_rejections_missing');
  const locationResult: LocationBatchResult = {
    acceptedIds: strings(location.acceptedIds).filter(id => submitted.has(id)),
    rejected: location.rejected.map(value => {
      const row = record(value);
      if (typeof row.id !== 'string' || typeof row.reason !== 'string') throw new Error('group_sync_invalid_rejection');
      return { id: row.id, reason: row.reason };
    }).filter(row => submitted.has(row.id)),
    notSubmittedIds: input.events.filter(event => !submitted.has(event.id)).map(event => event.id),
  };
  if (!Array.isArray(payload.locationReceipts) || !Array.isArray(payload.pendingRefreshes)
    || !Array.isArray(payload.refreshAcknowledgements)) throw new Error('group_sync_receipts_missing');
  const locationReceipts: AcceptedLocationReceipt[] = payload.locationReceipts.map(value => {
    const row = record(value);
    if (typeof row.id !== 'string' || row.groupId !== input.groupId || typeof row.capturedAt !== 'number'
      || typeof row.receivedAt !== 'string') throw new Error('group_sync_invalid_receipt');
    return { id: row.id, groupId: input.groupId, capturedAt: row.capturedAt, receivedAt: row.receivedAt };
  });
  const pendingRefreshes: PendingLocationRefresh[] = payload.pendingRefreshes.map(value => {
    const row = record(value);
    if (row.group_id !== input.groupId || typeof row.requested_by !== 'string' || typeof row.requested_at !== 'string') {
      throw new Error('group_sync_invalid_refresh');
    }
    return { groupId: input.groupId, requestedBy: row.requested_by, requestedAt: row.requested_at };
  });
  const refreshAcknowledgements = payload.refreshAcknowledgements.map(value => {
    const row = record(value);
    if (typeof row.requestedAt !== 'string' || typeof row.eventId !== 'string' || typeof row.accepted !== 'boolean') {
      throw new Error('group_sync_invalid_refresh_ack');
    }
    return { requestedAt: row.requestedAt, eventId: row.eventId, accepted: row.accepted };
  });
  let refreshRequest: LocationRefreshResult | null = null;
  if (payload.refreshRequest != null) {
    const row = record(payload.refreshRequest);
    if (typeof row.accepted !== 'boolean' || typeof row.retry_after_seconds !== 'number'
      || (row.requested_at != null && typeof row.requested_at !== 'string')) throw new Error('group_sync_invalid_request');
    refreshRequest = { accepted: row.accepted, retryAfterSeconds: Math.max(0, Math.ceil(row.retry_after_seconds)),
      recipientIds: strings(row.recipient_ids ?? []), requestedAt: row.requested_at ?? undefined };
  }
  const receipts = { coreResults, locationResult,
    locationReceipts, pendingRefreshes, refreshAcknowledgements, refreshRequest,
    acknowledgedIds: strings(payload.acknowledgedIds),
    beat: beat && backgroundBeatAvailable ? beatReply(payload, beat, input.actorId) : null };
  return input.includeSnapshot === false
    ? { ...receipts, kind: 'receipts' as const }
    : { ...receipts, kind: 'recovery' as const, recovery: mapGroupRecoverySnapshot(payload.snapshot) };
}
