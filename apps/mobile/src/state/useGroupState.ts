import { syncTimingScale } from '../utils/locationPolicy';
import { retainVisibleGroupSeed } from './visibleGroupSeed';
import { createElement, Fragment, useCallback, useMemo, useRef, useState, type ReactElement } from 'react';
import { useMountEffect } from '../hooks/useMountEffect';
import { AppState, type AppStateStatus } from 'react-native';
import { requestWithDeadline } from '../utils/requestDeadline';
import { getGroupRecoverySnapshot } from '../api/client';
import type { GroupRecoverySnapshot } from '../api/services/GroupService';
import { subscribeGroupSyncSnapshots } from './groupSync';
import { holdGroupRealtimeHealthy, promiseGroupHydrate } from './syncTiming';
import { RESUME_SETTLE_MS } from './foregroundUi';
import { replaceEqualDeep } from '../utils/structuralSharing';
import { energyObservability } from './energyObservability';
import { syncLocationSharing } from './locationSharingSync';
import { classifyOperationError, getOperationErrorMessage, type OperationErrorClassification } from '../utils/operationError';
import { supabase } from '../api/supabase';
import type { GroupState } from '../types';
import type {
  CoreSnapshotFreshness,
  CoreSnapshotSource,
} from '../types/coreData';
import {
  applyMemberLocationPatches,
  locationPatchFromRealtimePayload,
  mergeLocationPatches,
  type MemberLocationPatch,
} from '../utils/groupStatePatches';
import {
  describeRecoveryMerge,
  isLeaderGatheringOperation,
  mergeRemoteGroupStatePreservingOwnLocation,
  pickStrongerReloadReason,
  shouldFenceEmptyItinerary,
  type GroupReloadReason,
} from '../utils/syncAuthority';
import {
  coreSnapshotFreshness,
} from '../utils/coreSnapshotFreshness';
import {
  groupStateFromCoreSnapshot,
  readCoreSnapshot,
} from './coreDataStore';
import {
  hydrateCoreEntityVersions,
  listOpenCoreOperations,
  projectOptimisticGathering,
  projectPendingDestinations,
  subscribeCoreOutboxChanges,
} from './coreDataSync';
import type { ActiveGatheringState, CoreOperation } from '../types/coreData';
import { isGatheringStopClosed } from '../utils/activeGatheringState';

/** Full-reload poll while the group realtime channel is not SUBSCRIBED. */
export const GROUP_POLL_INTERVAL_MS = 30_000;
/**
 * Full-reload poll while realtime is SUBSCRIBED. Realtime is the fast path;
 * this slower poll only repairs events the channel silently missed.
 */
export const GROUP_POLL_SUBSCRIBED_INTERVAL_MS = 120_000;

/** How long a foreground return waits for the group channel before hydrating without it. */
export const FOREGROUND_JOIN_WAIT_MS = 3_000;
/** Recovery offsets closer than this to the current one are request-latency noise. */
const SERVER_OFFSET_JITTER_MS = 500;
/** An unchanged recovery still refreshes the SQLite snapshot's syncedAt this often. */
const UNCHANGED_PERSIST_INTERVAL_MS = 5 * 60_000;

export function groupPollIntervalMs(realtimeSubscribed: boolean, scale = 1): number {
  return (realtimeSubscribed ? GROUP_POLL_SUBSCRIBED_INTERVAL_MS : GROUP_POLL_INTERVAL_MS) * scale;
}

/**
 * Stable key of the co-member ids whose `public_profiles` rows this group watches.
 * Location patches replace `members` often; the key changes only when the
 * id set does, so the profiles channel does not resubscribe per patch.
 */
export function profileWatchKey(members: readonly { userId: string }[] | undefined): string {
  if (!members?.length) return '';
  return Array.from(new Set(members.map(member => member.userId))).sort().join(',');
}

/** Coalesce bursts of non-location realtime events into a single refetch. */
const REALTIME_DEBOUNCE_MS = 300;

/**
 * Monotonic id so each hook instance gets its OWN realtime channel topic.
 * supabase-js reuses a channel when two callers pass the same topic name, and a
 * reused channel that is already `subscribe()`d rejects new `postgres_changes`
 * bindings ("cannot add postgres_changes callbacks ... after subscribe()").
 * That happens when two screens (e.g. Map + Settings) observe the same group at
 * once, so we suffix the topic with a per-instance id to keep them distinct.
 */
let channelSeq = 0;

interface UseGroupStateOptions {
  /** Current user id; shared positions always come from server confirmation. */
  myUserId?: string | null;
  /** Aligns location-event debounce with the accuracy profile. */
  highAccuracy?: boolean;
}

export type GroupStateDataSource = 'remote' | 'local_cache' | 'none';

interface UseGroupStateResult {
  lifecycle: ReactElement;
  state: GroupState | null;
  serverTimeOffsetMs: number;
  /** True only during the very first load (before any data arrives). */
  loading: boolean;
  error: string | null;
  loadError: OperationErrorClassification | null;
  refreshing: boolean;
  /** Force an immediate refresh (e.g. pull-to-refresh, recenter). */
  refresh: (reason?: GroupReloadReason) => Promise<boolean>;
  /** Read durable local writes without waiting for a remote refresh. */
  refreshLocalSnapshot: () => Promise<boolean>;
  applyRecoverySnapshot: (recovery: GroupRecoverySnapshot) => Promise<boolean>;
  /** Where the current state was loaded from (OTA-04 local-first). */
  dataSource: GroupStateDataSource;
  /** Snapshot freshness for offline / stale banners. */
  snapshotFreshness: CoreSnapshotFreshness;
  /** Empty snapshot after offline cold start (no prior sync). */
  emptyLocalSnapshot: boolean;
  /** Pending / conflicted outbox ops for this group (OTA-04 UI). */
  openOperations: CoreOperation[];
  /** Merge optimistic gathering into in-memory GroupState after local enqueue. */
  applyOptimisticGathering: (gathering: ActiveGatheringState) => void;
}

/**
 * Subscribe to a group's live state.
 *
 * Primary path (foreground only): Realtime on member_locations / memberships /
 * itinerary_items. Peer locations are patched in-memory from the payload.
 *
 * Local-first (OTA-04): successful remote loads persist a SQLite snapshot;
 * network failures restore group + itinerary from that snapshot so offline
 * cold start still paints the last known journey.
 *
 * When AppState is not `active`, channels are torn down so the radio can sleep
 * during all-day background sharing (upload is owned by the background task).
 *
 * Fallback: slow interval poll only while foregrounded.
 */
function useGroupStateOwner(
  groupId: string | null,
  options: UseGroupStateOptions = {},
) {
  const { myUserId = null } = options;
  const highAccuracyRef = useRef(options.highAccuracy === true);
  highAccuracyRef.current = options.highAccuracy === true;
  const [state, setState] = useState<GroupState | null>(null);
  /** Mirrors React state so recovery can merge + persist one authoritative snapshot. */
  const stateRef = useRef<GroupState | null>(null);
  /** Last state this hook wrote to SQLite, so an unchanged recovery can skip the write. */
  const persistedRef = useRef<{ state: GroupState; versionsKey: string; at: number } | null>(null);
  const [serverTimeOffsetMs, setServerTimeOffsetMs] = useState(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<OperationErrorClassification | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [dataSource, setDataSource] = useState<GroupStateDataSource>('none');
  const [snapshotFreshness, setSnapshotFreshness] = useState<CoreSnapshotFreshness>({
    unit: 'missing',
  });
  const [emptyLocalSnapshot, setEmptyLocalSnapshot] = useState(false);

  const [openOperations, setOpenOperations] = useState<CoreOperation[]>([]);
  const openOperationsRef = useRef<CoreOperation[]>([]);
  openOperationsRef.current = openOperations;
  const [appState, setAppState] = useState<AppStateStatus>(AppState.currentState);
  const activeRef = useRef(true);
  const groupIdRef = useRef(groupId);
  // Keep identity refs current during render. Async callbacks can settle
  // between the render and the passive effect that would otherwise update
  // these refs, especially while switching groups/accounts.
  groupIdRef.current = groupId;
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const locationDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const realtimeReadyRef = useRef(false);
  const scheduleReloadRef = useRef<((
    reason: GroupReloadReason,
    payload?: { commit_timestamp?: string },
  ) => void) | null>(null);
  const memberIdsKey = useMemo(() => profileWatchKey(state?.members), [state?.members]);
  const pendingPatchesRef = useRef(new Map<string, MemberLocationPatch>());
  const myUserIdRef = useRef(myUserId);
  myUserIdRef.current = myUserId;

  const loadInFlightRef = useRef<Promise<boolean> | null>(null);
  const loadInFlightContextRef = useRef<{
    groupId: string;
    actorId: string | null;
    generation: number;
  } | null>(null);
  // Realtime can report a newer revision while the recovery RPC is still in
  // flight. Do not collapse that event into the old promise: the completion
  // path schedules one immediate follow-up snapshot for the same group.
  const pendingReloadRef = useRef(false);
  /** Strongest reason among coalesced reload requests for the next load. */
  const pendingReloadReasonRef = useRef<GroupReloadReason | null>(null);
  /** Reason consumed by the in-flight recovery load. */
  const inFlightReasonRef = useRef<GroupReloadReason>('unknown');
  const groupGenerationRef = useRef(0);
  const identityLeaseRef = useRef<GroupIdentityLease | null>(null);
  const inFlightRevisionRef = useRef<string | null>(null);
  const latestRevisionRef = useRef('0');
  const isOlderRevision = useCallback((candidate: string, current: string): boolean => {
    if (candidate === current) return false;
    const candidateMs = Date.parse(candidate);
    const currentMs = Date.parse(current);
    if (!Number.isNaN(candidateMs) && !Number.isNaN(currentMs)) {
      return candidateMs < currentMs;
    }
    return candidate < current;
  }, []);

  const refreshOpenOperations = useCallback(async (
    id: string,
    expectedGeneration = groupGenerationRef.current,
    expectedActorId = myUserIdRef.current,
  ) => {
    const isCurrent = () => (
      activeRef.current
      && groupGenerationRef.current === expectedGeneration
      && groupIdRef.current === id
      && myUserIdRef.current === expectedActorId
    );
    try {
      const ops = await listOpenCoreOperations(id);
      if (isCurrent()) {
        const own = ops.filter(op => Boolean(myUserIdRef.current)
          && (op.actorId ?? op.payload.actorId) === myUserIdRef.current);
        const previous = openOperationsRef.current;
        const shared = replaceEqualDeep(previous, own);
        openOperationsRef.current = shared;
        if (shared !== previous) setOpenOperations(shared);
        // Accepted/conflicted intent must converge to authoritative data, not
        // wait for the fallback poll or retain a local draft.
        const remainingIds = new Set(own.filter(op => op.status !== 'conflict').map(op => op.id));
        if (previous.some(op => op.status !== 'conflict' && !remainingIds.has(op.id))) {
          void loadRef.current('itinerary_mutation');
        }
      }
    } catch (cause) {
      // A queue read failure is not evidence that saved operations disappeared.
      // Keep the last receipt visible and expose the real storage/session error.
      if (isCurrent()) setError(getOperationErrorMessage(cause));
    }
  }, []);

  const localSnapshotReadRef = useRef(0);
  const localPaintRevisionRef = useRef(0);
  const applyOptimisticGathering = useCallback((gathering: ActiveGatheringState) => {
    localPaintRevisionRef.current += 1;
    setState((prev) => {
      if (!prev) return prev;
      const next = projectOptimisticGathering(prev, gathering);
      stateRef.current = next;
      return next;
    });
    setDataSource('local_cache');
    if (groupId) void refreshOpenOperations(groupId);
  }, [groupId, refreshOpenOperations]);

  const applyLocalSnapshot = useCallback(async (
    id: string,
    expectedGeneration = groupGenerationRef.current,
    expectedActorId = myUserIdRef.current,
  ): Promise<boolean> => {
    const localRead = ++localSnapshotReadRef.current;
    const isCurrent = () => (
      localRead === localSnapshotReadRef.current
      && activeRef.current
      && groupGenerationRef.current === expectedGeneration
      && groupIdRef.current === id
      && myUserIdRef.current === expectedActorId
    );
    try {
      const snapshot = await readCoreSnapshot(id);
      if (!isCurrent()) return false;
      if (!snapshot) {
        setEmptyLocalSnapshot(true);
        setSnapshotFreshness({ unit: 'missing' });
        setDataSource('none');
        return false;
      }
      const projected = groupStateFromCoreSnapshot(snapshot);
      const current = stateRef.current;
      // Core writes change itinerary/gathering, not the live location feed.
      const next = current?.group.id === id ? { ...projected,
        members: current.members, subgroups: current.subgroups } : projected;
      const freshness = coreSnapshotFreshness(snapshot, Date.now());
      localPaintRevisionRef.current += 1;
      stateRef.current = next;
      setState(next);
      setDataSource('local_cache');
      setSnapshotFreshness(freshness);
      setEmptyLocalSnapshot(false);
      const source: CoreSnapshotSource = snapshot.source;
      void source;
      // Receipt/status metadata is secondary to the committed local card.
      // It may wait behind another queue read; do not put it before paint.
      void refreshOpenOperations(id, expectedGeneration, expectedActorId);
      return true;
    } catch {
      return false;
    }
  }, [refreshOpenOperations]);

  // The SQLite transaction has already committed when this fires. Paint it
  // before any remote refresh; all screens share the same local projection.

  const load = useCallback((reason: GroupReloadReason = 'unknown', suppliedRecovery?: GroupRecoverySnapshot): Promise<boolean> => {
    if (!groupId) return Promise.resolve(false);
    const actorId = myUserId;
    const generation = groupGenerationRef.current;
    const isCurrentRequest = () => (
      activeRef.current
      && groupGenerationRef.current === generation
      && groupIdRef.current === groupId
      && myUserIdRef.current === actorId
    );

    // A callback retained by the previous group/account must not start a new
    // recovery request after the hook has moved on. This is separate from the
    // response guard below: it prevents an old refresh from occupying the
    // shared in-flight slot needed by the current identity.
    if (!isCurrentRequest()) return Promise.resolve(false);

    if (loadInFlightRef.current) {
      const inFlight = loadInFlightContextRef.current;
      if (inFlight
        && inFlight.groupId === groupId
        && inFlight.actorId === actorId
        && inFlight.generation === generation) {
        // Initial/group-foreground effects may call load twice for the same
        // revision. Only a revision that arrived after this request needs a
        // follow-up; Realtime callbacks explicitly mark their own events below.
        if (suppliedRecovery) {
          return loadInFlightRef.current.then(() => isCurrentRequest()
            ? loadRef.current(reason, suppliedRecovery) : false);
        }
        if (reason === 'poll_manual_refresh' || latestRevisionRef.current !== inFlightRevisionRef.current) {
          pendingReloadRef.current = true;
        }
        pendingReloadReasonRef.current = pickStrongerReloadReason(
          pendingReloadReasonRef.current,
          reason,
        );
        return loadInFlightRef.current;
      }
      // A stale request may still settle, but it must not be reused by the
      // current group/account. The new request below owns the slot.
    }
    inFlightRevisionRef.current = latestRevisionRef.current;
    const loadReason = pickStrongerReloadReason(pendingReloadReasonRef.current, reason);
    pendingReloadReasonRef.current = null;
    inFlightReasonRef.current = loadReason;
    setRefreshing(true);
    const localPaintRevision = localPaintRevisionRef.current;
    const run = (async () => {
      try {
        energyObservability.increment('snapshot');
        energyObservability.event('snapshot');
        const recovery = suppliedRecovery ?? await requestWithDeadline(() => getGroupRecoverySnapshot(groupId));
        if (!isCurrentRequest()) return false;
        // A local enqueue may have happened while the remote request was in
        // flight. Read its receipts before projecting this response so a
        // stale network snapshot cannot remove the just-painted local card.
        await refreshOpenOperations(groupId, generation, actorId);
        if (!isCurrentRequest()) return false;
        if (localPaintRevisionRef.current !== localPaintRevision) {
          // Even a fast ACK can remove the pending receipt before this older
          // response arrives. Keep the newer committed projection and fetch a
          // fresh recovery; never persist the pre-command remote snapshot.
          pendingReloadRef.current = true;
          pendingReloadReasonRef.current = 'itinerary_mutation';
          return false;
        }
        const next = recovery.state;
        const staleResponse = isOlderRevision(recovery.revision, latestRevisionRef.current);
        const isCurrentGeneration = isCurrentRequest();
        // One authoritative merge for React state + SQLite. Do not persist the
        // raw empty remote when membership fence preserves local cards (#167).
        let persistSnapshot: GroupState | null = null;
        const versionsKey = JSON.stringify(recovery.entityVersions);
        if (isCurrentGeneration && !staleResponse) {
          latestRevisionRef.current = recovery.revision;
          const serverTime = Date.parse(recovery.generatedAt ?? '');
          if (Number.isFinite(serverTime)) {
            const offset = serverTime - Date.now();
            setServerTimeOffsetMs(current => Math.abs(current - offset) < SERVER_OFFSET_JITTER_MS ? current : offset);
          }
          const durable = await readCoreSnapshot(groupId);
          if (!isCurrentRequest()) return false;
          const recoveryGatheringVersion = recovery.entityVersions[`active_gathering:${groupId}`];
          const durableAhead = durable && typeof recoveryGatheringVersion === 'number'
            && durable.activeGathering.entityVersion > 0
            && durable.activeGathering.entityVersion >= recoveryGatheringVersion
            && !isGatheringStopClosed(durable.activeGathering, next.destinations);
          const pendingGathering = openOperationsRef.current.some(
            (operation) => isLeaderGatheringOperation(operation),
          );
          const preserveLocalGathering = Boolean(durableAhead) || pendingGathering;
          const pendingItinerary = openOperationsRef.current.some(operation => operation.entityType === 'itinerary'
            && operation.entityId === groupId && operation.status !== 'conflict'
            && operation.operationType !== 'record_arrival');
          const recoveryItineraryVersion = recovery.entityVersions[`itinerary:${groupId}`];
          const preserveLocalItinerary = preserveLocalGathering && (pendingGathering || pendingItinerary
            || typeof recoveryItineraryVersion !== 'number'
            || recoveryItineraryVersion < (durable?.itineraryVersion ?? 0));
          const previous = durableAhead && durable
            ? { ...(stateRef.current ?? groupStateFromCoreSnapshot(durable)),
                group: groupStateFromCoreSnapshot(durable).group }
            : stateRef.current;
          const previousCount = previous?.destinations.length ?? 0;
          const remoteCount = next.destinations.length;
          const fenced = shouldFenceEmptyItinerary({
            reason: loadReason,
            previousDestinationCount: previousCount,
            remoteDestinationCount: remoteCount,
          });
          const meta = describeRecoveryMerge({
            reason: loadReason,
            revision: recovery.revision,
            previousDestinationCount: previousCount,
            remoteDestinationCount: remoteCount,
            preserveLocalGathering,
            fencedEmptyItinerary: fenced,
          });
          if (
            meta.outcome === 'fenced_empty_itinerary'
            || meta.outcome === 'preserved_local_gathering'
            || loadReason === 'membership_change'
            || loadReason === 'itinerary_mutation'
          ) {
            // Compact seam log for membership vs itinerary diagnostics.
            // eslint-disable-next-line no-console
            console.info('[group-recovery-merge]', meta);
          }
          const remoteMerged = mergeRemoteGroupStatePreservingOwnLocation(
            previous,
            next,
            myUserIdRef.current,
            {
              preserveLocalGathering,
              preserveLocalItinerary,
              reloadReason: loadReason,
            },
          );
          const durableGroup = durableAhead && durable ? groupStateFromCoreSnapshot(durable).group : null;
          const merged = durableGroup ? { ...remoteMerged, group: { ...remoteMerged.group,
            journeyStatus: durableGroup.journeyStatus,
            activeDestinationId: durableGroup.activeDestinationId,
            journeyStartedAt: durableGroup.journeyStartedAt,
          } } : remoteMerged;
          const painted = stateRef.current;
          const shared = replaceEqualDeep(painted, merged);
          if (shared !== painted) {
            stateRef.current = shared;
            setState(shared);
          }
          const persisted = persistedRef.current;
          if (!(persisted?.state === shared && persisted.versionsKey === versionsKey
            && Date.now() - persisted.at < UNCHANGED_PERSIST_INTERVAL_MS)) persistSnapshot = shared;
          setError(null);
          setLoadError(null);
          setDataSource('remote');
          setEmptyLocalSnapshot(false);
        }
        try {
          if (!isCurrentRequest()) return false;
          // Persist the same merged snapshot used for paint (never raw empty fenced next).
          if (!staleResponse && isCurrentGeneration && persistSnapshot) {
            await hydrateCoreEntityVersions(groupId, persistSnapshot, recovery.entityVersions);
            persistedRef.current = { state: persistSnapshot, versionsKey, at: Date.now() };
          }
          if (!isCurrentRequest()) return false;
          const snap = persistSnapshot || staleResponse ? await readCoreSnapshot(groupId) : null;
          if (
            isCurrentRequest()
            && snap
          ) {
            const freshness = coreSnapshotFreshness(snap, Date.now());
            setSnapshotFreshness(current => replaceEqualDeep(current, freshness));
          }
        } catch {
          // Local cache write is best-effort; remote state still paints.
        }
        if (!isCurrentRequest()) return false;
        if (actorId) await syncLocationSharing(actorId).catch(() => undefined);
        if (!isCurrentRequest()) return false;
        await refreshOpenOperations(groupId, generation, actorId);
        return isCurrentRequest();
      } catch (cause) {
        if (!isCurrentRequest()) return false;
        setLoadError(classifyOperationError(cause));
        const message = cause instanceof Error ? cause.message : String(cause ?? '');
        if (message === 'not_member') {
          // Membership revoked (e.g. kick) — do not paint stale local cards.
          if (isCurrentRequest()) {
            stateRef.current = null;
            setState(null);
            setDataSource('none');
            setError('not_member');
            setEmptyLocalSnapshot(false);
          }
          return false;
        }
        const restored = stateRef.current !== null || await applyLocalSnapshot(groupId, generation, actorId);
        if (!isCurrentRequest()) return false;
        if (restored) setDataSource('local_cache');
        setError(getOperationErrorMessage(cause));
        // Always false when remote pull failed — callers (force-refresh, sync)
        // must surface failure even if a local cache is still painted.
        return false;
      } finally {
        if (isCurrentRequest()) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    })().finally(() => {
      if (loadInFlightRef.current !== run) return;
      loadInFlightRef.current = null;
      inFlightRevisionRef.current = null;
      loadInFlightContextRef.current = null;
      if (!isCurrentRequest()) return;
      const shouldFollow = pendingReloadRef.current;
      pendingReloadRef.current = false;
      if (!shouldFollow || !activeRef.current || !groupId) return;
      if (groupGenerationRef.current !== generation) return;
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      // The old response is fully settled here. Start the newer request now,
      // avoiding the 30-second poll ceiling and remaining observable under
      // Jest's fake timers as well as native runtimes.
      if (
        activeRef.current
        && groupGenerationRef.current === generation
        && groupId
      ) {
        const followReason = pendingReloadReasonRef.current ?? 'unknown';
        pendingReloadReasonRef.current = null;
        void loadRef.current(followReason);
      }
    });
    loadInFlightRef.current = run;
    loadInFlightContextRef.current = { groupId, actorId, generation };
    return run;
  }, [applyLocalSnapshot, groupId, isOlderRevision, myUserId, refreshOpenOperations]);

  const loadRef = useRef(load);
  loadRef.current = load;

  // Initial / group change load — even if briefly backgrounded, keep last state.
  // OTA-04: paint local snapshot immediately so offline cold start is usable,
  // then reconcile with remote when possible.

  // Realtime + poll only while the app is foregrounded (battery budget).

  // Profile edits (name / avatar) only matter for co-members, so the channel
  // is filtered to the current member ids and kept separate from the group
  // channel: a membership change resubscribes this one without dropping the
  // group channel's SUBSCRIBED state.

  const refresh = useCallback(async (reason: GroupReloadReason = 'poll_manual_refresh') => {
    const actorId = myUserId;
    if (groupIdRef.current !== groupId || myUserIdRef.current !== actorId) return false;
    const ok = await load(reason);
    if (groupIdRef.current !== groupId || myUserIdRef.current !== actorId) return false;
    return loadInFlightRef.current ?? ok;
  }, [load, groupId, myUserId]);
  const refreshLocalSnapshot = useCallback(() => groupId
    ? applyLocalSnapshot(groupId) : Promise.resolve(false), [groupId, applyLocalSnapshot]);
  const projectedState = useMemo(() => state
    ? projectPendingDestinations(state, openOperations) : null, [state, openOperations]);
  return {
    highAccuracyRef, groupId, myUserId, stateRef, openOperationsRef, activeRef, groupIdRef, debounceRef, locationDebounceRef, realtimeReadyRef, scheduleReloadRef, pendingPatchesRef, myUserIdRef, loadInFlightRef, loadInFlightContextRef, pendingReloadRef, pendingReloadReasonRef, groupGenerationRef, inFlightRevisionRef, latestRevisionRef, identityLeaseRef, applyLocalSnapshot, refreshOpenOperations, isOlderRevision, loadRef, setState, setLoading, setDataSource, setOpenOperations, setSnapshotFreshness, setEmptyLocalSnapshot, setError, setLoadError, setRefreshing, setAppState, appState, memberIdsKey,
    seedState: state,
    snapshot: {
      state: projectedState,
      serverTimeOffsetMs,
      loading,
      error,
      loadError,
      refreshing,
      refresh,
      refreshLocalSnapshot,
      applyRecoverySnapshot: (recovery: GroupRecoverySnapshot) => load('poll_manual_refresh', recovery),
      dataSource,
    snapshotFreshness,
      emptyLocalSnapshot,
      openOperations,
      applyOptimisticGathering,
    },
  };
}

interface GroupIdentityLease { groupId: string | null; actorId: string | null; generation: number; }
type GroupStateOwner = ReturnType<typeof useGroupStateOwner>;

// Prepare one committed identity before any resource accepts synchronous events.
function prepareGroupIdentity(owner: GroupStateOwner): GroupIdentityLease {
  const { stateRef, openOperationsRef, activeRef, realtimeReadyRef, pendingPatchesRef, pendingReloadRef, pendingReloadReasonRef, groupGenerationRef, latestRevisionRef, setState, setLoading, setDataSource, setOpenOperations, setSnapshotFreshness, setEmptyLocalSnapshot, setError, setLoadError, setRefreshing } = owner;
  const previous = owner.identityLeaseRef.current;
  if (previous && previous.groupId === owner.groupId && previous.actorId === owner.myUserId) return previous;
  activeRef.current = true;
  realtimeReadyRef.current = false;
  const generation = groupGenerationRef.current + 1;
  groupGenerationRef.current = generation;
  pendingReloadRef.current = false;
  pendingReloadReasonRef.current = null;
  setLoading(true);
  stateRef.current = null;
  setState(null);
  setDataSource('none');
  openOperationsRef.current = [];
  setOpenOperations([]);
  setSnapshotFreshness({ unit: 'missing' });
  setEmptyLocalSnapshot(false);
  setError(null);
  setLoadError(null);
  setRefreshing(false);
  pendingPatchesRef.current.clear();
  latestRevisionRef.current = '0';

  const lease = { groupId: owner.groupId, actorId: owner.myUserId, generation };
  owner.identityLeaseRef.current = lease;
  return lease;
}

function releaseGroupIdentity(owner: GroupStateOwner, lease: GroupIdentityLease) {
  if (owner.identityLeaseRef.current !== lease) return;
  owner.identityLeaseRef.current = null;
  owner.activeRef.current = false;
  if (owner.groupGenerationRef.current !== lease.generation) return;
  owner.groupGenerationRef.current += 1;
  owner.loadInFlightRef.current = null;
  owner.inFlightRevisionRef.current = null;
  owner.loadInFlightContextRef.current = null;
  owner.pendingReloadRef.current = false;
  owner.pendingReloadReasonRef.current = null;
}

function VisibleGroupSeed({ actorId, state }: { actorId: string | null; state: GroupState | null }) {
  useMountEffect(() => { if (actorId && state) return retainVisibleGroupSeed(actorId, state); });
  return null;
}

function GroupOutboxProjection({ owner }: { owner: GroupStateOwner }) {
  const { groupId, applyLocalSnapshot, refreshOpenOperations } = owner;
  useMountEffect(() => {
    prepareGroupIdentity(owner);
    if (!groupId) return;
    let cancelled = false;
    const unsubscribe = subscribeCoreOutboxChanges(() => {
      if (cancelled) return;
      void applyLocalSnapshot(groupId).then(applied => {
        if (!cancelled && !applied) void refreshOpenOperations(groupId);
      });
    });
    const unsubscribeSnapshots = subscribeGroupSyncSnapshots((actorId, recovery) => {
      if (!cancelled && actorId === owner.myUserIdRef.current && recovery.state.group.id === groupId) {
        void owner.loadRef.current('itinerary_mutation', recovery);
      }
    });
    return () => { cancelled = true; unsubscribe(); unsubscribeSnapshots(); };

  });
  return null;
}

function GroupAppStateSubscription({ owner }: { owner: GroupStateOwner }) {
  const { setAppState, groupIdRef } = owner;
  useMountEffect(() => {
    let settle: ReturnType<typeof setTimeout> | undefined;
    const sub = AppState.addEventListener('change', next => {
      clearTimeout(settle);
      if (next !== 'active') {
        setAppState(next);
        return;
      }
      if (groupIdRef.current) promiseGroupHydrate(groupIdRef.current, RESUME_SETTLE_MS + FOREGROUND_JOIN_WAIT_MS);
      settle = setTimeout(() => setAppState(next), RESUME_SETTLE_MS);
    });
    return () => { clearTimeout(settle); sub.remove(); };

  });
  return null;
}

function GroupIdentityHydration({ owner }: { owner: GroupStateOwner }) {
  const { groupId, myUserId, activeRef, applyLocalSnapshot, loadRef, setLoading } = owner;
  useMountEffect(() => {
    const identity = prepareGroupIdentity(owner);
    const generation = identity.generation;
    if (!groupId) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    void (async () => {
      await applyLocalSnapshot(groupId, generation, myUserId);
      if (cancelled || !activeRef.current) return;
      // If we already painted from cache, drop the full-screen loader so the
      // map can render while remote reconciliation continues.
      if (activeRef.current) {
        // loading stays true until remote attempt finishes unless we have cache;
        // applyLocalSnapshot does not clear loading — load() does.
      }
      await loadRef.current('subscription_hydrate');
    })();

    return () => {
      cancelled = true;
      releaseGroupIdentity(owner, identity);
    };

  });
  return null;
}

function GroupForegroundRealtime({ owner }: { owner: GroupStateOwner }) {
  const { groupId, stateRef, activeRef, groupIdRef, debounceRef, locationDebounceRef, realtimeReadyRef, scheduleReloadRef, pendingPatchesRef, myUserIdRef, loadInFlightRef, pendingReloadRef, pendingReloadReasonRef, latestRevisionRef, isOlderRevision, loadRef, setState, appState } = owner;
  useMountEffect(() => {
    prepareGroupIdentity(owner);
    let stopped = false;

    if (!groupId || appState !== 'active') {
      return;
    }

    activeRef.current = true;

    // Returning to the foreground hydrates once, after SUBSCRIBED below so no
    // event between the read and the join is lost; the fallback covers a
    // channel that cannot join.
    let joinFallback: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
      joinFallback = undefined;
      if (!stopped) void loadRef.current('poll_manual_refresh');
    }, FOREGROUND_JOIN_WAIT_MS);

    const scheduleReload = (
      reason: GroupReloadReason,
      payload?: { commit_timestamp?: string },
    ) => {
      if (stopped || groupIdRef.current !== groupId) return;
      const revision = payload?.commit_timestamp;
      if (revision && isOlderRevision(revision, latestRevisionRef.current)) return;
      if (revision && isOlderRevision(latestRevisionRef.current, revision)) {
        latestRevisionRef.current = revision;
      }
      energyObservability.increment('realtime_callback');
      pendingReloadReasonRef.current = pickStrongerReloadReason(
        pendingReloadReasonRef.current,
        reason,
      );
      if (loadInFlightRef.current) {
        pendingReloadRef.current = true;
        return;
      }
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
      debounceRef.current = setTimeout(() => {
        const nextReason = pendingReloadReasonRef.current ?? reason;
        pendingReloadReasonRef.current = null;
        loadRef.current(nextReason);
      }, REALTIME_DEBOUNCE_MS);
    };

    const flushLocationPatches = () => {
      if (stopped || groupIdRef.current !== groupId) return;
      locationDebounceRef.current = null;
      const buffered = Array.from(pendingPatchesRef.current.values());
      pendingPatchesRef.current.clear();
      if (buffered.length === 0) return;

      setState((prev) => {
        if (!prev) {
          void loadRef.current('location_change');
          return prev;
        }
        const next = applyMemberLocationPatches(
          prev,
          buffered,
          myUserIdRef.current,
        );
        if (next === null) {
          void loadRef.current('location_change');
          return prev;
        }
        stateRef.current = next;
        return next;
      });
    };

    const scheduleLocationPatch = () => {
      if (locationDebounceRef.current) return;
      locationDebounceRef.current = setTimeout(flushLocationPatches, 250);
    };

    let pollTimer: ReturnType<typeof setTimeout> | undefined;
    let pollDueAt = Infinity;
    const schedulePoll = () => {
      clearTimeout(pollTimer);
      if (stopped) return;
      const delay = groupPollIntervalMs(realtimeReadyRef.current, syncTimingScale(owner.highAccuracyRef.current, owner.stateRef.current?.group.journeyStatus === 'going' ? 'journey' : 'allDay'));
      pollDueAt = Date.now() + delay;
      pollTimer = setTimeout(async () => {
        pollDueAt = Infinity;
        if (stopped) return;
        await loadRef.current('poll_manual_refresh');
        schedulePoll();
      }, delay);
    };
    let releaseRealtimeHealth: (() => void) | null = null;
    // Rejoin failures repeat every few seconds while disconnected, so only a
    // readiness change may move the deadline; otherwise each error would push
    // the fallback poll out forever.
    const setRealtimeReady = (ready: boolean) => {
      if (ready && !releaseRealtimeHealth) releaseRealtimeHealth = holdGroupRealtimeHealthy(groupId);
      if (!ready && releaseRealtimeHealth) {
        releaseRealtimeHealth();
        releaseRealtimeHealth = null;
      }
      if (realtimeReadyRef.current === ready) return;
      realtimeReadyRef.current = ready;
      if (ready || pollDueAt > Date.now() + groupPollIntervalMs(false, syncTimingScale(owner.highAccuracyRef.current, owner.stateRef.current?.group.journeyStatus === 'going' ? 'journey' : 'allDay'))) schedulePoll();
    };

    const filter = `group_id=eq.${groupId}`;
    // groups PK is `id`, not group_id — journey_status / active_destination_id live here.
    const groupRowFilter = `id=eq.${groupId}`;
    const subId = ++channelSeq;
    const channel = supabase
      .channel(`group:${groupId}:${subId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'member_locations', filter },
        (payload) => {
          if (stopped || groupIdRef.current !== groupId) return;

          const parsed = locationPatchFromRealtimePayload({
            new: payload.new as Record<string, unknown> | null,
            old: payload.old as Record<string, unknown> | null,
            eventType: payload.eventType,
          });
          if (parsed === 'full-reload' || parsed === null) {
            scheduleReload('location_change', payload as { commit_timestamp?: string });
            return;
          }
          mergeLocationPatches(pendingPatchesRef.current, parsed);
          scheduleLocationPatch();
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'memberships', filter },
        (payload) => scheduleReload('membership_change', payload as { commit_timestamp?: string }),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'itinerary_items', filter },
        (payload) => scheduleReload('itinerary_mutation', payload as { commit_timestamp?: string }),
      )
      // Daily stay snapshots are independent of itinerary events; remote clear
      // or some→some must fence-reload peers (not wait for poll).
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'daily_accommodations', filter },
        (payload) => scheduleReload('accommodation_change', payload as { commit_timestamp?: string }),
      )
      // Leader start/stop nav writes groups.journey_status + active_destination_id.
      // Without this, followers only learn via the fallback poll and never show
      // the planned route polyline / multi-mode alts / Live Activity in time.
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'groups', filter: groupRowFilter },
        (payload) => scheduleReload('group_update', payload as { commit_timestamp?: string }),
      )
      .subscribe((status) => {
        if (stopped || groupIdRef.current !== groupId) return;
        if (status === 'SUBSCRIBED') {
          clearTimeout(joinFallback);
          joinFallback = undefined;
          setRealtimeReady(true);
          // A new member can subscribe after the leader has already written
          // itinerary rows. Hydrate once after the channel is ready instead
          // of relying on an event that happened before this subscription.
          void loadRef.current('subscription_hydrate');
          return;
        }
        if (status === 'TIMED_OUT' || status === 'CHANNEL_ERROR' || status === 'CLOSED') {
          setRealtimeReady(false);
        }
      });
    scheduleReloadRef.current = scheduleReload;
    schedulePoll();

    return () => {
      stopped = true;
      clearTimeout(joinFallback);
      releaseRealtimeHealth?.();
      if (scheduleReloadRef.current === scheduleReload) {
        realtimeReadyRef.current = false;
        scheduleReloadRef.current = null;
        if (debounceRef.current) clearTimeout(debounceRef.current);
        if (locationDebounceRef.current) clearTimeout(locationDebounceRef.current);
      }
      clearTimeout(pollTimer);
      supabase.removeChannel(channel);
    };

  });
  return null;
}

function GroupProfilesChannel({ owner }: { owner: GroupStateOwner }) {
  const { groupId, scheduleReloadRef, appState, memberIdsKey } = owner;
  useMountEffect(() => {
    prepareGroupIdentity(owner);
    let cancelled = false;
    if (!groupId || appState !== 'active' || !memberIdsKey) return;
    const channel = supabase
      .channel(`group-profiles:${groupId}:${++channelSeq}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'public_profiles', filter: `id=in.(${memberIdsKey})` },
        (payload) => { if (!cancelled) scheduleReloadRef.current?.('profile_update', payload as { commit_timestamp?: string }); },
      )
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };

  });
  return null;
}

function GroupStateLifecycle({ owner }: { owner: GroupStateOwner }) {
  const [seedInput, setSeedInput] = useState({ myUserId: owner.myUserId, seedState: owner.seedState, generation: 0 });
  if (!Object.is(seedInput.myUserId, owner.myUserId) || !Object.is(seedInput.seedState, owner.seedState)) {
    setSeedInput({ myUserId: owner.myUserId, seedState: owner.seedState, generation: seedInput.generation + 1 });
  }
  const [projectionInput, setProjectionInput] = useState({ groupId: owner.groupId, myUserId: owner.myUserId, applyLocalSnapshot: owner.applyLocalSnapshot, refreshOpenOperations: owner.refreshOpenOperations, generation: 0 });
  if (!Object.is(projectionInput.groupId, owner.groupId) || !Object.is(projectionInput.myUserId, owner.myUserId) || !Object.is(projectionInput.applyLocalSnapshot, owner.applyLocalSnapshot) || !Object.is(projectionInput.refreshOpenOperations, owner.refreshOpenOperations)) {
    setProjectionInput({ groupId: owner.groupId, myUserId: owner.myUserId, applyLocalSnapshot: owner.applyLocalSnapshot, refreshOpenOperations: owner.refreshOpenOperations, generation: projectionInput.generation + 1 });
  }
  const [identityInput, setIdentityInput] = useState({ applyLocalSnapshot: owner.applyLocalSnapshot, groupId: owner.groupId, myUserId: owner.myUserId, generation: 0 });
  if (!Object.is(identityInput.applyLocalSnapshot, owner.applyLocalSnapshot) || !Object.is(identityInput.groupId, owner.groupId) || !Object.is(identityInput.myUserId, owner.myUserId)) {
    setIdentityInput({ applyLocalSnapshot: owner.applyLocalSnapshot, groupId: owner.groupId, myUserId: owner.myUserId, generation: identityInput.generation + 1 });
  }
  const [realtimeInput, setRealtimeInput] = useState({ groupId: owner.groupId, appState: owner.appState, isOlderRevision: owner.isOlderRevision, generation: 0 });
  if (!Object.is(realtimeInput.groupId, owner.groupId) || !Object.is(realtimeInput.appState, owner.appState) || !Object.is(realtimeInput.isOlderRevision, owner.isOlderRevision)) {
    setRealtimeInput({ groupId: owner.groupId, appState: owner.appState, isOlderRevision: owner.isOlderRevision, generation: realtimeInput.generation + 1 });
  }
  const [profilesInput, setProfilesInput] = useState({ groupId: owner.groupId, appState: owner.appState, memberIdsKey: owner.memberIdsKey, generation: 0 });
  if (!Object.is(profilesInput.groupId, owner.groupId) || !Object.is(profilesInput.appState, owner.appState) || !Object.is(profilesInput.memberIdsKey, owner.memberIdsKey)) {
    setProfilesInput({ groupId: owner.groupId, appState: owner.appState, memberIdsKey: owner.memberIdsKey, generation: profilesInput.generation + 1 });
  }
  return createElement(Fragment, null,
    createElement(GroupAppStateSubscription, { owner }),
    createElement(VisibleGroupSeed, { key: 'seed:' + seedInput.generation, actorId: owner.myUserId, state: owner.seedState }),
    createElement(GroupOutboxProjection, { key: 'projection:' + projectionInput.generation, owner }),
    createElement(GroupIdentityHydration, { key: 'identity:' + identityInput.generation, owner }),
    createElement(GroupForegroundRealtime, { key: 'realtime:' + realtimeInput.generation, owner }),
    createElement(GroupProfilesChannel, { key: 'profiles:' + profilesInput.generation, owner }),
  );
}

export function useGroupState(groupId: string | null, options: UseGroupStateOptions = {}): UseGroupStateResult {
  const owner = useGroupStateOwner(groupId, options);
  return { ...owner.snapshot, lifecycle: createElement(GroupStateLifecycle, { owner }) };
}
