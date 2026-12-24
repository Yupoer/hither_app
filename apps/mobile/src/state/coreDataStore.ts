/**
 * OTA-04 local-first core data store.
 *
 * SQLite is the device read/write source for group snapshot, itinerary,
 * active gathering state, and personal navigation responses.
 *
 * Write helpers that participate in the operation outbox MUST use
 * `write*` (runAsync only) inside a single exclusive transaction —
 * never nest `withTransaction*`.
 */

import { Platform } from 'react-native';
import type { SQLiteDatabase } from 'expo-sqlite';
import type { GroupState } from '../types';
import type {
  ActiveGatheringState,
  CoreGroupSnapshot,
  CoreOperation,
  CoreSnapshotSource,
  NavigationAnnouncementResponse,
  NavigationAnnouncementResponseKind,
} from '../types/coreData';
import {
  deriveActiveGatheringFromGroupState,
  groupStateFromSnapshotParts,
  isGatheringStopClosed,
} from '../utils/activeGatheringState';
import { getHitherDatabase } from './hitherDatabase';
import { projectOperationGroupState } from './coreOperationProjection';
import { parseStoredJson } from '../utils/storedJson';

/** Minimal executor so exclusive txn and plain DB share the same write path. */
export interface CoreSqlExecutor {
  runAsync(source: string, ...params: unknown[]): Promise<unknown>;
  getFirstAsync<T>(source: string, ...params: unknown[]): Promise<T | null>;
}

export interface CoreDataDatabase {
  initialize(): Promise<void>;
  getSnapshot(groupId: string): Promise<CoreGroupSnapshot | null>;
  /** Read using an executor already inside the caller's transaction. */
  readSnapshotInTransaction(
    exec: CoreSqlExecutor,
    groupId: string,
  ): Promise<CoreGroupSnapshot | null>;
  putSnapshot(snapshot: CoreGroupSnapshot): Promise<void>;
  /** Raw snapshot write for a local projection inside the caller's transaction. */
  writeSnapshot(exec: CoreSqlExecutor, snapshot: CoreGroupSnapshot): Promise<void>;
  deleteSnapshot(groupId: string): Promise<void>;
  findSnapshotGroupForDestination(destinationId: string): Promise<string | null>;
  writeDestinationAlias(
    exec: CoreSqlExecutor,
    groupId: string,
    localDestinationId: string,
    canonicalDestinationId: string,
    createdAt?: number,
  ): Promise<void>;
  getDestinationAlias?(groupId: string, localDestinationId: string): Promise<string | null>;
  getActiveGathering(groupId: string): Promise<ActiveGatheringState | null>;
  /** Opens its own exclusive transaction. Defaults to optimistic snapshot patch. */
  putActiveGathering(
    state: ActiveGatheringState,
    options?: WriteActiveGatheringOptions,
  ): Promise<void>;
  /**
   * Raw write — caller must already be inside withExclusiveTransaction.
   * Use `patchSnapshot: 'none'` after a remote putSnapshot so source stays remote.
   */
  writeActiveGathering(
    exec: CoreSqlExecutor,
    state: ActiveGatheringState,
    updatedAt?: number,
    options?: WriteActiveGatheringOptions,
  ): Promise<void>;
  getNavigationResponse(
    sessionId: string,
    userId: string,
  ): Promise<NavigationAnnouncementResponse | null>;
  putNavigationResponse(response: NavigationAnnouncementResponse): Promise<void>;
  writeNavigationResponse(
    exec: CoreSqlExecutor,
    response: NavigationAnnouncementResponse,
  ): Promise<void>;
  listNavigationResponsesForSession(
    sessionId: string,
  ): Promise<NavigationAnnouncementResponse[]>;
  /**
   * Single exclusive write transaction. Prefer over nested withTransactionAsync.
   * Falls back to non-exclusive on web.
   */
  withExclusiveTransaction<T>(
    work: (exec: CoreSqlExecutor) => Promise<T>,
  ): Promise<T>;
  /** True when this group has optimistic local state that must not be clobbered. */
  hasLocalOptimisticGathering?(groupId: string): Promise<boolean>;
}

/**
 * One in-process writer gate shared by the snapshot store and operation
 * outbox. SQLite's exclusive transaction is the durable boundary; this gate
 * prevents a store callback and an outbox callback from deciding pending state
 * on opposite sides of that boundary.
 */
let coreDataWriteSerial = Promise.resolve();

export function runCoreDataWriteLock<T>(work: () => Promise<T>): Promise<T> {
  const next = coreDataWriteSerial.then(work, work);
  coreDataWriteSerial = next.then(() => undefined, () => undefined);
  return next;
}

interface SnapshotRow {
  group_id: string;
  payload: string;
  entity_version: number;
  synced_at: number;
  updated_at: number;
  source: string;
}

interface GatheringRow {
  group_id: string;
  journey_phase: string;
  active_destination_id: string | null;
  point_statuses: string;
  phase_changed_at: number;
  entity_version: number;
  updated_at: number;
}

interface NavResponseRow {
  session_id: string;
  user_id: string;
  group_id: string;
  response: string | null;
  entity_version: number;
  updated_at: number;
}

export function snapshotPayloadOf(snapshot: CoreGroupSnapshot): string {
  return JSON.stringify({
    ownerActorId: snapshot.ownerActorId,
    projectedDestinationOperationIds: snapshot.projectedDestinationOperationIds,
    group: snapshot.group,
    destinations: snapshot.destinations,
    dailyAccommodations: snapshot.dailyAccommodations,
    members: snapshot.members ?? [],
    subgroups: snapshot.subgroups ?? [],
    activeGathering: snapshot.activeGathering,
    itineraryVersion: snapshot.itineraryVersion ?? 0,
  });
}

/** A snapshot is a cache of server state; an unreadable one is treated as absent and the next sync rewrites it. */
function rowToSnapshot(row: SnapshotRow): CoreGroupSnapshot | null {
  const stored = parseStoredJson(row.payload);
  if (stored === undefined) return null;
  const payload = stored as {
    ownerActorId?: string;
    projectedDestinationOperationIds?: CoreGroupSnapshot['projectedDestinationOperationIds'];
    group: CoreGroupSnapshot['group'];
    destinations: CoreGroupSnapshot['destinations'];
    dailyAccommodations?: CoreGroupSnapshot['dailyAccommodations'];
    members?: CoreGroupSnapshot['members'];
    subgroups?: CoreGroupSnapshot['subgroups'];
    activeGathering: ActiveGatheringState;
    itineraryVersion?: number;
  };
  return {
    groupId: row.group_id,
    ...(payload.ownerActorId ? { ownerActorId: payload.ownerActorId } : {}),
    projectedDestinationOperationIds: payload.projectedDestinationOperationIds,
    group: payload.group,
    destinations: payload.destinations,
    ...(payload.dailyAccommodations ? { dailyAccommodations: payload.dailyAccommodations } : {}),
    members: payload.members,
    subgroups: payload.subgroups,
    activeGathering: payload.activeGathering,
    itineraryVersion: payload.itineraryVersion ?? 0,
    entityVersion: row.entity_version,
    syncedAt: row.synced_at,
    updatedAt: row.updated_at,
    source: row.source as CoreSnapshotSource,
  };
}

function rowToGathering(row: GatheringRow): ActiveGatheringState | null {
  const pointStatuses = parseStoredJson(row.point_statuses);
  if (pointStatuses === undefined) return null;
  return {
    groupId: row.group_id,
    journeyPhase: row.journey_phase as ActiveGatheringState['journeyPhase'],
    activeDestinationId: row.active_destination_id,
    pointStatuses: pointStatuses as ActiveGatheringState['pointStatuses'],
    phaseChangedAt: row.phase_changed_at,
    entityVersion: row.entity_version,
  };
}

function rowToNavResponse(row: NavResponseRow): NavigationAnnouncementResponse {
  return {
    sessionId: row.session_id,
    userId: row.user_id,
    groupId: row.group_id,
    response: (row.response as NavigationAnnouncementResponseKind | null) ?? null,
    entityVersion: row.entity_version,
    updatedAt: row.updated_at,
  };
}

/**
 * How to patch core_snapshots when writing gathering.
 * - optimistic: outbox local mutation (sets source local_optimistic)
 * - remote: authoritative server writeback (sets source remote)
 * - keep: update payload/version but preserve existing source
 * - none: gathering table only (remote putSnapshot already wrote snapshot row)
 */
export type SnapshotPatchMode = 'optimistic' | 'remote' | 'keep' | 'none';

export interface WriteActiveGatheringOptions {
  patchSnapshot?: SnapshotPatchMode;
  /** Binds an optimistic snapshot to the actor who created the draft. */
  ownerActorId?: string;
}

type SnapshotActorGuard = () => Promise<string | null>;
let snapshotActorGuard: SnapshotActorGuard | undefined;

export function setCoreSnapshotActorGuard(guard: SnapshotActorGuard | undefined): void {
  snapshotActorGuard = guard;
}

/** Gathering table only — never touches core_snapshots.source. */
async function writeGatheringTableOnly(
  exec: CoreSqlExecutor,
  state: ActiveGatheringState,
  updatedAt: number,
): Promise<void> {
  await exec.runAsync(
    `INSERT INTO core_active_gathering
       (group_id, journey_phase, active_destination_id, point_statuses,
        phase_changed_at, entity_version, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(group_id) DO UPDATE SET
       journey_phase = excluded.journey_phase,
       active_destination_id = excluded.active_destination_id,
       point_statuses = excluded.point_statuses,
       phase_changed_at = excluded.phase_changed_at,
       entity_version = excluded.entity_version,
       updated_at = excluded.updated_at`,
    state.groupId,
    state.journeyPhase,
    state.activeDestinationId,
    JSON.stringify(state.pointStatuses),
    state.phaseChangedAt,
    state.entityVersion,
    updatedAt,
  );
}

/**
 * Write gathering + optional snapshot patch.
 * Remote saves must use patchSnapshot: 'none' after writing the snapshot row.
 */
async function writeGatheringRows(
  exec: CoreSqlExecutor,
  state: ActiveGatheringState,
  updatedAt: number,
  options: WriteActiveGatheringOptions = {},
): Promise<void> {
  const patchMode = options.patchSnapshot ?? 'optimistic';
  await writeGatheringTableOnly(exec, state, updatedAt);

  if (patchMode === 'none') return;

  const snap = await exec.getFirstAsync<SnapshotRow>(
    'SELECT * FROM core_snapshots WHERE group_id = ?',
    state.groupId,
  );
  const existing = snap ? rowToSnapshot(snap) : null;
  if (!existing) return;

  const nextSource: CoreSnapshotSource =
    patchMode === 'optimistic'
      ? 'local_optimistic'
      : patchMode === 'remote'
        ? 'remote'
        : existing.source;

  const next: CoreGroupSnapshot = {
    ...existing,
    activeGathering: state,
    entityVersion: Math.max(existing.entityVersion, state.entityVersion),
    updatedAt,
    source: nextSource,
    ...(patchMode === 'remote'
      ? { ownerActorId: undefined }
      : options.ownerActorId
        ? { ownerActorId: options.ownerActorId }
        : {}),
  };
  await exec.runAsync(
    `UPDATE core_snapshots
     SET payload = ?, entity_version = ?, updated_at = ?, source = ?
     WHERE group_id = ?`,
    snapshotPayloadOf(next),
    next.entityVersion,
    next.updatedAt,
    next.source,
    next.groupId,
  );
}

export class MemoryCoreDataDatabase implements CoreDataDatabase {
  snapshots = new Map<string, CoreGroupSnapshot>();
  gatherings = new Map<string, ActiveGatheringState>();
  navResponses = new Map<string, NavigationAnnouncementResponse>();
  destinationAliases = new Map<string, string>();

  /** Test seam: shared journal for multi-store atomicity tests. */
  private journal: {
    snapshots: Map<string, CoreGroupSnapshot>;
    gatherings: Map<string, ActiveGatheringState>;
    navResponses: Map<string, NavigationAnnouncementResponse>;
    destinationAliases: Map<string, string>;
  } | null = null;

  /** Optional linked outbox memory map for atomic multi-resource tx tests. */
  linkedOutbox: {
    operations: Map<string, unknown>;
    sequences: Map<string, number>;
    snapshot: Map<string, unknown> | null;
    sequenceSnapshot: Map<string, number> | null;
  } | null = null;

  private key(sessionId: string, userId: string): string {
    return `${sessionId}::${userId}`;
  }

  async initialize(): Promise<void> {}

  async getSnapshot(groupId: string): Promise<CoreGroupSnapshot | null> {
    return this.snapshots.get(groupId) ?? null;
  }

  async readSnapshotInTransaction(
    _exec: CoreSqlExecutor,
    groupId: string,
  ): Promise<CoreGroupSnapshot | null> {
    return this.getSnapshot(groupId);
  }

  async putSnapshot(snapshot: CoreGroupSnapshot): Promise<void> {
    this.snapshots.set(snapshot.groupId, snapshot);
    this.gatherings.set(snapshot.groupId, snapshot.activeGathering);
  }

  async writeSnapshot(_exec: CoreSqlExecutor, snapshot: CoreGroupSnapshot): Promise<void> {
    await this.putSnapshot(snapshot);
  }

  async deleteSnapshot(groupId: string): Promise<void> {
    this.snapshots.delete(groupId);
    this.gatherings.delete(groupId);
  }

  async findSnapshotGroupForDestination(destinationId: string): Promise<string | null> {
    for (const snapshot of this.snapshots.values()) {
      if (snapshot.destinations.some((destination) => destination.id === destinationId)) {
        return snapshot.groupId;
      }
    }
    return null;
  }

  async getDestinationAlias(groupId: string, localDestinationId: string): Promise<string | null> {
    return this.destinationAliases.get(`${groupId}:${localDestinationId}`) ?? null;
  }

  async writeDestinationAlias(
    _exec: CoreSqlExecutor,
    groupId: string,
    localDestinationId: string,
    canonicalDestinationId: string,
  ): Promise<void> {
    this.destinationAliases.set(`${groupId}:${localDestinationId}`, canonicalDestinationId);
  }

  async getActiveGathering(groupId: string): Promise<ActiveGatheringState | null> {
    return this.gatherings.get(groupId) ?? null;
  }

  async writeActiveGathering(
    _exec: CoreSqlExecutor,
    state: ActiveGatheringState,
    updatedAt = Date.now(),
    options: WriteActiveGatheringOptions = {},
  ): Promise<void> {
    const patchMode = options.patchSnapshot ?? 'optimistic';
    this.gatherings.set(state.groupId, state);
    if (patchMode === 'none') return;

    const existing = this.snapshots.get(state.groupId);
    if (!existing) return;

    const nextSource: CoreSnapshotSource =
      patchMode === 'optimistic'
        ? 'local_optimistic'
        : patchMode === 'remote'
          ? 'remote'
          : existing.source;

    this.snapshots.set(state.groupId, {
      ...existing,
      activeGathering: state,
      entityVersion: Math.max(existing.entityVersion, state.entityVersion),
      updatedAt: Math.max(existing.updatedAt, updatedAt, state.phaseChangedAt),
      source: nextSource,
      ...(patchMode === 'remote'
        ? { ownerActorId: undefined }
        : options.ownerActorId
          ? { ownerActorId: options.ownerActorId }
          : {}),
    });
  }

  async putActiveGathering(
    state: ActiveGatheringState,
    options: WriteActiveGatheringOptions = {},
  ): Promise<void> {
    await this.withExclusiveTransaction(async (exec) => {
      await this.writeActiveGathering(exec, state, Date.now(), options);
    });
  }

  async getNavigationResponse(
    sessionId: string,
    userId: string,
  ): Promise<NavigationAnnouncementResponse | null> {
    return this.navResponses.get(this.key(sessionId, userId)) ?? null;
  }

  async writeNavigationResponse(
    _exec: CoreSqlExecutor,
    response: NavigationAnnouncementResponse,
  ): Promise<void> {
    this.navResponses.set(this.key(response.sessionId, response.userId), response);
  }

  async putNavigationResponse(response: NavigationAnnouncementResponse): Promise<void> {
    await this.withExclusiveTransaction(async (exec) => {
      await this.writeNavigationResponse(exec, response);
    });
  }

  async listNavigationResponsesForSession(
    sessionId: string,
  ): Promise<NavigationAnnouncementResponse[]> {
    return [...this.navResponses.values()].filter((r) => r.sessionId === sessionId);
  }

  async hasLocalOptimisticGathering(groupId: string): Promise<boolean> {
    return this.snapshots.get(groupId)?.source === 'local_optimistic';
  }

  async withExclusiveTransaction<T>(
    work: (exec: CoreSqlExecutor) => Promise<T>,
  ): Promise<T> {
    // Snapshot for rollback (proves atomicity in unit tests).
    this.journal = {
      snapshots: new Map(this.snapshots),
      gatherings: new Map(this.gatherings),
      navResponses: new Map(this.navResponses),
      destinationAliases: new Map(this.destinationAliases),
    };
    if (this.linkedOutbox) {
      this.linkedOutbox.snapshot = new Map(this.linkedOutbox.operations);
      this.linkedOutbox.sequenceSnapshot = new Map(this.linkedOutbox.sequences);
    }
    const exec: CoreSqlExecutor = {
      runAsync: async () => undefined,
      getFirstAsync: async () => null,
    };
    try {
      const result = await work(exec);
      this.journal = null;
      if (this.linkedOutbox) {
        this.linkedOutbox.snapshot = null;
        this.linkedOutbox.sequenceSnapshot = null;
      }
      return result;
    } catch (error) {
      if (this.journal) {
        this.snapshots = this.journal.snapshots;
        this.gatherings = this.journal.gatherings;
        this.navResponses = this.journal.navResponses;
        this.destinationAliases = this.journal.destinationAliases;
        this.journal = null;
      }
      if (this.linkedOutbox?.snapshot) {
        this.linkedOutbox.operations.clear();
        for (const [k, v] of this.linkedOutbox.snapshot) {
          this.linkedOutbox.operations.set(k, v);
        }
        this.linkedOutbox.snapshot = null;
      }
      if (this.linkedOutbox?.sequenceSnapshot) {
        this.linkedOutbox.sequences.clear();
        for (const [k, v] of this.linkedOutbox.sequenceSnapshot) {
          this.linkedOutbox.sequences.set(k, v);
        }
        this.linkedOutbox.sequenceSnapshot = null;
      }
      throw error;
    }
  }
}

export class SQLiteCoreDataDatabase implements CoreDataDatabase {
  constructor(
    private readonly openDatabase: () => Promise<SQLiteDatabase> = getHitherDatabase,
  ) {}

  async initialize(): Promise<void> {
    await this.openDatabase();
  }

  async getSnapshot(groupId: string): Promise<CoreGroupSnapshot | null> {
    const database = await this.openDatabase();
    const row = await database.getFirstAsync<SnapshotRow>(
      'SELECT * FROM core_snapshots WHERE group_id = ?',
      groupId,
    );
    return row ? rowToSnapshot(row) : null;
  }

  async readSnapshotInTransaction(
    exec: CoreSqlExecutor,
    groupId: string,
  ): Promise<CoreGroupSnapshot | null> {
    const row = await exec.getFirstAsync<SnapshotRow>(
      'SELECT * FROM core_snapshots WHERE group_id = ?',
      groupId,
    );
    return row ? rowToSnapshot(row) : null;
  }

  async putSnapshot(snapshot: CoreGroupSnapshot): Promise<void> {
    await this.withExclusiveTransaction(async (exec) => {
      await this.writeSnapshot(exec, snapshot);
      // Snapshot row already carries authoritative source + payload; gathering
      // table only — never force local_optimistic here.
      await writeGatheringRows(exec, snapshot.activeGathering, snapshot.updatedAt, {
        patchSnapshot: 'none',
      });
    });
  }

  async writeSnapshot(exec: CoreSqlExecutor, snapshot: CoreGroupSnapshot): Promise<void> {
    await exec.runAsync(
      `INSERT INTO core_snapshots
         (group_id, payload, entity_version, synced_at, updated_at, source)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(group_id) DO UPDATE SET
         payload = excluded.payload,
         entity_version = excluded.entity_version,
         synced_at = excluded.synced_at,
         updated_at = excluded.updated_at,
         source = excluded.source`,
      snapshot.groupId,
      snapshotPayloadOf(snapshot),
      snapshot.entityVersion,
      snapshot.syncedAt,
      snapshot.updatedAt,
      snapshot.source,
    );
  }

  async deleteSnapshot(groupId: string): Promise<void> {
    await this.withExclusiveTransaction(async (exec) => {
      await exec.runAsync('DELETE FROM core_snapshots WHERE group_id = ?', groupId);
      await exec.runAsync(
        'DELETE FROM core_active_gathering WHERE group_id = ?',
        groupId,
      );
    });
  }

  async findSnapshotGroupForDestination(destinationId: string): Promise<string | null> {
    const database = await this.openDatabase();
    const rows = await database.getAllAsync<SnapshotRow>('SELECT * FROM core_snapshots');
    for (const row of rows) {
      if (rowToSnapshot(row)?.destinations.some((destination) => destination.id === destinationId)) {
        return row.group_id;
      }
    }
    return null;
  }

  async getDestinationAlias(groupId: string, localDestinationId: string): Promise<string | null> {
    const database = await getHitherDatabase();
    const row = await database.getFirstAsync<{ canonical_destination_id: string }>(
      'SELECT canonical_destination_id FROM core_destination_id_aliases WHERE group_id = ? AND local_destination_id = ?',
      groupId, localDestinationId,
    );
    return row?.canonical_destination_id ?? null;
  }

  async writeDestinationAlias(
    exec: CoreSqlExecutor,
    groupId: string,
    localDestinationId: string,
    canonicalDestinationId: string,
    createdAt = Date.now(),
  ): Promise<void> {
    await exec.runAsync(
      `INSERT INTO core_destination_id_aliases
         (group_id, local_destination_id, canonical_destination_id, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(group_id, local_destination_id) DO UPDATE SET
         canonical_destination_id = excluded.canonical_destination_id,
         created_at = excluded.created_at`,
      groupId,
      localDestinationId,
      canonicalDestinationId,
      createdAt,
    );
  }

  async getActiveGathering(groupId: string): Promise<ActiveGatheringState | null> {
    const database = await this.openDatabase();
    const row = await database.getFirstAsync<GatheringRow>(
      'SELECT * FROM core_active_gathering WHERE group_id = ?',
      groupId,
    );
    return row ? rowToGathering(row) : null;
  }

  async writeActiveGathering(
    exec: CoreSqlExecutor,
    state: ActiveGatheringState,
    updatedAt = Date.now(),
    options: WriteActiveGatheringOptions = {},
  ): Promise<void> {
    await writeGatheringRows(exec, state, updatedAt, options);
  }

  async putActiveGathering(
    state: ActiveGatheringState,
    options: WriteActiveGatheringOptions = {},
  ): Promise<void> {
    await this.withExclusiveTransaction(async (exec) => {
      await this.writeActiveGathering(exec, state, Date.now(), options);
    });
  }

  async getNavigationResponse(
    sessionId: string,
    userId: string,
  ): Promise<NavigationAnnouncementResponse | null> {
    const database = await this.openDatabase();
    const row = await database.getFirstAsync<NavResponseRow>(
      `SELECT * FROM core_navigation_responses
       WHERE session_id = ? AND user_id = ?`,
      sessionId,
      userId,
    );
    return row ? rowToNavResponse(row) : null;
  }

  async writeNavigationResponse(
    exec: CoreSqlExecutor,
    response: NavigationAnnouncementResponse,
  ): Promise<void> {
    await exec.runAsync(
      `INSERT INTO core_navigation_responses
         (session_id, user_id, group_id, response, entity_version, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id, user_id) DO UPDATE SET
         group_id = excluded.group_id,
         response = excluded.response,
         entity_version = excluded.entity_version,
         updated_at = excluded.updated_at`,
      response.sessionId,
      response.userId,
      response.groupId,
      response.response,
      response.entityVersion,
      response.updatedAt,
    );
  }

  async putNavigationResponse(response: NavigationAnnouncementResponse): Promise<void> {
    await this.withExclusiveTransaction(async (exec) => {
      await this.writeNavigationResponse(exec, response);
    });
  }

  async listNavigationResponsesForSession(
    sessionId: string,
  ): Promise<NavigationAnnouncementResponse[]> {
    const database = await this.openDatabase();
    const rows = await database.getAllAsync<NavResponseRow>(
      'SELECT * FROM core_navigation_responses WHERE session_id = ?',
      sessionId,
    );
    return rows.map(rowToNavResponse);
  }

  async hasLocalOptimisticGathering(groupId: string): Promise<boolean> {
    const database = await this.openDatabase();
    const row = await database.getFirstAsync<{ source: string }>(
      'SELECT source FROM core_snapshots WHERE group_id = ?',
      groupId,
    );
    return row?.source === 'local_optimistic';
  }

  async withExclusiveTransaction<T>(
    work: (exec: CoreSqlExecutor) => Promise<T>,
  ): Promise<T> {
    const database = await this.openDatabase();
    // Exclusive txn is not supported on web; fall back to non-exclusive BEGIN.
    if (
      Platform.OS !== 'web'
      && typeof database.withExclusiveTransactionAsync === 'function'
    ) {
      let result!: T;
      await database.withExclusiveTransactionAsync(async (txn) => {
        result = await work(txn as unknown as CoreSqlExecutor);
      });
      return result;
    }
    let result!: T;
    await database.withTransactionAsync(async () => {
      result = await work(database as unknown as CoreSqlExecutor);
    });
    return result;
  }
}

/** Entity versions seed at 0 until first accepted apply (matches server). */
export const CORE_ENTITY_VERSION_SEED = 0;

export function coreSnapshotFromGroupState(
  state: GroupState,
  options: {
    entityVersion?: number;
    itineraryVersion?: number;
    gatheringVersion?: number;
    syncedAt?: number;
    updatedAt?: number;
    source?: CoreSnapshotSource;
    activeGathering?: ActiveGatheringState;
    ownerActorId?: string;
  } = {},
): CoreGroupSnapshot {
  const now = options.updatedAt ?? Date.now();
  const version = options.entityVersion ?? CORE_ENTITY_VERSION_SEED;
  const gatheringVersion = options.gatheringVersion ?? version;
  const activeGathering =
    options.activeGathering
    ?? deriveActiveGatheringFromGroupState(state, gatheringVersion, now);
  return {
    groupId: state.group.id,
    projectedDestinationOperationIds: state.projectedDestinationOperationIds,
    ...(options.ownerActorId ? { ownerActorId: options.ownerActorId } : {}),
    group: state.group,
    destinations: state.destinations,
    ...(state.dailyAccommodations ? { dailyAccommodations: state.dailyAccommodations } : {}),
    members: state.members,
    subgroups: state.subgroups,
    activeGathering,
    itineraryVersion: options.itineraryVersion ?? 0,
    entityVersion: version,
    syncedAt: options.syncedAt ?? now,
    updatedAt: now,
    source: options.source ?? 'remote',
  };
}

export function groupStateFromCoreSnapshot(snapshot: CoreGroupSnapshot): GroupState {
  return { ...groupStateFromSnapshotParts(
    snapshot.group,
    snapshot.destinations,
    snapshot.activeGathering,
    snapshot.members ?? [],
    snapshot.subgroups ?? [],
  ), dailyAccommodations: snapshot.dailyAccommodations ?? [], projectedDestinationOperationIds: snapshot.projectedDestinationOperationIds };
}

export type PendingGatheringGuard = (groupId: string) => Promise<boolean>;
export type PendingItineraryGuard = (groupId: string) => Promise<boolean | CoreOperation[]>;

export function createCoreDataStore(
  database: CoreDataDatabase,
  now: () => number = Date.now,
  /**
   * When true for a group, remote snapshot must not downgrade local_optimistic
   * gathering (pending/inflight outbox or optimistic source).
  */
  hasPendingGatheringOp: PendingGatheringGuard = async () => false,
  hasPendingItineraryOp: PendingItineraryGuard = async () => false,
  actorGuard?: SnapshotActorGuard,
) {
  let serial = Promise.resolve();
  let initialization: Promise<void> | null = null;

  const runSerial = <T>(operation: () => Promise<T>): Promise<T> => {
    const next = serial.then(operation, operation);
    serial = next.then(() => undefined, () => undefined);
    return next;
  };

  const initialize = (): Promise<void> => {
    if (!initialization) {
      initialization = database.initialize().catch((error) => {
        initialization = null;
        throw error;
      });
    }
    return initialization;
  };

  return {
    initialize,
    runSerial,

    async readSnapshot(groupId: string): Promise<CoreGroupSnapshot | null> {
      return runSerial(async () => {
        await initialize();
        const snapshot = await database.getSnapshot(groupId);
        if (!snapshot?.ownerActorId) return snapshot;
        const actor = actorGuard
          ? await actorGuard()
          : snapshotActorGuard
            ? await snapshotActorGuard()
            : undefined;
        if (actor === undefined) return snapshot;
        // A group-keyed snapshot can contain another account's unpublished
        // projection. Treat it as a cache miss for the new account so the
        // caller hydrates authoritative state instead of painting that draft.
        return actor === snapshot.ownerActorId ? snapshot : null;
      });
    },

    async saveRemoteGroupState(
      state: GroupState,
      options: {
        entityVersion?: number;
        itineraryVersion?: number;
        gatheringVersion?: number;
      } = {},
    ): Promise<CoreGroupSnapshot> {
      return runSerial(async () => {
        await initialize();
        // The pending checks happen under the same in-process writer gate as
        // enqueue/ack writes, but before BEGIN. This avoids both the stale
        // guard race and awaiting an outbox serial lane while SQLite is locked.
        return runCoreDataWriteLock(async () => {
          const pendingGathering = await hasPendingGatheringOp(state.group.id);
          const pendingItineraryResult = await hasPendingItineraryOp(state.group.id);
          const pendingItinerary = Array.isArray(pendingItineraryResult) ? pendingItineraryResult.length > 0 : pendingItineraryResult;
          return database.withExclusiveTransaction(async (exec) => {
          // Read through the transaction executor. Opening the database again
          // here can contend with the exclusive SQLite transaction, and the
          // snapshot must be the same snapshot that this write replaces.
          const stored = await database.readSnapshotInTransaction(exec, state.group.id);
          const actor = actorGuard ? await actorGuard() : snapshotActorGuard ? await snapshotActorGuard() : undefined;
          const existing = stored?.ownerActorId && actor !== undefined && stored.ownerActorId !== actor ? null : stored;
          const nextVersion =
            options.entityVersion
            ?? existing?.entityVersion
            ?? CORE_ENTITY_VERSION_SEED;
          const gatheringVersion =
            options.gatheringVersion
            ?? existing?.activeGathering.entityVersion
            ?? nextVersion;

          const snapshot = coreSnapshotFromGroupState(state, {
            entityVersion: nextVersion,
            itineraryVersion: options.itineraryVersion ?? existing?.itineraryVersion ?? 0,
            gatheringVersion,
            syncedAt: now(),
            updatedAt: now(),
            source: 'remote',
          });

          if (actor) snapshot.ownerActorId = actor;
          if (existing && options.itineraryVersion !== undefined
            && options.itineraryVersion < (existing.itineraryVersion ?? 0)) {
            // An older read can finish after an acknowledged local itinerary write.
            // Auto-add has an independent RPC, so keep its incoming value.
            snapshot.group = { ...snapshot.group,
              tripDays: existing.group.tripDays,
              departureDate: existing.group.departureDate };
            snapshot.destinations = existing.destinations;
            snapshot.dailyAccommodations = existing.dailyAccommodations;
            snapshot.projectedDestinationOperationIds = existing.projectedDestinationOperationIds;
            snapshot.itineraryVersion = existing.itineraryVersion;
            snapshot.source = existing.source;
            snapshot.syncedAt = existing.syncedAt;
          }
          if (
            existing
            && existing.activeGathering.entityVersion >= snapshot.activeGathering.entityVersion
            && (pendingGathering || (existing.activeGathering.entityVersion > 0
              && !isGatheringStopClosed(existing.activeGathering, snapshot.destinations)))
          ) {
            // A pending or ACKed gathering keeps its committed phase until a
            // coherent higher remote version replaces it. An older recovery
            // cannot downgrade the phase/version after its receipt is removed.
            // Itinerary/member data still converges independently.
            snapshot.itineraryVersion = Math.max(
              snapshot.itineraryVersion ?? 0,
              existing.itineraryVersion ?? 0,
            );
            snapshot.activeGathering = existing.activeGathering;
            snapshot.entityVersion = Math.max(
              snapshot.entityVersion,
              existing.activeGathering.entityVersion,
            );
            snapshot.source = pendingGathering ? 'local_optimistic' : existing.source;
          }

          if (pendingItinerary && existing) {
            // The remote read is authoritative, but local pending commands
            // already reserved the next versions. Never move that predicted
            // version backwards; their original preconditions remain intact.
            snapshot.itineraryVersion = Math.max(
              snapshot.itineraryVersion ?? 0,
              existing.itineraryVersion ?? 0,
            );
          }

          const pendingOperations = Array.isArray(pendingItineraryResult) ? pendingItineraryResult.filter(op =>
            op.groupId === state.group.id && (actor === undefined || (actor != null && (!op.actorId || op.actorId === actor)))) : [];
          if (pendingOperations.length > 0) {
            const projected = projectOperationGroupState({ ...state, group: snapshot.group,
              destinations: snapshot.destinations, dailyAccommodations: snapshot.dailyAccommodations,
              projectedDestinationOperationIds: snapshot.projectedDestinationOperationIds }, pendingOperations, [snapshot.activeGathering.activeDestinationId]);
            snapshot.group = projected.group;
            snapshot.dailyAccommodations = projected.dailyAccommodations;
            snapshot.destinations = projected.destinations;
            snapshot.projectedDestinationOperationIds = projected.projectedDestinationOperationIds;
            snapshot.source = 'local_optimistic';
          }

          // Both implementations use raw writes on the caller's executor.
          // Calling putSnapshot here would open a nested transaction on SQLite.
          await database.writeSnapshot(exec, snapshot);
          await database.writeActiveGathering(
            exec,
            snapshot.activeGathering,
            snapshot.updatedAt,
            { patchSnapshot: 'none' },
          );
            return snapshot;
          });
        });
      });
    },

    async readGroupState(groupId: string): Promise<GroupState | null> {
      const snapshot = await this.readSnapshot(groupId);
      return snapshot ? groupStateFromCoreSnapshot(snapshot) : null;
    },

    async getActiveGathering(groupId: string): Promise<ActiveGatheringState | null> {
      return runSerial(async () => {
        await initialize();
        const snap = await database.getSnapshot(groupId);
        if (snap?.ownerActorId) {
          const actor = actorGuard ? await actorGuard() : snapshotActorGuard ? await snapshotActorGuard() : undefined;
          if (actor !== undefined && actor !== snap.ownerActorId) return null;
        }
        const direct = await database.getActiveGathering(groupId);
        return direct ?? snap?.activeGathering ?? null;
      });
    },

    async getNavigationResponse(
      sessionId: string,
      userId: string,
    ): Promise<NavigationAnnouncementResponse | null> {
      return runSerial(async () => {
        await initialize();
        return database.getNavigationResponse(sessionId, userId);
      });
    },

    async listNavigationResponsesForSession(
      sessionId: string,
    ): Promise<NavigationAnnouncementResponse[]> {
      return runSerial(async () => {
        await initialize();
        return database.listNavigationResponsesForSession(sessionId);
      });
    },

    database,
    now,
  };
}

export type CoreDataStore = ReturnType<typeof createCoreDataStore>;

/**
 * Shared production database + store. Outbox must use the same `sharedCoreDb`
 * instance so exclusive transactions cover local state + outbox rows.
 */
export const sharedCoreDb = new SQLiteCoreDataDatabase();

let pendingGatheringGuard: PendingGatheringGuard = async () => false;
let pendingItineraryGuard: PendingItineraryGuard = async () => false;

export function setPendingGatheringGuard(guard: PendingGatheringGuard): void {
  pendingGatheringGuard = guard;
}

export function setPendingItineraryGuard(guard: PendingItineraryGuard): void {
  pendingItineraryGuard = guard;
}

export const sharedCoreDataStore = createCoreDataStore(
  sharedCoreDb,
  Date.now,
  (groupId) => pendingGatheringGuard(groupId),
  (groupId) => pendingItineraryGuard(groupId),
);

export function readCoreSnapshot(groupId: string): Promise<CoreGroupSnapshot | null> {
  return sharedCoreDataStore.readSnapshot(groupId);
}

export function saveRemoteGroupState(
  state: GroupState,
  entityVersionOrOptions?: number | {
    entityVersion?: number;
    itineraryVersion?: number;
    gatheringVersion?: number;
  },
): Promise<CoreGroupSnapshot> {
  if (typeof entityVersionOrOptions === 'number') {
    return sharedCoreDataStore.saveRemoteGroupState(state, {
      entityVersion: entityVersionOrOptions,
    });
  }
  return sharedCoreDataStore.saveRemoteGroupState(state, entityVersionOrOptions);
}

export function readCoreGroupState(groupId: string): Promise<GroupState | null> {
  return sharedCoreDataStore.readGroupState(groupId);
}

export function getCoreActiveGathering(
  groupId: string,
): Promise<ActiveGatheringState | null> {
  return sharedCoreDataStore.getActiveGathering(groupId);
}

export function getCoreNavigationResponse(
  sessionId: string,
  userId: string,
): Promise<NavigationAnnouncementResponse | null> {
  return sharedCoreDataStore.getNavigationResponse(sessionId, userId);
}

export function getDefaultCoreDataStore(): CoreDataStore {
  return sharedCoreDataStore;
}
