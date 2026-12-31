import AsyncStorage from '@react-native-async-storage/async-storage';
import { isPlainRecord, parseStoredJsonWith } from '../utils/storedJson';
import * as Crypto from 'expo-crypto';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { AppState } from 'react-native';
import { location } from '../native';
import {
  listMyPendingLocationRefreshes,
  type PendingLocationRefresh,
} from '../api/services/LocationService';
import { captureLocationAccess, isLocationAccessCurrent, isLocationAccessPending, type LocationAccess } from './locationPrivacy';
import { reconcileBackgroundNavigation } from './backgroundJourney';
import { diagnostics } from './diagnostics';
import { syncGroup, getAcceptedLocationReceipt } from './groupSync';
import { repairSnapshotRequest } from './syncTiming';
import { requireUserId } from '../api/services/_helpers';
import {
  purgeLocationOutbox,
  enqueueLocationOutbox,
} from './locationOutbox';

export const BACKGROUND_LOCATION_REFRESH_TASK =
  'hither-background-location-refresh';
const PENDING_LOCATION_REFRESH_KEY = '@hither/pending-location-refresh';
const PENDING_LOCATION_PERMISSION_KEY = '@hither/pending-location-permission';

interface LocationRefreshPayload {
  category?: string;
  groupId?: string;
}

function parseLocationRefreshPayload(value: unknown): LocationRefreshPayload | null {
  if (!isPlainRecord(value)) return null;
  const category = typeof value.category === 'string' ? value.category : undefined;
  const groupId = typeof value.groupId === 'string' ? value.groupId : undefined;
  return { category, groupId };
}

function parsePendingRefreshMarker(value: unknown): { groupId?: string; requestedAt?: number } | null {
  if (!isPlainRecord(value)) return null;
  return {
    ...(typeof value.groupId === 'string' ? { groupId: value.groupId } : {}),
    ...(typeof value.requestedAt === 'number' ? { requestedAt: value.requestedAt } : {}),
  };
}

function parsePayload(data: unknown): LocationRefreshPayload | null {
  const value = data as {
    data?: { dataString?: string } | LocationRefreshPayload;
    dataString?: string;
  } | null;
  const dataString = value?.data && 'dataString' in value.data
    ? value.data.dataString
    : value?.dataString;
  if (typeof dataString === 'string') {
    return parseStoredJsonWith(dataString, parseLocationRefreshPayload);
  }
  return parseLocationRefreshPayload(value?.data);
}

async function rememberPendingRefresh(groupId: string, requestedAt: string): Promise<string> {
  const raw = JSON.stringify({ groupId, requestedAt: Date.parse(requestedAt) });
  await AsyncStorage.setItem(
    PENDING_LOCATION_REFRESH_KEY,
    raw,
  );
  return raw;
}

async function uploadAndAckPendingRefreshes(
  fix: Awaited<ReturnType<typeof location.getCurrentLocation>>,
  pending: PendingLocationRefresh[],
  access: LocationAccess,
  includeSnapshot?: false,
): Promise<void> {
  if (!fix || pending.length === 0 || !isLocationAccessCurrent(access)) return;
  const actorId = await requireUserId();
  for (const row of pending) {
    if (!isLocationAccessCurrent(access)) throw new Error('location_access_changed');
    const original = getAcceptedLocationReceipt(actorId, row.groupId, fix.timestamp);
    const eventId = original?.id ?? Crypto.randomUUID();
    if (!original) await enqueueLocationOutbox({
      id: eventId, groupId: row.groupId, navigationSessionId: null, capturedAt: fix.timestamp,
      coords: { ...fix.coordinates, accuracy: Math.max(0, fix.accuracy ?? 0) },
      trackingMode: 'passiveBackground', source: 'refresh_request', sequence: fix.timestamp,
    });
    const result = await syncGroup({ groupId: row.groupId, includeSnapshot,
      refresh: { acknowledgements: [{ requestedAt: row.requestedAt, eventId }] } });
    if (!isLocationAccessCurrent(access)) throw new Error('location_access_changed');
    if (!result.refreshAcknowledgements.some(ack => ack.eventId === eventId
      && ack.requestedAt === row.requestedAt && ack.accepted)) throw new Error('refresh_ack_not_confirmed');
  }
}

/** A timed-out silent refresh can use the next real fix from the existing GPS
 * owner. This adds no timer or second location stream and keeps versioned ACKs.
 */
export async function recoverPendingLocationRefreshFromSample(
  groupId: string,
  fix: NonNullable<Awaited<ReturnType<typeof location.getCurrentLocation>>>,
  suppliedPending?: PendingLocationRefresh[],
): Promise<void> {
  if (AppState.currentState === 'active') return;
  let raw = await AsyncStorage.getItem(PENDING_LOCATION_REFRESH_KEY);
  const marker = parseStoredJsonWith(raw, parsePendingRefreshMarker);
  let matchingMarker = Boolean(marker && marker.groupId === groupId && fix.timestamp >= (marker.requestedAt ?? 0));
  if (suppliedPending === undefined && !matchingMarker) return;
  const access = await captureLocationAccess(groupId);
  if (!access) return;
  const pending = (suppliedPending ?? await listMyPendingLocationRefreshes(false)).filter(row => row.groupId === groupId);
  if (!isLocationAccessCurrent(access)) return;
  if (pending.length > 0 && !raw) {
    raw = await rememberPendingRefresh(groupId, pending[0].requestedAt);
    matchingMarker = true;
  }
  await uploadAndAckPendingRefreshes(fix, pending, access, false);
  if (!isLocationAccessCurrent(access)) return;
  // Preserve a newer marker written while this request was being uploaded.
  if (matchingMarker && await AsyncStorage.getItem(PENDING_LOCATION_REFRESH_KEY) === raw) {
    await AsyncStorage.removeItem(PENDING_LOCATION_REFRESH_KEY);
  }
}

/** Foreground/cold-start recovery: one GPS fix, one upload batch, per-group ACK. */
let recoveryFlight: Promise<void> | null = null;
export function recoverPendingLocationRefreshes(suppliedPending?: PendingLocationRefresh[]): Promise<void> {
  if (recoveryFlight) return recoveryFlight;
  recoveryFlight = recoverPendingRefreshes(suppliedPending).finally(() => { recoveryFlight = null; });
  return recoveryFlight;
}
async function recoverPendingRefreshes(suppliedPending?: PendingLocationRefresh[]): Promise<void> {
  if (AppState.currentState !== 'active') return;
  const access = await captureLocationAccess();
  if (!access) return;
  const pending = (suppliedPending ?? await listMyPendingLocationRefreshes(repairSnapshotRequest(access.groupId)).catch(() => []))
    .filter(row => row.groupId === access.groupId);
  if (pending.length === 0) return;
  if (!isLocationAccessCurrent(access)) {
    await diagnostics.write({
      event: 'location_rejected_sharing_disabled',
      source: 'location_push',
      count: pending.length,
    });
    return;
  }
  const fix = await location.getCurrentLocation(false).catch(() => null);
  if (!fix) {
    await diagnostics.write({
      event: 'refresh_request_timeout',
      source: 'location_push',
      errorCode: 'foreground_no_fix',
      count: pending.length,
    });
    return;
  }
  try {
    if (!isLocationAccessCurrent(access) || AppState.currentState !== 'active') return;
    await uploadAndAckPendingRefreshes(fix, pending, access);
    await diagnostics.write({
      event: 'refresh_request_completed',
      source: 'location_push',
      count: pending.length,
      sequence: fix.timestamp,
    });
    await diagnostics.flush().catch(() => undefined);
  } catch {
    await diagnostics.write({
      event: 'refresh_request_timeout',
      source: 'location_push',
      errorCode: 'foreground_upload_failed',
      count: pending.length,
    });
  }
}

export async function rememberPendingLocationPermission(): Promise<void> {
  await AsyncStorage.setItem(PENDING_LOCATION_PERMISSION_KEY, '1');
}

if (!TaskManager.isTaskDefined(BACKGROUND_LOCATION_REFRESH_TASK)) {
  TaskManager.defineTask<Notifications.NotificationTaskPayload>(
    BACKGROUND_LOCATION_REFRESH_TASK,
    async ({ data, error }) => {
      await diagnostics.write({
        event: 'refresh_request_received',
        success: !error,
        errorCode: error ? 'notification_task_error' : undefined,
        source: 'location_push',
      });
      if (error || AppState.currentState === 'active') return;

      const payload = parsePayload(data);
      if (!payload?.groupId || !['location_refresh', 'navigation_session'].includes(payload.category ?? '')) return;
      const access = await captureLocationAccess();
      if (!access) {
        if (access === undefined || isLocationAccessPending()) return;
        await purgeLocationOutbox();
        await diagnostics.write({
          event: 'location_rejected_sharing_disabled',
          source: 'location_push',
        });
        return;
      }

      if (access.groupId !== payload.groupId) return;
      if (payload.category === 'navigation_session') {
        await reconcileBackgroundNavigation(payload.groupId);
        return;
      }
      const pending = await listMyPendingLocationRefreshes(false).catch(() => []);
      const matching = pending.filter(row => row.groupId === payload.groupId);
      if (!matching.length || !isLocationAccessCurrent(access)) return;
      const { requestedAt } = matching[0];
      const fix = await location.getBackgroundRefreshLocation(access).catch(() => null);
      if (!fix || !matching.some(row => fix.timestamp >= Date.parse(row.requestedAt))) {
        await rememberPendingRefresh(payload.groupId, requestedAt).catch(() => undefined);
        return;
      }

      try {
        if (!isLocationAccessCurrent(access)) return;
        await uploadAndAckPendingRefreshes(fix, matching, access, false);
        await diagnostics.write({
          event: 'location_outbox_enqueued',
          source: 'refresh_request',
          sequence: fix.timestamp,
          count: matching.length || 1,
        });
        await diagnostics.write({
          event: 'refresh_request_completed',
          source: 'refresh_request',
          sent: matching.length || 1,
        });
        await AsyncStorage.removeItem(PENDING_LOCATION_REFRESH_KEY);
        await diagnostics.flush().catch(() => undefined);
      } catch {
        await diagnostics.write({
          event: 'refresh_request_timeout',
          source: 'refresh_request',
          errorCode: 'refresh_failed',
        });
        await rememberPendingRefresh(payload.groupId, requestedAt).catch(() => undefined);
      }
    },
  );
}

void Notifications.registerTaskAsync(BACKGROUND_LOCATION_REFRESH_TASK).catch(
  () => undefined,
);

export async function consumePendingLocationRefresh(
  groupId?: string | null,
): Promise<string | null> {
  const raw = await AsyncStorage.getItem(PENDING_LOCATION_REFRESH_KEY);
  if (!raw) return null;
  const value = parseStoredJsonWith(raw, parsePendingRefreshMarker);
  if (!value) {
    await AsyncStorage.removeItem(PENDING_LOCATION_REFRESH_KEY);
    return null;
  }
  if (!value.groupId || (groupId && value.groupId !== groupId)) return null;
  await AsyncStorage.removeItem(PENDING_LOCATION_REFRESH_KEY);
  return value.groupId;
}

export async function consumePendingLocationPermission(): Promise<boolean> {
  const pending = await AsyncStorage.getItem(PENDING_LOCATION_PERMISSION_KEY);
  if (!pending) return false;
  await AsyncStorage.removeItem(PENDING_LOCATION_PERMISSION_KEY);
  return true;
}
