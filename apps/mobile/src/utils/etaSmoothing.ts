export interface ArrivalEstimate {
  /** Smoothed epoch ms the traveller is expected to arrive. */
  arrivalAtMs: number;
  updatedAtMs: number;
  /** Follows the raw estimate until this instant after a change of vehicle. */
  settleUntilMs?: number;
}

const STEADY_TIME_CONSTANT_MS = 60_000;
const SHIFT_TIME_CONSTANT_MS = 20_000;
const MODE_SETTLE_MS = 30_000;
const FINAL_APPROACH_MS = 20_000;

/**
 * Smooths the predicted arrival instant instead of the countdown.
 *
 * Moving at a steady pace keeps the arrival instant still, so the countdown
 * falls one minute per minute. Red lights, GPS noise and route refreshes only
 * nudge the instant, and a new route converges within seconds. A change of
 * vehicle is a real change of plan, so the new mode's estimate shows at once
 * and keeps following its first route results for a short while.
 */
export function smoothArrivalEstimate(
  previous: ArrivalEstimate | null,
  input: { etaSeconds: number | null | undefined; nowMs: number; modeChanged?: boolean },
): ArrivalEstimate | null {
  if (input.etaSeconds == null || !Number.isFinite(input.etaSeconds)) return previous;
  const rawArrival = input.nowMs + Math.max(0, input.etaSeconds) * 1000;
  if (!previous || input.etaSeconds * 1000 <= FINAL_APPROACH_MS) {
    return { arrivalAtMs: rawArrival, updatedAtMs: input.nowMs };
  }
  const settleUntilMs = input.modeChanged ? input.nowMs + MODE_SETTLE_MS : previous.settleUntilMs;
  if (settleUntilMs != null && input.nowMs <= settleUntilMs) {
    return { arrivalAtMs: rawArrival, updatedAtMs: input.nowMs, settleUntilMs };
  }
  const elapsed = input.nowMs - previous.updatedAtMs;
  if (elapsed <= 0) return previous;
  const shift = Math.abs(rawArrival - previous.arrivalAtMs) / Math.max(60_000, input.etaSeconds * 1000);
  const timeConstant = shift > 0.35 ? SHIFT_TIME_CONSTANT_MS : STEADY_TIME_CONSTANT_MS;
  const weight = 1 - Math.exp(-elapsed / timeConstant);
  const arrivalAtMs = previous.arrivalAtMs + (rawArrival - previous.arrivalAtMs) * weight;
  return { arrivalAtMs: Math.max(input.nowMs, arrivalAtMs), updatedAtMs: input.nowMs, settleUntilMs };
}

export function arrivalCountdownSeconds(estimate: ArrivalEstimate | null, nowMs: number): number | null {
  return estimate ? Math.max(0, (estimate.arrivalAtMs - nowMs) / 1000) : null;
}

