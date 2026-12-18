/**
 * OTA-09 coordination request lifecycle hook for MapScreen.
 * Fetch / create / respond / override / cancel with Realtime + explicit load.
 * No fixed read/write cadence; deadline settlement is server-owned.
 * Does not gate navigation start.
 */
import { useForegroundReconcile, useRealtimeRepairInterval } from '../../../state/useForegroundReconcile';
import { subscribeWhileVisible } from '../../../state/visibleRealtime';
import { replaceEqualDeep } from '../../../utils/structuralSharing';
import { createElement, Fragment, useCallback, useRef, useState } from 'react';
import { useMountEffect } from '../../../hooks/useMountEffect';
import {
  cancelCoordinationRequest,
  createCoordinationRequest,
  fetchCoordinationRequests,
  fetchCoordinationResponses,
  overrideCoordinationRequest,
  respondToCoordinationRequest,
  type CreateCoordinationRequestInput,
} from '../../../api/client';
import { supabase } from '../../../api/supabase';
import type {
  CoordinationRequest,
  CoordinationResponse,
} from '../../../types';

const RELOAD_MIN_INTERVAL_MS = 1_500;

export interface CoordinationRequestView extends CoordinationRequest {
  responses: CoordinationResponse[];
  responseCount: number;
  myOptionId: string | null;
}

export interface UseCoordinationRequestsOptions {
  groupId: string | null;
  userId: string | undefined;
  /** When false, skips network (e.g. demo groups). Default true when groupId set. */
  enabled?: boolean;
}

export interface UseCoordinationRequestsResult {
  lifecycle: import('react').ReactElement;
  requests: CoordinationRequestView[];
  loading: boolean;
  refreshing: boolean;
  busyRequestId: string | null;
  error: string | null;
  refresh: () => Promise<void>;
  createRequest: (
    input: Omit<CreateCoordinationRequestInput, 'groupId'>,
  ) => Promise<CoordinationRequest | null>;
  respond: (requestId: string, optionId: string) => Promise<boolean>;
  override: (requestId: string, optionId: string) => Promise<boolean>;
  cancel: (requestId: string) => Promise<boolean>;
}

async function loadViews(groupId: string, userId: string | undefined): Promise<CoordinationRequestView[]> {
  const rows = await fetchCoordinationRequests(groupId);
  const withResponses = await Promise.all(
    rows.map(async (row) => {
      const responses: CoordinationResponse[] = await fetchCoordinationResponses(row.id);
      const myOptionId =
        userId != null
          ? (responses.find((r) => r.userId === userId)?.optionId ?? null)
          : null;
      return {
        ...row,
        responses,
        responseCount: responses.length,
        myOptionId,
      };
    }),
  );
  return withResponses;
}

export function useCoordinationRequests(
  options: UseCoordinationRequestsOptions,
): UseCoordinationRequestsResult {
  const { groupId, userId, enabled = true } = options;
  const active = enabled && !!groupId;

  const [requests, setRequests] = useState<CoordinationRequestView[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const inFlightRef = useRef<Promise<void> | null>(null);
  const pendingRef = useRef(false);
  const lastLoadAtRef = useRef(0);
  const channelSeqRef = useRef(0);
  const reloadTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const groupIdRef = useRef(groupId);
  groupIdRef.current = groupId;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;

  const load = useCallback(async (mode: 'initial' | 'refresh' | 'silent' = 'silent') => {
    const gid = groupIdRef.current;
    if (!gid || !active) return;

    if (inFlightRef.current) {
      pendingRef.current = true;
      await inFlightRef.current;
      if (!pendingRef.current) return;
    }

    do {
      pendingRef.current = false;
      if (mode === 'initial') setLoading(true);
      if (mode === 'refresh') setRefreshing(true);

      const run = (async () => {
        try {
          const views = await loadViews(gid, userIdRef.current);
          if (groupIdRef.current !== gid) return;
          setRequests(previous => replaceEqualDeep(previous, views));
          setError(null);
          lastLoadAtRef.current = Date.now();
        } catch (err) {
          if (groupIdRef.current !== gid) return;
          setError(err instanceof Error ? err.message : 'load_failed');
        } finally {
          if (mode === 'initial') setLoading(false);
          if (mode === 'refresh') setRefreshing(false);
        }
      })();

      inFlightRef.current = run.finally(() => {
        inFlightRef.current = null;
      });
      await inFlightRef.current;
      // Subsequent loops after a concurrent request are silent reloads.
      mode = 'silent';
    } while (pendingRef.current && groupIdRef.current === gid);
  }, [active]);

  const [repairIntervalMs, onRealtimeStatus] = useRealtimeRepairInterval();
  const foregroundLifecycle = useForegroundReconcile(active, () => load('silent'), repairIntervalMs);

  const scheduleReload = useCallback(() => {
    if (reloadTimerRef.current) return;
    reloadTimerRef.current = setTimeout(() => {
      reloadTimerRef.current = null;

      void load('silent');
    }, Math.max(300, RELOAD_MIN_INTERVAL_MS - (Date.now() - lastLoadAtRef.current)));
  }, [load]);

  const refresh = useCallback(async () => {
    await load('refresh');
  }, [load]);

  const coordinationRequestsChannelLifecycle = createElement(CoordinationRequestsChannel, { setRequests, active, groupId, setLoading, setError, lastLoadAtRef, load, channelSeqRef, scheduleReload, reloadTimerRef, onRealtimeStatus });

  // No fixed read/write cadence. Deadline settlement is server-owned; client
  // receives updates via Realtime plus explicit load after local mutations.

  const createRequest = useCallback(
    async (
      input: Omit<CreateCoordinationRequestInput, 'groupId'>,
    ): Promise<CoordinationRequest | null> => {
      const gid = groupIdRef.current;
      if (!gid) return null;
      setBusyRequestId('create');
      try {
        const created = await createCoordinationRequest({ ...input, groupId: gid });
        await load('silent');
        return created;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'create_failed');
        return null;
      } finally {
        setBusyRequestId(null);
      }
    },
    [load],
  );

  const respond = useCallback(
    async (requestId: string, optionId: string): Promise<boolean> => {
      setBusyRequestId(requestId);
      try {
        await respondToCoordinationRequest(requestId, optionId);
        await load('silent');
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'respond_failed');
        return false;
      } finally {
        setBusyRequestId(null);
      }
    },
    [load],
  );

  const override = useCallback(
    async (requestId: string, optionId: string): Promise<boolean> => {
      setBusyRequestId(requestId);
      try {
        await overrideCoordinationRequest(requestId, optionId);
        await load('silent');
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'override_failed');
        return false;
      } finally {
        setBusyRequestId(null);
      }
    },
    [load],
  );

  const cancel = useCallback(
    async (requestId: string): Promise<boolean> => {
      setBusyRequestId(requestId);
      try {
        await cancelCoordinationRequest(requestId);
        await load('silent');
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'cancel_failed');
        return false;
      } finally {
        setBusyRequestId(null);
      }
    },
    [load],
  );

  return {
    lifecycle: createElement(Fragment, { key: 'coordination-requests-runtime' }, foregroundLifecycle, coordinationRequestsChannelLifecycle),
    requests,
    loading,
    refreshing,
    busyRequestId,
    error,
    refresh,
    createRequest,
    respond,
    override,
    cancel,
  };
}

function CoordinationRequestsChannel({ setRequests, active, groupId, setLoading, setError, lastLoadAtRef, load, channelSeqRef, scheduleReload, reloadTimerRef, onRealtimeStatus }: {
  setRequests: import("react").Dispatch<import("react").SetStateAction<CoordinationRequestView[]>>;
  active: boolean;
  groupId: string | null;
  setLoading: import("react").Dispatch<import("react").SetStateAction<boolean>>;
  setError: import("react").Dispatch<import("react").SetStateAction<string | null>>;
  lastLoadAtRef: import("react").RefObject<number>;
  load: (mode?: "initial" | "refresh" | "silent") => Promise<void>;
  channelSeqRef: import("react").RefObject<number>;
  scheduleReload: () => void;
  reloadTimerRef: import("react").RefObject<NodeJS.Timeout | null>;
  onRealtimeStatus: (status: string) => void;
}) {
  const [coordinationRequestsChannelInputs, setCoordinationRequestsChannelInputs] = useState(() => ({ generation: 0, active, groupId, load, scheduleReload }));
  if (!(Object.is(coordinationRequestsChannelInputs.active, active) && Object.is(coordinationRequestsChannelInputs.groupId, groupId) && Object.is(coordinationRequestsChannelInputs.load, load) && Object.is(coordinationRequestsChannelInputs.scheduleReload, scheduleReload))) {
    setCoordinationRequestsChannelInputs({ generation: coordinationRequestsChannelInputs.generation + 1, active, groupId, load, scheduleReload });
  }
  return createElement(CoordinationRequestsChannelCommit, { key: coordinationRequestsChannelInputs.generation, setRequests, active, groupId, setLoading, setError, lastLoadAtRef, load, channelSeqRef, scheduleReload, reloadTimerRef, onRealtimeStatus });
}

function CoordinationRequestsChannelCommit({ setRequests, active, groupId, setLoading, setError, lastLoadAtRef, load, channelSeqRef, scheduleReload, reloadTimerRef, onRealtimeStatus }: {
  setRequests: import("react").Dispatch<import("react").SetStateAction<CoordinationRequestView[]>>;
  active: boolean;
  groupId: string | null;
  setLoading: import("react").Dispatch<import("react").SetStateAction<boolean>>;
  setError: import("react").Dispatch<import("react").SetStateAction<string | null>>;
  lastLoadAtRef: import("react").RefObject<number>;
  load: (mode?: "initial" | "refresh" | "silent") => Promise<void>;
  channelSeqRef: import("react").RefObject<number>;
  scheduleReload: () => void;
  reloadTimerRef: import("react").RefObject<NodeJS.Timeout | null>;
  onRealtimeStatus: (status: string) => void;
}) {
  useMountEffect(() => {
    setRequests([]);
    if (!active || !groupId) {
      setRequests([]);
      setLoading(false);
      setError(null);
      return;
    }
    lastLoadAtRef.current = 0;
    void load('initial');

    const leave = subscribeWhileVisible(() => supabase
      .channel(`coordination-requests:${groupId}:${++channelSeqRef.current}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'coordination_requests',
          filter: `group_id=eq.${groupId}`,
        },
        scheduleReload,
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'coordination_responses',
        },
        scheduleReload,
      ), status => {
      onRealtimeStatus(status);
      if (status === 'SUBSCRIBED') scheduleReload();
    });

    return () => {
      if (reloadTimerRef.current) clearTimeout(reloadTimerRef.current);
      reloadTimerRef.current = null;
      leave();
    };
  });
  return null;
}
