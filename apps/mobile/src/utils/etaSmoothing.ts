export interface ArrivalEstimate {
  arrivalAtMs: number;
  updatedAtMs: number;
  settleUntilMs?: number;
}

export const MIN_SANITY_WALK_SPEED_MPS = 0.8;
const MAX_SANITY_BUFFER_S = 60;
const SANITY_BUFFER_SECONDS_PER_M = 0.25;
const STEADY_TIME_CONSTANT_MS = 60_000;
const SHIFT_TIME_CONSTANT_MS = 20_000;
const MODE_SETTLE_MS = 30_000;
const RESUME_SETTLE_MS = 20_000;
const FINAL_APPROACH_MS = 20_000;

export function maxReasonableEtaSeconds(remainingDistanceM: number, arrivalRadiusM = 0): number {
  if (!Number.isFinite(remainingDistanceM) || remainingDistanceM <= 0) return 0;
  const radius = Number.isFinite(arrivalRadiusM) ? Math.max(0, arrivalRadiusM) : 0;
  const effectiveM = Math.max(0, remainingDistanceM - radius);
  if (effectiveM <= 0) return 0;
  return effectiveM / MIN_SANITY_WALK_SPEED_MPS + Math.min(MAX_SANITY_BUFFER_S, effectiveM * SANITY_BUFFER_SECONDS_PER_M);
}

export function clampEtaToPhysicalBound(
  etaSeconds: number,
  remainingDistanceM?: number | null,
  arrivalRadiusM = 0,
): number {
  if (!Number.isFinite(etaSeconds)) return 0;
  const safe = Math.max(0, etaSeconds);
  if (remainingDistanceM == null || !Number.isFinite(remainingDistanceM) || remainingDistanceM < 0) {
    return safe;
  }
  return Math.min(safe, maxReasonableEtaSeconds(remainingDistanceM, arrivalRadiusM));
}

export function smoothArrivalEstimate(
  previous: ArrivalEstimate | null,
  input: {
    etaSeconds: number | null | undefined;
    nowMs: number;
    modeChanged?: boolean;
    reset?: boolean;
    remainingDistanceM?: number | null;
    arrivalRadiusM?: number;
  },
): ArrivalEstimate | null {
  if (input.etaSeconds == null || !Number.isFinite(input.etaSeconds)) return previous;
  const boundedEta = clampEtaToPhysicalBound(
    input.etaSeconds,
    input.remainingDistanceM,
    input.arrivalRadiusM ?? 0,
  );
  const rawArrival = input.nowMs + boundedEta * 1000;
  if (input.reset) {
    return { arrivalAtMs: rawArrival, updatedAtMs: input.nowMs, settleUntilMs: input.nowMs + RESUME_SETTLE_MS };
  }
  if (!previous || boundedEta * 1000 <= FINAL_APPROACH_MS) {
    return { arrivalAtMs: rawArrival, updatedAtMs: input.nowMs };
  }
  const settleUntilMs = input.modeChanged ? input.nowMs + MODE_SETTLE_MS : previous.settleUntilMs;
  if (settleUntilMs != null && input.nowMs <= settleUntilMs) {
    return { arrivalAtMs: rawArrival, updatedAtMs: input.nowMs, settleUntilMs };
  }
  const hasDistanceBound = input.remainingDistanceM != null
    && Number.isFinite(input.remainingDistanceM)
    && input.remainingDistanceM >= 0;
  const maxArrival = hasDistanceBound
    ? input.nowMs + maxReasonableEtaSeconds(input.remainingDistanceM!, input.arrivalRadiusM ?? 0) * 1000
    : Number.POSITIVE_INFINITY;
  const elapsed = input.nowMs - previous.updatedAtMs;
  if (elapsed <= 0) {
    if (previous.arrivalAtMs > maxArrival) {
      return { ...previous, arrivalAtMs: Math.max(input.nowMs, maxArrival) };
    }
    return previous;
  }
  const shift = Math.abs(rawArrival - previous.arrivalAtMs) / Math.max(60_000, boundedEta * 1000);
  const timeConstant = shift > 0.35 ? SHIFT_TIME_CONSTANT_MS : STEADY_TIME_CONSTANT_MS;
  const weight = 1 - Math.exp(-elapsed / timeConstant);
  const arrivalAtMs = previous.arrivalAtMs + (rawArrival - previous.arrivalAtMs) * weight;
  return {
    arrivalAtMs: Math.min(maxArrival, Math.max(input.nowMs, arrivalAtMs)),
    updatedAtMs: input.nowMs,
    settleUntilMs,
  };
}

export function arrivalCountdownSeconds(estimate: ArrivalEstimate | null, nowMs: number): number | null {
  return estimate ? Math.max(0, (estimate.arrivalAtMs - nowMs) / 1000) : null;
}

