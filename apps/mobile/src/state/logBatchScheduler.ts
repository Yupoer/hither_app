export const LOG_BATCH_RECORD_THRESHOLD = 100;
export const LOG_BATCH_MAX_WAIT_MS = 15 * 60_000;
export const LOG_BATCH_BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000, 30 * 60_000] as const;

type Flush = () => Promise<{ sent: number; remaining: number }>;

let flushHandler: Flush | null = null;
let enabled = false;
let foreground = true;
let due = false;
let writes = 0;
let retry = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let inFlight: Promise<void> | null = null;

function clearTimer(): void {
  if (timer) clearTimeout(timer);
  timer = null;
}

function schedule(delay: number): void {
  if (!enabled || !flushHandler || timer || inFlight || due) return;
  timer = setTimeout(() => {
    timer = null;
    if (foreground) void runFlush();
    else due = true;
  }, delay);
}

/** Sends a batch that came due in the background; call when the radio is already awake. */
export function flushDueLogBatch(): void {
  if (due) void runFlush();
}

async function runFlush(): Promise<void> {
  if (!enabled || !flushHandler || inFlight) return;
  clearTimer();
  due = false;
  const request = flushHandler();
  inFlight = request.then(
    () => undefined,
    () => undefined,
  );
  let result: { sent: number; remaining: number };
  try {
    result = await request;
  } catch {
    result = { sent: 0, remaining: 1 };
  } finally {
    inFlight = null;
  }
  if (!enabled) return;
  writes = 0;
  if (result.remaining <= 0) {
    retry = 0;
    return;
  }
  if (result.sent > 0) {
    retry = 0;
    schedule(LOG_BATCH_MAX_WAIT_MS);
    return;
  }
  const delay = LOG_BATCH_BACKOFF_MS[Math.min(retry, LOG_BATCH_BACKOFF_MS.length - 1)];
  retry += 1;
  schedule(delay);
}

export function configureLogBatchScheduler(flush: Flush): void {
  flushHandler = flush;
}

export function setLogBatchSchedulerAppState(state: string): void {
  foreground = state === 'active';
  if (foreground) flushDueLogBatch();
}

export function setLogBatchSchedulerEnabled(next: boolean): void {
  enabled = next;
  due = false;
  writes = 0;
  retry = 0;
  clearTimer();
}

export function notifyLogRecorded(): void {
  if (!enabled) return;
  writes += 1;
  if (writes >= LOG_BATCH_RECORD_THRESHOLD) {
    clearTimer();
    // Zero-delay timer is flushable under Jest fake timers (unlike queueMicrotask).
    schedule(0);
  } else {
    schedule(LOG_BATCH_MAX_WAIT_MS);
  }
}

/**
 * Foreground errors flush after a short debounce instead of waiting for the batch;
 * the debounce keeps a crash loop from thrashing the timer, and inFlight still
 * serializes the upload. While a failed flush backs off, or while the app is in
 * the background where each separate upload wakes the cellular radio, errors
 * keep the batch cadence.
 */
export const ERROR_FLUSH_DEBOUNCE_MS = 1_500;

export function notifyErrorRecorded(): void {
  if (!enabled) return;
  if (!foreground || retry > 0) {
    notifyLogRecorded();
    return;
  }
  writes += 1;
  clearTimer();
  schedule(ERROR_FLUSH_DEBOUNCE_MS);
}

export function stopLogBatchScheduler(): void {
  setLogBatchSchedulerEnabled(false);
}

/** Test helper — resets module state between Jest cases. */
export function __resetLogBatchSchedulerForTests(): void {
  stopLogBatchScheduler();
  flushHandler = null;
  foreground = true;
  inFlight = null;
}
