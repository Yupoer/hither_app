import type { Coordinates } from '../types';
import { distanceMeters } from './geo';

export type MotionMode = 'walk' | 'bicycle' | 'drive' | 'transit';

export interface MotionSample {
  coordinates: Coordinates;
  timestamp: number;
  /** Horizontal accuracy in metres. */
  accuracy?: number | null;
  /** Doppler ground speed in m/s; negative or null when the platform has none. */
  speed?: number | null;
  /** Medium/high-confidence Core Motion activity at this instant, when known. */
  activity?: MotionMode | null;
}

interface SpeedPoint {
  t: number;
  v: number;
  activity: MotionMode | null;
}

const MAX_ACCURACY_M = 65;
const MAX_PLAUSIBLE_MPS = 100;
const POSITION_BASELINE_MS = 8_000;
const HISTORY_MS = 600_000;
const FEATURE_WINDOW_MS = 30_000;
const MIN_EVIDENCE_SPAN_MS = 8_000;
const SEGMENT_STOP_MS = 15_000;
const STOP_SPEED_MPS = 0.6;
const RESUME_SPEED_MPS = 0.9;
const STOP_AND_GO_WINDOW_MS = 120_000;
const STOP_CONFIRM_MS = 6_000;
/** No usable fix for this long after moving on foot means the phone went underground. */
const BLACKOUT_MS = 30_000;
const BLACKOUT_RETRO_MS = 60_000;
const BLACKOUT_ACTIVITY_MS = 60_000;
const BLACKOUT_AVERAGE_MPS = 4.5;
const TUNNEL_ENTRY_MPS = 4;
/** Rail pulls away gently and cruises faster than a city road allows; cars launch in a few seconds. */
const RAIL_CRUISE_MPS = 19;
const RAIL_LAUNCH_SECONDS = 2.4;
const CAR_LAUNCH_SECONDS = 1.2;
const RAIL_RAMP_START_MPS = 3;
const RAIL_LAUNCH_SPEED_MPS = 8;
const HIGH_SPEED_RAIL_MPS = 36;
const RAIL_MEMORY_MS = 90_000;
const LAUNCH_MIN_STILL_MS = 12_000;
const RELIABLE_RAMP_INTERVAL_MS = 1_600;
const CITY_PACE_MS = 150_000;
const CITY_PACE_MAX_MPS = 17;
const LAUNCH_GIVE_UP_MS = 45_000;

/** Highest sustained speed each mode can plausibly reach, m/s. */
const MODE_CEILING_MPS: Record<MotionMode, number> = { walk: 3.6, bicycle: 12.5, drive: Infinity, transit: Infinity };
const MODE_RANK: Record<MotionMode, number> = { walk: 0, bicycle: 1, drive: 2, transit: 2 };

const isRoadOrRail = (mode: MotionMode | null): boolean => mode === 'drive' || mode === 'transit';

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[index];
}

function median(values: readonly number[]): number {
  return quantile([...values].sort((a, b) => a - b), 0.5);
}

/**
 * Streaming walk / bicycle / drive classifier for one traveller.
 *
 * Mode changes need sustained evidence, so traffic lights, crossings and rest
 * breaks never flip the mode: stopped time casts no vote. Evidence needed to
 * switch is lowest right after a stop (where people change vehicles) and when
 * the current mode cannot physically reach the observed speed.
 */
export class TravelModeClassifier {
  private history: SpeedPoint[] = [];
  private previous: MotionSample | null = null;
  private positions: MotionSample[] = [];
  private candidate: { mode: MotionMode; seconds: number } | null = null;
  private mode: MotionMode | null = null;
  private modeSince = 0;
  private stoppedSince: number | null = null;
  private segmentStartAt = 0;
  private stopTimes: number[] = [];
  private sampleIntervalMs = 1_000;
  private activityBacked = false;
  private segmentPeakMps = 0;
  private lastFix: { coordinates: Coordinates; t: number; speed: number } | null = null;
  private activityTrail: { t: number; mode: MotionMode }[] = [];
  private still: { from: number; to: number } | null = null;
  private launch: { startedAt: number; seconds: number | null; recordedAt: number } | null = null;

  reset(): void {
    this.history = [];
    this.previous = null;
    this.positions = [];
    this.candidate = null;
    this.mode = null;
    this.modeSince = 0;
    this.stoppedSince = null;
    this.segmentStartAt = 0;
    this.stopTimes = [];
    this.sampleIntervalMs = 1_000;
    this.segmentPeakMps = 0;
    this.activityBacked = false;
    this.lastFix = null;
    this.activityTrail = [];
    this.still = null;
    this.launch = null;
  }

  /** Core Motion keeps reporting below ground, where fixes are rare: feed its readings as they arrive. */
  noteActivity(at: number, mode: MotionMode): MotionMode | null {
    this.activityTrail.push({ t: at, mode });
    while (this.activityTrail.length > 0 && this.activityTrail[0].t < at - BLACKOUT_ACTIVITY_MS) this.activityTrail.shift();
    this.noteBlackout(at);
    return this.mode;
  }

  /** Feeds one fix and returns the current mode, null until there is enough movement to tell. */
  push(sample: MotionSample): MotionMode | null {
    if (!Number.isFinite(sample.timestamp)
      || (this.previous && sample.timestamp <= this.previous.timestamp)) return this.mode;
    if (sample.activity) this.noteActivity(sample.timestamp, sample.activity);
    const accurate = sample.accuracy == null || sample.accuracy <= MAX_ACCURACY_M;
    if (accurate) this.noteReturnFromBlackout(sample);
    else this.noteBlackout(sample.timestamp);
    const speed = accurate ? this.measureSpeed(sample) : null;
    const dt = this.previous ? Math.min(10_000, sample.timestamp - this.previous.timestamp) : 0;
    this.previous = sample;
    if (dt > 0) this.sampleIntervalMs += (dt - this.sampleIntervalMs) * 0.2;
    if (speed == null) return this.mode;

    const now = sample.timestamp;
    this.lastFix = { coordinates: sample.coordinates, t: now, speed };
    this.trackLaunch(sample, speed, now);
    this.history.push({ t: now, v: speed, activity: sample.activity ?? null });
    while (this.history.length > 0 && this.history[0].t < now - HISTORY_MS) this.history.shift();

    // Sparse background fixes need a longer window to see the same handful of samples.
    const confirmMs = Math.max(STOP_CONFIRM_MS, this.sampleIntervalMs * 2.5);
    const recent = this.history.filter(point => point.t >= now - confirmMs);
    const instant = median(recent.map(point => point.v));
    // A slower mode must be shown by one unbroken run: stop-and-go traffic never builds it up.
    const dopplerStopped = sample.speed != null && sample.speed >= 0 && sample.speed < STOP_SPEED_MPS;
    if (dopplerStopped && this.candidate && this.mode
      && MODE_RANK[this.candidate.mode] < MODE_RANK[this.mode]) this.candidate = null;
    if (instant < STOP_SPEED_MPS) {
      this.stoppedSince ??= recent[0]?.t ?? now;
    } else if (this.stoppedSince != null && instant >= RESUME_SPEED_MPS) {
      if (now - this.stoppedSince >= SEGMENT_STOP_MS) this.startSegment(now);
      else this.stopTimes = [...this.stopTimes.filter(time => time >= now - STOP_AND_GO_WINDOW_MS), now];
      this.stoppedSince = null;
    }

    if (this.stoppedSince == null && dt > 0) {
      this.segmentPeakMps = Math.max(this.segmentPeakMps, instant);
      this.vote(now, dt, instant);
    }
    return this.mode;
  }

  /** Pulling away from a long stop: rail takes seconds longer than a car to climb from a crawl to road speed. */
  private trackLaunch(sample: MotionSample, speed: number, now: number): void {
    if (sample.speed == null || sample.speed < 0) return;
    if (speed < STOP_SPEED_MPS) {
      this.still = { from: this.still?.from ?? now, to: now };
      this.launch = this.launch?.seconds != null ? this.launch : null;
      return;
    }
    if (this.still) {
      if (this.still.to - this.still.from >= LAUNCH_MIN_STILL_MS) this.launch = { startedAt: 0, seconds: null, recordedAt: now };
      this.still = null;
    }
    const launch = this.launch;
    if (!launch || launch.seconds != null) return;
    if (launch.startedAt === 0) {
      if (speed >= RAIL_RAMP_START_MPS) {
        launch.startedAt = now;
        launch.recordedAt = now;
      }
      return;
    }
    // Queue creeping before the real pull-away is not part of the climb.
    if (speed < RAIL_RAMP_START_MPS) {
      launch.startedAt = 0;
      return;
    }
    // A dropped stretch of fixes hides how fast the climb really was.
    if (now - launch.recordedAt > Math.max(3_000, this.sampleIntervalMs * 2.5)) {
      this.launch = null;
      return;
    }
    launch.recordedAt = now;
    if (speed >= RAIL_LAUNCH_SPEED_MPS) {
      // Fixes bracket the true ramp by up to one interval at each end; keep the lower bound.
      launch.seconds = Math.max(0, now - launch.startedAt - 2 * this.sampleIntervalMs) / 1000;
      launch.recordedAt = now;
    } else if (now - launch.startedAt > LAUNCH_GIVE_UP_MS) {
      this.launch = null;
    }
  }

  /** A car already recognised as a car keeps its mode through a tunnel; anyone else vanishing at speed is on rail. */
  private drivingIntoTunnel(lastSpeed: number): boolean {
    return this.mode === 'drive' && lastSpeed >= TUNNEL_ENTRY_MPS;
  }

  /** Phone lost GPS while the traveller was on foot or still, yet Core Motion feels a vehicle: a subway. */
  private noteBlackout(now: number): void {
    const fix = this.lastFix;
    if (!fix || this.mode === 'transit' || now - fix.t < BLACKOUT_MS || this.drivingIntoTunnel(fix.speed)) return;
    const readings = this.activityTrail.filter(point => point.t >= now - BLACKOUT_ACTIVITY_MS);
    const riding = readings.filter(point => point.mode === 'drive').length;
    if (readings.length >= 3 && riding >= readings.length * 0.6) {
      this.enter('transit', now);
      this.candidate = null;
    }
  }

  /** Without Core Motion the ride is only visible afterwards, as a jump too fast to have been walked. */
  private noteReturnFromBlackout(sample: MotionSample): void {
    const fix = this.lastFix;
    if (!fix) return;
    const gapMs = sample.timestamp - fix.t;
    if (gapMs < BLACKOUT_RETRO_MS || this.drivingIntoTunnel(fix.speed) || this.mode === 'transit') return;
    if (distanceMeters(fix.coordinates, sample.coordinates) / (gapMs / 1000) >= BLACKOUT_AVERAGE_MPS) {
      this.enter('transit', sample.timestamp);
      this.candidate = null;
      this.segmentStartAt = sample.timestamp;
    }
  }

  private enter(mode: MotionMode, at: number): void {
    this.mode = mode;
    this.modeSince = at;
  }

  /** After boarding, a pull-away as quick as a car's shows the traveller changed to the road. */
  private carLaunchSinceBoarding(): boolean {
    const launch = this.launch;
    return this.sampleIntervalMs <= RELIABLE_RAMP_INTERVAL_MS && launch != null && launch.seconds != null
      && launch.startedAt > this.modeSince && launch.seconds < CAR_LAUNCH_SECONDS;
  }

  /** Minutes at city speeds with no sign of rail: the ride has become a road vehicle. */
  private cityPaceSinceBoarding(now: number): boolean {
    if (now - this.modeSince < CITY_PACE_MS) return false;
    const moving = this.history.filter(point => point.t >= now - CITY_PACE_MS && point.v >= STOP_SPEED_MPS);
    return moving.length >= 20 && quantile(moving.map(point => point.v).sort((a, b) => a - b), 0.95) <= CITY_PACE_MAX_MPS;
  }

  private railLike(now: number): boolean {
    const launch = this.launch;
    if (!launch || launch.seconds == null || launch.seconds < RAIL_LAUNCH_SECONDS || now - launch.recordedAt > RAIL_MEMORY_MS) return false;
    const speeds = this.history.filter(point => point.t >= now - FEATURE_WINDOW_MS && point.v >= STOP_SPEED_MPS).map(point => point.v);
    return speeds.length >= 5 && median(speeds) >= RAIL_CRUISE_MPS;
  }

  private startSegment(now: number): void {
    this.segmentStartAt = now;
    this.segmentPeakMps = 0;
    this.candidate = null;
    this.stopTimes = [];
  }

  private measureSpeed(sample: MotionSample): number | null {
    const usable = this.positions.filter(point => point.timestamp >= sample.timestamp - POSITION_BASELINE_MS * 2);
    usable.push(sample);
    this.positions = usable;
    if (sample.speed != null && Number.isFinite(sample.speed) && sample.speed >= 0) {
      return sample.speed <= MAX_PLAUSIBLE_MPS ? sample.speed : null;
    }
    const anchor = usable.find(point => sample.timestamp - point.timestamp <= POSITION_BASELINE_MS * 1.5
      && sample.timestamp - point.timestamp >= POSITION_BASELINE_MS / 2);
    if (!anchor) return null;
    const seconds = (sample.timestamp - anchor.timestamp) / 1000;
    const metres = distanceMeters(anchor.coordinates, sample.coordinates);
    const noise = ((anchor.accuracy ?? 10) + (sample.accuracy ?? 10)) * 0.35;
    const speed = Math.max(0, metres - noise) / seconds;
    return speed <= MAX_PLAUSIBLE_MPS ? speed : null;
  }

  private evidence(now: number, instant: number): MotionMode | null {
    const from = Math.max(now - FEATURE_WINDOW_MS, this.segmentStartAt);
    const window = this.history.filter(point => point.t >= from && point.v >= STOP_SPEED_MPS);
    if (window.length < 5 || now - window[0].t < MIN_EVIDENCE_SPAN_MS) return null;
    const speeds = window.map(point => point.v).sort((a, b) => a - b);
    const mid = quantile(speeds, 0.5);
    const high = quantile(speeds, 0.9);
    const longHigh = this.recentPeakMps(now, HISTORY_MS);

    // Only a train reaches this speed, whatever Core Motion says about the carriage.
    if (mid >= HIGH_SPEED_RAIL_MPS) return 'transit';

    const activityVotes: Record<MotionMode, number> = { walk: 0, bicycle: 0, drive: 0, transit: 0 };
    let activityCount = 0;
    for (const point of window) {
      if (point.activity) {
        activityVotes[point.activity] += 1;
        activityCount += 1;
      }
    }
    const activity = activityCount >= window.length * 0.5
      ? (Object.keys(activityVotes) as MotionMode[]).find(mode => activityVotes[mode] >= activityCount * 0.7) ?? null
      : null;
    if (activity && high <= MODE_CEILING_MPS[activity] * 1.15) {
      this.activityBacked = true;
      return activity;
    }

    if (instant > MODE_CEILING_MPS.bicycle || high >= 13 || mid >= 9) return 'drive';
    if (mid >= 2.7) {
      if (high > 9.5) return 'drive';
      if (isRoadOrRail(this.mode) && longHigh > 9.5) return 'drive';
      // Crawling traffic minutes after motorway speed is still a vehicle, not a bike.
      if (this.recentPeakMps(now, 300_000) > MODE_CEILING_MPS.bicycle) return 'drive';
      return 'bicycle';
    }
    // Right after real road speed, only an ordinary walking pace means the traveller left the vehicle.
    if (isRoadOrRail(this.mode) && longHigh > 9.5 && (mid > 1.9 || high > 3.1)) return mid >= 2.7 ? 'drive' : null;
    if (high <= 3.1) {
      // Walking pace is steady; stop-and-go traffic or a slow bike oscillates.
      const spread = quantile(speeds, 0.9) - quantile(speeds, 0.1);
      if (this.mode !== 'walk' && this.mode != null && spread > 1.6) return this.mode;
      return 'walk';
    }
    if (high >= 7.5) return 'drive';
    return mid >= 1.9 ? 'bicycle' : null;
  }

  private vote(now: number, dtMs: number, instant: number): void {
    this.activityBacked = false;
    let evidence = this.evidence(now, instant);
    if (!evidence) return;
    // Fast, gently launched vehicles are rail; and once riding rail, road-speed evidence is the same ride.
    if (evidence === 'drive' && ((this.mode === 'transit' && !this.carLaunchSinceBoarding() && !this.cityPaceSinceBoarding(now)) || this.railLike(now))) {
      evidence = 'transit';
    }
    const seconds = dtMs / 1000;
    if (evidence === this.mode) {
      // Contradicting evidence fades twice as fast as it builds, so noise never accumulates into a switch.
      this.candidate = this.candidate && { ...this.candidate, seconds: this.candidate.seconds - seconds * 2 };
      if (this.candidate && this.candidate.seconds <= 0) this.candidate = null;
      return;
    }
    this.candidate = this.candidate?.mode === evidence
      ? { mode: evidence, seconds: this.candidate.seconds + seconds }
      : { mode: evidence, seconds };
    const threshold = this.switchThresholdSeconds(now, evidence, instant);
    // Core Motion reads steps and pedalling directly, so agreeing evidence needs less waiting.
    if (this.candidate.seconds >= (this.activityBacked ? Math.min(threshold, 10) : threshold)) {
      this.enter(evidence, now);
      this.candidate = null;
    }
  }

  private switchThresholdSeconds(now: number, next: MotionMode, instant: number): number {
    const current = this.mode;
    if (!current) return 4;
    if (instant > MODE_CEILING_MPS[current] && this.segmentPeakMps > MODE_CEILING_MPS[current]) return 3;
    const slower = MODE_RANK[next] < MODE_RANK[current];
    // Congestion bursts look like walking for a few seconds; parking and walking away lasts minutes.
    if (slower && isRoadOrRail(current) && this.recentPeakMps(now, HISTORY_MS) > 9.5) {
      const recentStops = this.stopTimes.filter(time => time >= now - STOP_AND_GO_WINDOW_MS).length;
      return Math.min(60, 30 + recentStops * 10);
    }
    if (now - this.segmentStartAt < 90_000) return 6;
    return slower ? 20 : 10;
  }

  private recentPeakMps(now: number, windowMs: number): number {
    return quantile(this.history.filter(point => point.t >= now - windowMs && point.v >= STOP_SPEED_MPS)
      .map(point => point.v).sort((a, b) => a - b), 0.95);
  }
}
