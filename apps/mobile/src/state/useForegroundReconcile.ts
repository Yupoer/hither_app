import { createElement, Fragment, useCallback, useRef, useState, type ReactElement, type RefObject } from 'react';
import { AppState } from 'react-native';
import { useMountEffect } from '../hooks/useMountEffect';

type RepairCallback = () => unknown;

/** A resume this soon after the same repair ran adds nothing the last run missed. */
export const RESUME_REPAIR_SKIP_MS = 15_000;
/** Realtime rejoins within this window and hydrates its owner, which restarts the repair timer and drops the resume repair. */
export const RESUME_REPAIR_DELAY_MS = 3_000;
/** Spacing between repairs started by one resume so they do not land in the same frame. */
export const RESUME_REPAIR_STAGGER_MS = 250;
let nextResumeRepairAt = 0;

function claimResumeRepairDelay(now: number): number {
  const queued = nextResumeRepairAt - now;
  const delay = queued > 0 && queued <= RESUME_REPAIR_STAGGER_MS * 8 ? queued : 0;
  nextResumeRepairAt = now + delay + RESUME_REPAIR_STAGGER_MS;
  return delay;
}
interface ForegroundRepairInput {
  enabled: boolean;
  intervalMs: number;
  reload: RepairCallback;
}

function CommittedForegroundReload({ reload, callback }: {
  reload: RepairCallback;
  callback: RefObject<RepairCallback>;
}) {
  useMountEffect(() => { callback.current = reload; });
  return null;
}

function ForegroundRepairTimer({ enabled, intervalMs, reload, callback, lastRunAt }: ForegroundRepairInput & {
  callback: RefObject<RepairCallback>;
  lastRunAt: RefObject<number>;
}) {
  useMountEffect(() => {
    // Setup can synchronously receive an AppState event before sibling publication.
    callback.current = reload;
    if (!enabled) return;
    let resumeTimer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      if (AppState.currentState !== 'active') return;
      lastRunAt.current = Date.now();
      void Promise.resolve().then(() => callback.current()).catch(() => undefined);
    };
    const sub = AppState.addEventListener('change', state => {
      clearTimeout(resumeTimer);
      if (state !== 'active' || Date.now() - lastRunAt.current < RESUME_REPAIR_SKIP_MS) return;
      resumeTimer = setTimeout(run, RESUME_REPAIR_DELAY_MS + claimResumeRepairDelay(Date.now()));
    });
    const timer = setInterval(run, intervalMs);
    return () => { sub.remove(); clearInterval(timer); clearTimeout(resumeTimer); };
  });
  return null;
}

function ForegroundReconcile({ enabled, reload, intervalMs }: ForegroundRepairInput) {
  const callback = useRef(reload);
  const lastRunAt = useRef(Number.NEGATIVE_INFINITY);
  const [repairInput, setRepairInput] = useState({ enabled, intervalMs, generation: 0 });
  const [reloadInput, setReloadInput] = useState({ reload, generation: 0 });
  if (!Object.is(repairInput.enabled, enabled) || !Object.is(repairInput.intervalMs, intervalMs)) {
    setRepairInput({ enabled, intervalMs, generation: repairInput.generation + 1 });
  }
  if (!Object.is(reloadInput.reload, reload)) {
    setReloadInput({ reload, generation: reloadInput.generation + 1 });
  }
  return createElement(Fragment, null,
    createElement(CommittedForegroundReload, { key: 'reload:' + reloadInput.generation, reload, callback }),
    createElement(ForegroundRepairTimer, { key: 'repair:' + repairInput.generation, enabled, intervalMs, reload, callback, lastRunAt }),
  );
}

export const REPAIR_INTERVAL_MS = 30_000;
/** Repair cadence while the owner's realtime channel is SUBSCRIBED and already delivers changes. */
export const REPAIR_SUBSCRIBED_INTERVAL_MS = 120_000;

/** Repair interval for an owner with one realtime channel; feed it every channel status. */
export function useRealtimeRepairInterval(): [number, (status: string) => void] {
  const [subscribed, setSubscribed] = useState(false);
  const onStatus = useCallback((status: string) => {
    if (status === 'SUBSCRIBED') setSubscribed(true);
    else if (status === 'TIMED_OUT' || status === 'CHANNEL_ERROR' || status === 'CLOSED') setSubscribed(false);
  }, []);
  return [subscribed ? REPAIR_SUBSCRIBED_INTERVAL_MS : REPAIR_INTERVAL_MS, onStatus];
}

/** Missed-event repair. The consumer must render this lifecycle at its stable owner. */
export function useForegroundReconcile(enabled: boolean, reload: RepairCallback, intervalMs = REPAIR_INTERVAL_MS): ReactElement {
  return createElement(ForegroundReconcile, { enabled, reload, intervalMs });
}
