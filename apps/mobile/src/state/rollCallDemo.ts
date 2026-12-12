let startedAt: number | null = null;
const listeners = new Set<() => void>();

/** Opens the scripted roll-call QA scenario on the map; reached only from development builds. */
export function startRollCallDemo(nowMs = Date.now()): void {
  startedAt = nowMs;
  for (const listener of listeners) listener();
}

export function stopRollCallDemo(): void {
  startedAt = null;
  for (const listener of listeners) listener();
}

export function rollCallDemoStartedAt(): number | null {
  return startedAt;
}

export function subscribeRollCallDemo(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
