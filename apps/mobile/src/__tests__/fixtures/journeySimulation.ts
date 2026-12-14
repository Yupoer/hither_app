import type { MotionMode, MotionSample } from '../../utils/travelModeClassifier';

/** A leg of travel, or a pause in which the traveller keeps their current mode. */
export type JourneyLeg =
  | {
    kind: 'move';
    mode: MotionMode;
    minutes: number;
    /** Cruising speed in m/s. */
    cruise: number;
    /** Mean seconds between traffic lights / crossings; 0 disables. */
    stopEvery?: number;
    /** Wait range at each light, seconds. */
    wait?: [number, number];
    /** Stop-and-go congestion: speed swings between 0 and cruise. */
    congested?: boolean;
  }
  | { kind: 'pause'; minutes: number };

export interface SimulatedSecond {
  truth: MotionMode;
  speed: number;
  sample: MotionSample | null;
}

export interface SimulationOptions {
  seed: number;
  /** Feed medium/high-confidence Core Motion activity like the native bridge does. */
  motionActivity?: boolean;
  /** Seconds between delivered fixes; iOS throttles background delivery. */
  sampleEverySeconds?: number;
}

const ACCELERATION: Record<MotionMode, number> = { walk: 0.9, bicycle: 0.7, drive: 2.2 };
const JITTER: Record<MotionMode, number> = { walk: 0.12, bicycle: 0.45, drive: 0.9 };
const ORIGIN = { latitude: 25.0418, longitude: 121.5654 };
const METRES_PER_DEGREE = 111_320;

function seeded(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gaussian = () => {
    const u = Math.max(1e-9, next());
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
  };
  return { next, gaussian, between: (low: number, high: number) => low + (high - low) * next() };
}

/** Simulates one second-by-second journey with realistic iPhone GPS noise. */
export function simulateJourney(legs: readonly JourneyLeg[], options: SimulationOptions): SimulatedSecond[] {
  const random = seeded(options.seed);
  const seconds: SimulatedSecond[] = [];
  let east = 0;
  let north = 0;
  let heading = random.between(0, Math.PI * 2);
  let speed = 0;
  let mode: MotionMode = legs.find(leg => leg.kind === 'move')?.mode ?? 'walk';
  let activity: MotionMode | null = null;
  let outage = 0;
  let t = 0;
  const startMs = Date.UTC(2026, 11, 14, 1, 0, 0);

  let previousLeg: JourneyLeg | null = null;
  for (const leg of legs) {
    // Changing vehicle means parking, locking or boarding: a real stationary transfer.
    const transfer = leg.kind === 'move' && previousLeg?.kind === 'move' && previousLeg.mode !== leg.mode
      ? Math.round(random.between(15, 60)) : 0;
    previousLeg = leg;
    const length = Math.round(leg.minutes * 60) + transfer;
    let transferLeft = transfer;
    if (leg.kind === 'move' && transfer === 0) mode = leg.mode;
    let untilStop = leg.kind === 'move' && leg.stopEvery ? random.between(0.4, 1.6) * leg.stopEvery : Infinity;
    let waiting = 0;
    let jamLeft = 0;
    let jamMoving = false;
    let jamSpeed = 0;
    for (let second = 0; second < length; second += 1, t += 1) {
      let target = 0;
      if (transferLeft > 0) {
        transferLeft -= 1;
        if (transferLeft === 0 && leg.kind === 'move') mode = leg.mode;
      } else if (leg.kind === 'move') {
        if (waiting > 0) {
          waiting -= 1;
        } else if (untilStop <= 0) {
          const [low, high] = leg.wait ?? [20, 60];
          waiting = random.between(low, high);
          untilStop = random.between(0.4, 1.6) * (leg.stopEvery ?? Infinity);
        } else {
          untilStop -= 1;
          target = leg.cruise * (1 + JITTER[leg.mode] * random.gaussian() / Math.max(1, leg.cruise) * 2);
          if (leg.congested) {
            if (jamLeft <= 0) {
              jamMoving = !jamMoving;
              jamLeft = jamMoving ? random.between(5, 20) : random.between(5, 30);
              jamSpeed = random.between(0.25, 1) * leg.cruise;
            }
            jamLeft -= 1;
            target = jamMoving ? jamSpeed : 0;
          }
        }
        if (length - second < 6) target = 0;
      }
      const limit = ACCELERATION[mode];
      speed += Math.max(-limit * 1.4, Math.min(limit, Math.max(0, target) - speed));
      speed = Math.max(0, speed + (speed > 0.3 ? JITTER[mode] * 0.25 * random.gaussian() : 0));
      heading += random.gaussian() * (mode === 'walk' ? 0.12 : 0.05);
      east += Math.cos(heading) * speed;
      north += Math.sin(heading) * speed;

      if (options.motionActivity && t % 4 === 0) {
        const roll = random.next();
        if (speed < 0.3 && roll < 0.6) activity = null;
        else if (roll < 0.35) activity = null;
        else if (roll < 0.92) activity = mode;
        else activity = (['walk', 'bicycle', 'drive'] as const)[Math.floor(random.next() * 3)];
      }

      if (outage > 0) outage -= 1;
      else if (random.next() < 0.004) outage = Math.round(random.between(5, 25));
      let sample: MotionSample | null = null;
      if (outage === 0 && t % (options.sampleEverySeconds ?? 1) === 0) {
        const spike = random.next() < 0.02;
        const accuracy = spike ? random.between(40, 90) : random.between(4, 14) * (mode === 'drive' ? 1.2 : 1);
        const errorM = accuracy * 0.45;
        const noisyEast = east + random.gaussian() * errorM;
        const noisyNorth = north + random.gaussian() * errorM;
        const dopplerMissing = random.next() < (speed < 0.5 ? 0.5 : 0.08);
        sample = {
          coordinates: {
            latitude: ORIGIN.latitude + noisyNorth / METRES_PER_DEGREE,
            longitude: ORIGIN.longitude + noisyEast / (METRES_PER_DEGREE * Math.cos(ORIGIN.latitude * Math.PI / 180)),
          },
          timestamp: startMs + t * 1000,
          accuracy,
          speed: dopplerMissing ? -1 : Math.max(0, speed + random.gaussian() * (0.25 + speed * 0.03)),
          activity,
        };
      }
      seconds.push({ truth: mode, speed, sample });
    }
  }
  return seconds;
}

export interface ClassificationScore {
  accuracy: number;
  seconds: number;
  switches: number;
  /** Mode changes the traveller actually made. */
  trueSwitches: number;
}

/** Fraction of seconds whose classified mode matches the leg the traveller is on. */
export function scoreClassification(
  journey: readonly SimulatedSecond[],
  classify: (sample: MotionSample) => MotionMode | null,
  warmupSeconds = 20,
): ClassificationScore {
  let current: MotionMode | null = null;
  let correct = 0;
  let counted = 0;
  let switches = 0;
  let trueSwitches = 0;
  journey.forEach((second, index) => {
    if (index > 0 && journey[index - 1].truth !== second.truth) trueSwitches += 1;
    if (second.sample) {
      const next = classify(second.sample);
      if (current && next !== current) switches += 1;
      current = next;
    }
    if (index < warmupSeconds) return;
    counted += 1;
    if (current === second.truth) correct += 1;
  });
  return { accuracy: counted ? correct / counted : 0, seconds: counted, switches, trueSwitches };
}
