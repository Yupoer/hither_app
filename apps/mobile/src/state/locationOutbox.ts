import { currentSyncTimingScale } from './syncTiming';
import { AppState } from 'react-native';
import { requireUserId } from '../api/services/_helpers';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import type { SQLiteDatabase } from 'expo-sqlite';
import {
  ingestLocationBatch,
  type LocationBatchResult,
  type PendingLocationRefresh,
} from '../api/services/LocationService';
import { isDemoGroup } from '../api/demo';
import type { BackgroundBeat, BackgroundBeatReply } from '../api/services/GroupSyncService';
import type { Coordinates } from '../types';
import type { TrackingMode } from '../utils/locationPolicy';
import { createSingleFlightFlush } from '../utils/locationOutboxFlush';
import { normalizeLocationSequence } from '../utils/locationSequence';
import { getHitherDatabase } from './hitherDatabase';
import { captureLocationAccess, isLocationAccessCurrent, isLocationAccessPending } from './locationPrivacy';
import { keepReadableRows, parseStoredJson } from '../utils/storedJson';

export const LOCATION_OUTBOX_KEY = '@hither/location-outbox';
const TTL_MS = 24 * 60 * 60 * 1_000;
const MAX_BATCH = 50;
const MAX_BACKOFF_MS = 60_000;

export interface LocationFlushResult {
  sent: number;
  acceptedIds?: string[];
  pendingRefreshes?: PendingLocationRefresh[];
  /** The beat's reply; null when the server ran the plain exchange. */
  beat?: BackgroundBeatReply | null;
  nextRetryAt?: number;
  discarded: number;
  remaining: number;
  retryScheduled: number;
}

export type UploadTrackingMode = Exclude<TrackingMode, 'hidden'>;
export type LocationUploadSource =
  | 'foreground'
  | 'background_task'
  | 'refresh_request'
  | 'location_push';

export interface LocationUploadEvent {
  actorId?: string;
  id: string;
  groupId: string;
  navigationSessionId: string | null;
  capturedAt: number;
  coords: Coordinates & {
    accuracy?: number | null;
    speed?: number | null;
    course?: number | null;
  };
  trackingMode: UploadTrackingMode;
  source: LocationUploadSource;
  sequence: number;
}

export interface LocationOutboxEntry extends LocationUploadEvent {
  attempts: number;
  nextAttemptAt: number;
  expiresAt: number;
}

export interface LocationOutboxDatabase {
  initialize(): Promise<void>;
  insert(entry: LocationOutboxEntry): Promise<void>;
  removeExpired(now: number): Promise<void>;
  getDue(now: number, limit: number): Promise<LocationOutboxEntry[]>;
  resolveBatch(
    acceptedIds: string[],
    failed: Array<Pick<LocationOutboxEntry, 'id' | 'attempts' | 'nextAttemptAt'>>,
  ): Promise<void>;
  count(groupId?: string, actorId?: string): Promise<number>;
  nextDue?(groupId?: string, actorId?: string): Promise<number | null>;
  purge(): Promise<void>;
}

interface LegacyStorage {
  getItem(key: string): Promise<string | null>;
  removeItem(key: string): Promise<void>;
}

interface LegacyEntry {
  id?: string;
  groupId?: string;
  coordinates?: Coordinates;
  capturedAt?: number;
  attempts?: number;
  nextAttemptAt?: number;
  expiresAt?: number;
}

interface LegacyEnqueueInput {
  actorId?: string;
  id?: string;
  groupId: string;
  navigationSessionId?: string | null;
  coordinates: Coordinates & Partial<Pick<LocationUploadEvent['coords'], 'accuracy' | 'speed' | 'course'>>;
  capturedAt?: number;
  trackingMode?: UploadTrackingMode;
  source?: LocationUploadSource;
  sequence?: number;
}

type LocationOutboxUploader = (
  events: LocationUploadEvent[],
) => Promise<LocationBatchResult>;

interface LocationOutboxRow {
  id: string;
  group_id: string;
  navigation_session_id: string | null;
  captured_at: number;
  payload: string;
  sequence: number;
  attempts: number;
  next_attempt_at: number;
  expires_at: number;
}

function payloadOf(entry: LocationOutboxEntry): string {
  return JSON.stringify({
    actorId: entry.actorId,
    coords: entry.coords,
    trackingMode: entry.trackingMode,
    source: entry.source,
  });
}

function eventOf(entry: LocationOutboxEntry): LocationUploadEvent {
  const { attempts: _attempts, nextAttemptAt: _next, expiresAt: _expires, ...event } = entry;
  return { ...event, sequence: normalizeLocationSequence(event.sequence) };
}

function rowToEntry(row: LocationOutboxRow): LocationOutboxEntry | null {
  const stored = parseStoredJson(row.payload);
  if (stored === undefined) return null;
  const payload = stored as Pick<
    LocationUploadEvent,
    'actorId' | 'coords' | 'trackingMode' | 'source'
  >;
  return {
    id: row.id,
    groupId: row.group_id,
    navigationSessionId: row.navigation_session_id,
    capturedAt: row.captured_at,
    sequence: row.sequence,
    attempts: row.attempts,
    nextAttemptAt: row.next_attempt_at,
    expiresAt: row.expires_at,
    ...payload,
  };
}

export class SQLiteLocationOutboxDatabase implements LocationOutboxDatabase {
  constructor(private readonly openDatabase: () => Promise<SQLiteDatabase> = getHitherDatabase) {}

  async initialize(): Promise<void> {
    await this.openDatabase();
  }

  async insert(entry: LocationOutboxEntry): Promise<void> {
    const database = await this.openDatabase();
    await database.runAsync(
      `INSERT OR IGNORE INTO location_outbox
       (id, group_id, navigation_session_id, captured_at, payload, sequence,
        attempts, next_attempt_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      entry.id,
      entry.groupId,
      entry.navigationSessionId,
      entry.capturedAt,
      payloadOf(entry),
      entry.sequence,
      entry.attempts,
      entry.nextAttemptAt,
      entry.expiresAt,
    );
  }

  async removeExpired(now: number): Promise<void> {
    const database = await this.openDatabase();
    await database.runAsync('DELETE FROM location_outbox WHERE expires_at <= ?', now);
  }

  async getDue(now: number, limit: number): Promise<LocationOutboxEntry[]> {
    const database = await this.openDatabase();
    const rows = await database.getAllAsync<LocationOutboxRow>(
      `SELECT * FROM location_outbox
       WHERE next_attempt_at <= ?
       ORDER BY captured_at DESC, sequence DESC
       LIMIT ?`,
      now,
      limit,
    );
    return keepReadableRows(rows, rowToEntry, id => database.runAsync('DELETE FROM location_outbox WHERE id = ?', id));
  }

  async resolveBatch(
    acceptedIds: string[],
    failed: Array<Pick<LocationOutboxEntry, 'id' | 'attempts' | 'nextAttemptAt'>>,
  ): Promise<void> {
    const database = await this.openDatabase();
    await database.withTransactionAsync(async () => {
      for (const id of acceptedIds) {
        await database.runAsync('DELETE FROM location_outbox WHERE id = ?', id);
      }
      for (const entry of failed) {
        await database.runAsync(
          `UPDATE location_outbox
           SET attempts = ?, next_attempt_at = ?
           WHERE id = ?`,
          entry.attempts,
          entry.nextAttemptAt,
          entry.id,
        );
      }
    });
  }

  async count(groupId?: string, actorId?: string): Promise<number> {
    const database = await this.openDatabase();
    const row = await database.getFirstAsync<{ count: number }>(
      groupId ? "SELECT COUNT(*) AS count FROM location_outbox WHERE group_id = ? AND json_extract(payload, '$.actorId') = ?"
        : 'SELECT COUNT(*) AS count FROM location_outbox',
      ...(groupId ? [groupId, actorId ?? null] : []),
    );
    return row?.count ?? 0;
  }

  async nextDue(groupId?: string, actorId?: string): Promise<number | null> {
    const db = await this.openDatabase();
    const row = await db.getFirstAsync<{ due: number | null }>(groupId
      ? "SELECT MIN(next_attempt_at) AS due FROM location_outbox WHERE group_id = ? AND json_extract(payload, '$.actorId') = ?"
      : 'SELECT MIN(next_attempt_at) AS due FROM location_outbox', ...(groupId ? [groupId, actorId ?? null] : []));
    return row?.due ?? null;
  }

  async purge(): Promise<void> {
    const database = await this.openDatabase();
    await database.runAsync('DELETE FROM location_outbox');
  }
}

function isFiniteCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function normalizeInput(
  input: LocationUploadEvent | LegacyEnqueueInput,
  now: number,
): LocationUploadEvent {
  if ('coords' in input) return { ...input, sequence: normalizeLocationSequence(input.sequence) };
  const capturedAt = input.capturedAt ?? now;
  return {
    actorId: input.actorId,
    id: input.id ?? Crypto.randomUUID(),
    groupId: input.groupId,
    navigationSessionId: input.navigationSessionId ?? null,
    capturedAt,
    coords: {
      latitude: input.coordinates.latitude,
      longitude: input.coordinates.longitude,
      ...(input.coordinates.accuracy != null && Number.isFinite(input.coordinates.accuracy)
        ? { accuracy: input.coordinates.accuracy }
        : {}),
      speed: input.coordinates.speed,
      course: input.coordinates.course,
    },
    trackingMode: input.trackingMode ?? 'foreground',
    source: input.source ?? 'foreground',
    sequence: normalizeLocationSequence(input.sequence ?? capturedAt),
  };
}

function legacyToEvent(value: unknown): LocationUploadEvent | null {
  if (!value || typeof value !== 'object') return null;
  const entry = value as LegacyEntry;
  if (
    typeof entry.groupId !== 'string' ||
    !isFiniteCoordinate(entry.coordinates?.latitude) ||
    !isFiniteCoordinate(entry.coordinates?.longitude) ||
    !isFiniteCoordinate(entry.capturedAt) ||
    entry.capturedAt < 0 || !Number.isSafeInteger(Math.trunc(entry.capturedAt))
  ) return null;
  return {
    id: isUuid(entry.id) ? entry.id : Crypto.randomUUID(),
    groupId: entry.groupId,
    navigationSessionId: null,
    capturedAt: entry.capturedAt,
    coords: { ...entry.coordinates },
    trackingMode: 'foreground',
    source: 'foreground',
    sequence: normalizeLocationSequence(entry.capturedAt),
  };
}

export function createLocationOutbox(
  database: LocationOutboxDatabase,
  upload: LocationOutboxUploader,
  now: () => number = Date.now,
  legacyStorage?: LegacyStorage,
  timingScale: () => number = () => 1,
) {
  let serial = Promise.resolve();
  let flushes = Promise.resolve();
  let initialization: Promise<void> | null = null;

  const runSerial = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = serial.then(operation, operation);
    serial = next.then(() => undefined, () => undefined);
    return next;
  };

  const runFlushSerial = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = flushes.then(operation, operation);
    flushes = next.then(() => undefined, () => undefined);
    return next;
  };

  const initialize = (): Promise<void> => {
    if (!initialization) {
      initialization = (async () => {
        await database.initialize();
        if (!legacyStorage) return;
        const raw = await legacyStorage.getItem(LOCATION_OUTBOX_KEY);
        if (raw) {
          try {
            const parsed: unknown = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              for (const value of parsed) {
                const event = legacyToEvent(value);
                if (!event || event.capturedAt + TTL_MS <= now()) continue;
                await database.insert({
                  ...event,
                  attempts: 0,
                  nextAttemptAt: now(),
                  expiresAt: event.capturedAt + TTL_MS,
                });
              }
            }
          } finally {
            await legacyStorage.removeItem(LOCATION_OUTBOX_KEY);
          }
        }
      })().catch((error) => {
        initialization = null;
        throw error;
      });
    }
    return initialization;
  };

  const runFlush = (maxEntries: number, uploader = upload, groupId?: string, actorId?: string): Promise<LocationFlushResult> =>
    runFlushSerial(async () => {
      const batch = await runSerial<{ idle: LocationFlushResult } | { current: number; due: LocationOutboxEntry[] }>(async () => {
        await initialize();
        const current = now();
        await database.removeExpired(current);
        const candidates = await database.getDue(current, groupId ? Number.MAX_SAFE_INTEGER : Math.max(0, maxEntries));
        const due = groupId ? candidates.filter(event => event.groupId === groupId && event.actorId === actorId)
          .sort((a, b) => b.capturedAt - a.capturedAt || b.sequence - a.sequence)
          .slice(0, Math.max(0, maxEntries)) : candidates;
        if (due.length === 0 && !groupId) {
          return {
            idle: {
              sent: 0,
              discarded: 0,
              remaining: await database.count(),
              retryScheduled: 0,
              ...(database.nextDue ? { nextRetryAt: await database.nextDue() ?? undefined } : {}),
            },
          };
        }
        return { current, due };
      });
      if ('idle' in batch) return batch.idle;
      const { current, due } = batch;

      let threw = false;
      let result: LocationBatchResult;
      try {
        result = await uploader(due.map(eventOf));
      } catch {
        threw = true;
        result = { acceptedIds: [], rejected: [] };
      }

      const dueIds = new Set(due.map((entry) => entry.id));
      const accepted = new Set(
        result.acceptedIds.filter((id) => dueIds.has(id)),
      );
      // Permanent rejects from server are discarded (not retried unboundedly).
      const discarded = new Set(
        threw
          ? []
          : result.rejected
              .filter(item => !['retryable', 'request_timeout'].includes(item.reason))
              .map((item) => item.id)
              .filter((id) => dueIds.has(id)),
      );
      const resolvedIds = [...accepted, ...discarded];
      const failed = due
        .filter((entry) => !accepted.has(entry.id) && !discarded.has(entry.id)
          && !result.notSubmittedIds?.includes(entry.id))
        .map((entry) => {
          const attempts = entry.attempts + 1;
          // Bounded exponential backoff (cap MAX_BACKOFF_MS).
          return {
            id: entry.id,
            attempts,
            nextAttemptAt: current + Math.min(MAX_BACKOFF_MS, 2 ** attempts * 1_000) * timingScale(),
          };
        });
      // Rows purged or replaced during the upload no longer match these ids.
      return runSerial(async () => {
        await database.resolveBatch(resolvedIds, failed);
        return {
          sent: accepted.size,
          acceptedIds: [...accepted],
          ...(database.nextDue ? { nextRetryAt: await database.nextDue(groupId, actorId) ?? undefined } : {}),
          discarded: discarded.size,
          remaining: await database.count(groupId, actorId),
          retryScheduled: failed.length,
        };
      });
    });

  /** Captured for the in-flight single-flight work item (product uses MAX_BATCH). */
  let flushMaxEntries = MAX_BATCH;
  const singleFlight = createSingleFlightFlush(() => runFlush(flushMaxEntries));

  return {
    initialize,

    enqueue(input: LocationUploadEvent | LegacyEnqueueInput): Promise<void> {
      return runSerial(async () => {
        await initialize();
        const current = now();
        const event = normalizeInput(input, current);
        await database.insert({
          ...event,
          attempts: 0,
          nextAttemptAt: current,
          expiresAt: event.capturedAt + TTL_MS,
        });
      });
    },

    flush(maxEntries = MAX_BATCH): Promise<LocationFlushResult> {
      // FG / BG / heartbeat / manual share one in-flight flush (Ticket 10).
      flushMaxEntries = maxEntries;
      return singleFlight.flush();
    },

    exchange(groupId: string, actorId: string, uploader: LocationOutboxUploader, maxEntries = MAX_BATCH): Promise<LocationFlushResult> {
      return runFlush(Math.min(MAX_BATCH, maxEntries), uploader, groupId, actorId);
    },

    count(): Promise<number> {
      return runSerial(async () => { await initialize(); return database.count(); });
    },

    pruneExpired(): Promise<void> {
      return runSerial(async () => {
        await initialize();
        await database.removeExpired(now());
      });
    },

    async purge(): Promise<void> {
      const uploadsInFlight = flushes;
      await runSerial(async () => {
        await initialize();
        await database.purge();
      });
      // Callers send sharing-off or sign-out right after purging; no earlier upload may land after that.
      await uploadsInFlight;
    },
  };
}

let retryTimer: ReturnType<typeof setTimeout> | undefined;

const outbox = createLocationOutbox(
  new SQLiteLocationOutboxDatabase(),
  async events => {
    // Pre-upgrade durable rows have no provable owner. Never relabel them as
    // the currently signed-in account; a new sensor sample will replace them.
    const result = await ingestLocationBatch(events.filter(event => Boolean(event.actorId)));
    return { ...result, rejected: [...result.rejected,
      ...events.filter(event => !event.actorId).map(event => ({ id: event.id, reason: 'actor_unknown' }))] };
  },
  Date.now,
  AsyncStorage,
  currentSyncTimingScale,
);

export async function enqueueLocationOutbox(
  input: LocationUploadEvent | LegacyEnqueueInput,
): Promise<void> {
  const access = await captureLocationAccess(input.groupId);
  if (!access) return;
  const actorId = await requireUserId();
  if (!isLocationAccessCurrent(access)) return;
  await outbox.enqueue({ ...input, actorId });
  if (!isLocationAccessCurrent(access)) await outbox.purge();
}

export async function flushLocationOutbox(
  maxEntries = MAX_BATCH,
  includeSnapshot?: false,
  beat?: BackgroundBeat,
): Promise<LocationFlushResult> {
  await outbox.pruneExpired();
  const access = await captureLocationAccess();
  if (access === null) {
    if (!isLocationAccessPending()) await outbox.purge();
    return { sent: 0, discarded: 0, remaining: await outbox.count(), retryScheduled: 0 };
  }
  const result: LocationFlushResult = access
    ? isDemoGroup(access.groupId)
      ? await outbox.flush(maxEntries)
      : await (await import('./groupSync')).syncGroup({ groupId: access.groupId, maxLocationEntries: maxEntries, includeSnapshot, beat })
        .then(result => ({ ...result.location, pendingRefreshes: result.pendingRefreshes, beat: result.beat }))
    : { sent: 0, discarded: 0, remaining: await outbox.count(), retryScheduled: 0 };
  scheduleLocationOutboxRetry(result);
  return result;
}

function scheduleLocationOutboxRetry(result: LocationFlushResult): void {
  clearTimeout(retryTimer);
  if (result.remaining > 0 && AppState.currentState === 'active') {
    retryTimer = setTimeout(() => {
      if (AppState.currentState === 'active') void flushLocationOutbox().catch(() => undefined);
    }, Math.max(1_000, (result.nextRetryAt ?? Date.now() + 2_000) - Date.now()));
  }
}

export async function exchangeLocationOutbox(groupId: string, actorId: string,
  uploader: LocationOutboxUploader, maxEntries = MAX_BATCH): Promise<LocationFlushResult> {
  const access = await captureLocationAccess(groupId);
  if (!access) {
    await uploader([]);
    return { sent: 0, discarded: 0, remaining: await outbox.count(), retryScheduled: 0 };
  }
  const result = await outbox.exchange(groupId, actorId, async events => {
    if (!isLocationAccessCurrent(access)) throw new Error('location_access_changed');
    const result = await uploader(events);
    if (!isLocationAccessCurrent(access)) throw new Error('location_access_changed');
    if (await requireUserId() !== actorId) throw new Error('account_changed');
    return result;
  }, maxEntries);
  scheduleLocationOutboxRetry(result);
  return result;
}

export function purgeLocationOutbox(): Promise<void> {
  clearTimeout(retryTimer);
  return outbox.purge();
}
