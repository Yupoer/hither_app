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

function quantileIndex(length: number, q: number): number {
  return Math.min(length - 1, Math.max(0, Math.round(q * (length - 1))));
}

function insertionSortPrefix(values: number[], length: number): void {
  for (let i = 1; i < length; i += 1) {
    const current = values[i];
    let j = i - 1;
    while (j >= 0 && values[j] > current) {
      values[j + 1] = values[j];
      j -= 1;
    }
    values[j + 1] = current;
  }
}

function quantilePrefix(sorted: readonly number[], length: number, q: number): number {
  if (length === 0) return 0;
  return sorted[quantileIndex(length, q)];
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
  private historyHead = 0;
  private head300 = 0;
  private head150 = 0;
  private moving600 = 0;
  private above95_600 = 0;
  private moving300 = 0;
  private above125_300 = 0;
  private moving150 = 0;
  private above170_150 = 0;
  private previous: MotionSample | null = null;
  private positions: MotionSample[] = [];
  private positionsHead = 0;
  private candidate: { mode: MotionMode; seconds: number } | null = null;
  private mode: MotionMode | null = null;
  private modeSince = 0;
  private stoppedSince: number | null = null;
  private segmentStartAt = 0;
  private stopTimes: number[] = [];
  private stopTimesHead = 0;
  private sampleIntervalMs = 1_000;
  private activityBacked = false;
  private segmentPeakMps = 0;
  private lastFix: { coordinates: Coordinates; t: number; speed: number } | null = null;
  private activityTrail: { t: number; mode: MotionMode }[] = [];
  private activityHead = 0;
  private still: { from: number; to: number } | null = null;
  private launch: { startedAt: number; seconds: number | null; recordedAt: number } | null = null;
  private scratch: number[] = [];

  reset(): void {
    this.history = [];
    this.historyHead = 0;
    this.head300 = 0;
    this.head150 = 0;
    this.moving600 = 0;
    this.above95_600 = 0;
    this.moving300 = 0;
    this.above125_300 = 0;
    this.moving150 = 0;
    this.above170_150 = 0;
    this.previous = null;
    this.positions = [];
    this.positionsHead = 0;
    this.candidate = null;
    this.mode = null;
    this.modeSince = 0;
    this.stoppedSince = null;
    this.segmentStartAt = 0;
    this.stopTimes = [];
    this.stopTimesHead = 0;
    this.sampleIntervalMs = 1_000;
    this.segmentPeakMps = 0;
    this.activityBacked = false;
    this.lastFix = null;
    this.activityTrail = [];
    this.activityHead = 0;
    this.still = null;
    this.launch = null;
    this.scratch = [];
  }

  /** Core Motion keeps reporting below ground, where fixes are rare: feed its readings as they arrive. */
  noteActivity(at: number, mode: MotionMode): MotionMode | null {
    this.activityTrail.push({ t: at, mode });
    const cutoff = at - BLACKOUT_ACTIVITY_MS;
    while (this.activityHead < this.activityTrail.length && this.activityTrail[this.activityHead].t < cutoff) {
      this.activityHead += 1;
    }
    if (this.activityHead >= 128 && this.activityHead * 2 >= this.activityTrail.length) {
      this.activityTrail = this.activityTrail.slice(this.activityHead);
      this.activityHead = 0;
    }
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
    if (speed >= STOP_SPEED_MPS) {
      this.moving600 += 1;
      if (speed > 9.5) this.above95_600 += 1;
      this.moving300 += 1;
      if (speed > MODE_CEILING_MPS.bicycle) this.above125_300 += 1;
      this.moving150 += 1;
      if (speed > CITY_PACE_MAX_MPS) this.above170_150 += 1;
    }
    const cutoff600 = now - HISTORY_MS;
    while (this.historyHead < this.history.length && this.history[this.historyHead].t < cutoff600) {
      const evicted = this.history[this.historyHead].v;
      if (evicted >= STOP_SPEED_MPS) {
        this.moving600 -= 1;
        if (evicted > 9.5) this.above95_600 -= 1;
      }
      this.historyHead += 1;
    }
    const cutoff300 = now - 300_000;
    while (this.head300 < this.history.length && this.history[this.head300].t < cutoff300) {
      const evicted = this.history[this.head300].v;
      if (evicted >= STOP_SPEED_MPS) {
        this.moving300 -= 1;
        if (evicted > MODE_CEILING_MPS.bicycle) this.above125_300 -= 1;
      }
      this.head300 += 1;
    }
    const cutoff150 = now - CITY_PACE_MS;
    while (this.head150 < this.history.length && this.history[this.head150].t < cutoff150) {
      const evicted = this.history[this.head150].v;
      if (evicted >= STOP_SPEED_MPS) {
        this.moving150 -= 1;
        if (evicted > CITY_PACE_MAX_MPS) this.above170_150 -= 1;
      }
      this.head150 += 1;
    }
    if (this.historyHead >= 256 && this.historyHead * 2 >= this.history.length) {
      const drop = this.historyHead;
      this.history = this.history.slice(drop);
      this.historyHead = 0;
      this.head300 -= drop;
      this.head150 -= drop;
    }

    // Sparse background fixes need a longer window to see the same handful of samples.
    const confirmCutoff = now - Math.max(STOP_CONFIRM_MS, this.sampleIntervalMs * 2.5);
    const scratch = this.scratch;
    let recentCount = 0;
    let oldestRecentT = now;
    for (let i = this.history.length - 1; i >= this.historyHead; i -= 1) {
      const point = this.history[i];
      if (point.t < confirmCutoff) break;
      oldestRecentT = point.t;
      scratch[recentCount] = point.v;
      recentCount += 1;
    }
    insertionSortPrefix(scratch, recentCount);
    const instant = quantilePrefix(scratch, recentCount, 0.5);
    // A slower mode must be shown by one unbroken run: stop-and-go traffic never builds it up.
    const dopplerStopped = sample.speed != null && sample.speed >= 0 && sample.speed < STOP_SPEED_MPS;
    if (dopplerStopped && this.candidate && this.mode
      && MODE_RANK[this.candidate.mode] < MODE_RANK[this.mode]) this.candidate = null;
    if (instant < STOP_SPEED_MPS) {
      this.stoppedSince ??= oldestRecentT;
    } else if (this.stoppedSince != null && instant >= RESUME_SPEED_MPS) {
      if (now - this.stoppedSince >= SEGMENT_STOP_MS) this.startSegment(now);
      else {
        const stopCutoff = now - STOP_AND_GO_WINDOW_MS;
        while (this.stopTimesHead < this.stopTimes.length && this.stopTimes[this.stopTimesHead] < stopCutoff) {
          this.stopTimesHead += 1;
        }
        this.stopTimes.push(now);
      }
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
    const cutoff = now - BLACKOUT_ACTIVITY_MS;
    let readings = 0;
    let riding = 0;
    for (let i = this.activityTrail.length - 1; i >= this.activityHead; i -= 1) {
      const point = this.activityTrail[i];
      // Not sorted: live readings are stamped with the wall clock, fixes with their own.
      if (point.t < cutoff) continue;
      readings += 1;
      if (point.mode === 'drive') riding += 1;
    }
    if (readings >= 3 && riding >= readings * 0.6) {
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
    return this.moving150 >= 20 && this.above170_150 < this.moving150 - quantileIndex(this.moving150, 0.95);
  }

  private railLike(now: number): boolean {
    const launch = this.launch;
    if (!launch || launch.seconds == null || launch.seconds < RAIL_LAUNCH_SECONDS || now - launch.recordedAt > RAIL_MEMORY_MS) return false;
    const cutoff = now - FEATURE_WINDOW_MS;
    const scratch = this.scratch;
    let count = 0;
    for (let i = this.history.length - 1; i >= this.historyHead; i -= 1) {
      const point = this.history[i];
      if (point.t < cutoff) break;
      if (point.v >= STOP_SPEED_MPS) {
        scratch[count] = point.v;
        count += 1;
      }
    }
    if (count < 5) return false;
    insertionSortPrefix(scratch, count);
    return quantilePrefix(scratch, count, 0.5) >= RAIL_CRUISE_MPS;
  }

  private startSegment(now: number): void {
    this.segmentStartAt = now;
    this.segmentPeakMps = 0;
    this.candidate = null;
    this.stopTimes = [];
    this.stopTimesHead = 0;
  }

  private measureSpeed(sample: MotionSample): number | null {
    const cutoff = sample.timestamp - POSITION_BASELINE_MS * 2;
    while (this.positionsHead < this.positions.length && this.positions[this.positionsHead].timestamp < cutoff) {
      this.positionsHead += 1;
    }
    this.positions.push(sample);
    if (this.positionsHead >= 64 && this.positionsHead * 2 >= this.positions.length) {
      this.positions = this.positions.slice(this.positionsHead);
      this.positionsHead = 0;
    }
    if (sample.speed != null && Number.isFinite(sample.speed) && sample.speed >= 0) {
      return sample.speed <= MAX_PLAUSIBLE_MPS ? sample.speed : null;
    }
    let anchor: MotionSample | null = null;
    const maxAge = POSITION_BASELINE_MS * 1.5;
    const minAge = POSITION_BASELINE_MS / 2;
    for (let i = this.positionsHead; i < this.positions.length; i += 1) {
      const age = sample.timestamp - this.positions[i].timestamp;
      if (age <= maxAge && age >= minAge) {
        anchor = this.positions[i];
        break;
      }
    }
    if (!anchor) return null;
    const seconds = (sample.timestamp - anchor.timestamp) / 1000;
    const metres = distanceMeters(anchor.coordinates, sample.coordinates);
    const noise = ((anchor.accuracy ?? 10) + (sample.accuracy ?? 10)) * 0.35;
    const speed = Math.max(0, metres - noise) / seconds;
    return speed <= MAX_PLAUSIBLE_MPS ? speed : null;
  }

  private evidence(now: number, instant: number): MotionMode | null {
    const from = Math.max(now - FEATURE_WINDOW_MS, this.segmentStartAt);
    const scratch = this.scratch;
    let count = 0;
    let oldestT = now;
    let walkVotes = 0;
    let bicycleVotes = 0;
    let driveVotes = 0;
    let transitVotes = 0;
    let activityCount = 0;
    for (let i = this.history.length - 1; i >= this.historyHead; i -= 1) {
      const point = this.history[i];
      if (point.t < from) break;
      if (point.v < STOP_SPEED_MPS) continue;
      oldestT = point.t;
      scratch[count] = point.v;
      count += 1;
      if (point.activity === 'walk') { walkVotes += 1; activityCount += 1; }
      else if (point.activity === 'bicycle') { bicycleVotes += 1; activityCount += 1; }
      else if (point.activity === 'drive') { driveVotes += 1; activityCount += 1; }
      else if (point.activity === 'transit') { transitVotes += 1; activityCount += 1; }
    }
    if (count < 5 || now - oldestT < MIN_EVIDENCE_SPAN_MS) return null;
    insertionSortPrefix(scratch, count);
    const mid = quantilePrefix(scratch, count, 0.5);
    const high = quantilePrefix(scratch, count, 0.9);

    // Only a train reaches this speed, whatever Core Motion says about the carriage.
    if (mid >= HIGH_SPEED_RAIL_MPS) return 'transit';

    let activity: MotionMode | null = null;
    if (activityCount >= count * 0.5) {
      const majority = activityCount * 0.7;
      if (walkVotes >= majority) activity = 'walk';
      else if (bicycleVotes >= majority) activity = 'bicycle';
      else if (driveVotes >= majority) activity = 'drive';
      else if (transitVotes >= majority) activity = 'transit';
    }
    if (activity && high <= MODE_CEILING_MPS[activity] * 1.15) {
      this.activityBacked = true;
      return activity;
    }

    if (instant > MODE_CEILING_MPS.bicycle || high >= 13 || mid >= 9) return 'drive';
    if (mid >= 2.7) {
      if (high > 9.5) return 'drive';
      if (isRoadOrRail(this.mode) && this.peak600Exceeds95()) return 'drive';
      // Crawling traffic minutes after motorway speed is still a vehicle, not a bike.
      if (this.peak300ExceedsBicycleCeiling()) return 'drive';
      return 'bicycle';
    }
    // Right after real road speed, only an ordinary walking pace means the traveller left the vehicle.
    if (isRoadOrRail(this.mode) && (mid > 1.9 || high > 3.1) && this.peak600Exceeds95()) {
      return mid >= 2.7 ? 'drive' : null;
    }
    if (high <= 3.1) {
      // Walking pace is steady; stop-and-go traffic or a slow bike oscillates.
      const spread = high - quantilePrefix(scratch, count, 0.1);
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
    if (slower && isRoadOrRail(current) && this.peak600Exceeds95()) {
      const stopCutoff = now - STOP_AND_GO_WINDOW_MS;
      let recentStops = 0;
      for (let i = this.stopTimes.length - 1; i >= this.stopTimesHead; i -= 1) {
        if (this.stopTimes[i] < stopCutoff) break;
        recentStops += 1;
      }
      return Math.min(60, 30 + recentStops * 10);
    }
    if (now - this.segmentStartAt < 90_000) return 6;
    return slower ? 20 : 10;
  }

  private peak600Exceeds95(): boolean {
    return this.moving600 > 0 && this.above95_600 >= this.moving600 - quantileIndex(this.moving600, 0.95);
  }

  private peak300ExceedsBicycleCeiling(): boolean {
    return this.moving300 > 0 && this.above125_300 >= this.moving300 - quantileIndex(this.moving300, 0.95);
  }
}
