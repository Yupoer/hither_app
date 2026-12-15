import type { MotionMode, MotionSample } from '../../utils/travelModeClassifier';

/** A leg of travel, a pause, or a stroll inside a small area (restroom, shop, station concourse). */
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
    /**
     * Scheduled stops (metro, train): fixed dwell at regular intervals instead of random lights.
     * `underground` drops GPS for most of each ride between stations.
     */
    rail?: { stationEvery: number; dwell: [number, number]; underground?: boolean };
  }
  | { kind: 'pause'; minutes: number }
  | {
    kind: 'wander';
    minutes: number;
    /** Metres around the starting point the traveller stays within. */
    radius: number;
    /**
     * An errand inside a longer trip (restroom, snack, parking): the traveller walks around
     * but is still on the trip's vehicle, so the trip's mode stays the truth.
     */
    errand?: boolean;
    /** Walking speed while strolling, m/s. */
    pace?: number;
    /** Mean seconds between standing still (queueing, looking around, washing hands). */
    standEvery?: number;
  };

export interface SimulatedSecond {
  truth: MotionMode;
  /** A second reading that cannot be told apart from the truth by GPS alone (errand on foot, surface rail). */
  alsoAccepted?: MotionMode;
  speed: number;
  sample: MotionSample | null;
  /** Core Motion reading delivered this second, independent of GPS. */
  activity: MotionMode | null;
}

export interface SimulationOptions {
  seed: number;
  /** Feed medium/high-confidence Core Motion activity like the native bridge does. */
  motionActivity?: boolean;
  /** Seconds between delivered fixes; iOS throttles background delivery. */
  sampleEverySeconds?: number;
}

const ACCELERATION: Record<MotionMode, number> = { walk: 0.9, bicycle: 0.7, drive: 2.2, transit: 1.1 };
const JITTER: Record<MotionMode, number> = { walk: 0.12, bicycle: 0.45, drive: 0.9, transit: 0.25 };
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
  let activity: MotionMode | null = null;
  let outage = 0;
  let t = 0;
  const startMs = Date.UTC(2026, 11, 14, 1, 0, 0);

  const legMode = (leg: JourneyLeg): MotionMode | null => leg.kind === 'move' ? leg.mode : leg.kind === 'wander' && !leg.errand ? 'walk' : null;
  let mode: MotionMode = legs.map(legMode).find((candidate): candidate is MotionMode => candidate != null) ?? 'walk';
  let previousLeg: JourneyLeg | null = null;
  for (const leg of legs) {
    // Changing vehicle means parking, locking, boarding or walking to a platform: a real stationary transfer.
    const incoming = legMode(leg);
    const outgoing = previousLeg && legMode(previousLeg);
    const transfer = incoming && outgoing && incoming !== outgoing ? Math.round(random.between(15, 60)) : 0;
    previousLeg = leg;
    const length = Math.round(leg.minutes * 60) + transfer;
    let transferLeft = transfer;
    if (incoming && transfer === 0) mode = incoming;
    const rail = leg.kind === 'move' ? leg.rail : undefined;
    const scheduleStop = () => leg.kind === 'move'
      ? random.between(0.4, 1.6) * (rail?.stationEvery ?? leg.stopEvery ?? Infinity) * (rail ? 0.75 : 1) : Infinity;
    let untilStop = leg.kind === 'move' && (leg.stopEvery || rail) ? scheduleStop() : Infinity;
    let waiting = 0;
    let jamLeft = 0;
    let jamMoving = false;
    let jamSpeed = 0;
    // A surface train at 24 m/s is indistinguishable from a motorway car by speed alone.
    const alsoAccepted: MotionMode | undefined = leg.kind === 'wander' && leg.errand ? 'walk'
      : rail && !rail.underground && leg.kind === 'move' && leg.cruise < 36 ? 'drive' : undefined;
    const centre = { east, north };
    let waypoint = { east, north };
    let standing = 0;
    let untilStand = leg.kind === 'wander' ? random.between(0.4, 1.6) * (leg.standEvery ?? 25) : Infinity;
    for (let second = 0; second < length; second += 1, t += 1) {
      let target = 0;
      let steering = false;
      if (transferLeft > 0) {
        transferLeft -= 1;
        if (transferLeft === 0 && incoming) mode = incoming;
      } else if (leg.kind === 'move') {
        if (waiting > 0) {
          waiting -= 1;
        } else if (untilStop <= 0) {
          const [low, high] = rail?.dwell ?? leg.wait ?? [20, 60];
          waiting = random.between(low, high);
          untilStop = scheduleStop();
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
      } else if (leg.kind === 'wander') {
        // Strolling inside a small area: head for random spots within the radius, pause now and then.
        if (standing > 0) {
          standing -= 1;
        } else if (untilStand <= 0) {
          standing = random.between(4, 40);
          untilStand = random.between(0.4, 1.6) * (leg.standEvery ?? 25);
        } else {
          untilStand -= 1;
          if (Math.hypot(waypoint.east - east, waypoint.north - north) < 4) {
            // Short hops around the spot, kept inside the radius: loops and doubling back, not a march.
            const angle = random.between(0, Math.PI * 2);
            const hop = random.between(15, 90);
            const candidate = { east: east + Math.cos(angle) * hop, north: north + Math.sin(angle) * hop };
            const out = Math.hypot(candidate.east - centre.east, candidate.north - centre.north);
            waypoint = out <= leg.radius ? candidate : { east: centre.east + (candidate.east - centre.east) * leg.radius / out * 0.8,
              north: centre.north + (candidate.north - centre.north) * leg.radius / out * 0.8 };
          }
          steering = true;
          target = (leg.pace ?? 1.2) * (1 + 0.2 * random.gaussian());
        }
      }
      const physical: MotionMode = leg.kind === 'wander' ? 'walk' : mode;
      const limit = ACCELERATION[physical];
      speed += Math.max(-limit * 1.4, Math.min(limit, Math.max(0, target) - speed));
      speed = Math.max(0, speed + (speed > 0.3 ? JITTER[physical] * 0.25 * random.gaussian() : 0));
      if (steering) {
        const wanted = Math.atan2(waypoint.north - north, waypoint.east - east);
        const turn = Math.atan2(Math.sin(wanted - heading), Math.cos(wanted - heading));
        heading += Math.max(-0.5, Math.min(0.5, turn)) + random.gaussian() * 0.2;
      } else {
        heading += random.gaussian() * (physical === 'walk' ? 0.12 : 0.05);
      }
      east += Math.cos(heading) * speed;
      north += Math.sin(heading) * speed;

      if (options.motionActivity && t % 4 === 0) {
        const roll = random.next();
        // Core Motion reports "automotive" for every wheeled vehicle, trains included.
        const reported: MotionMode = physical === 'transit' ? 'drive' : physical;
        if (speed < 0.3 && roll < 0.6) activity = null;
        else if (roll < 0.35) activity = null;
        else if (roll < 0.92) activity = reported;
        else activity = (['walk', 'bicycle', 'drive'] as const)[Math.floor(random.next() * 3)];
      }

      const underground = Boolean(rail?.underground) && transferLeft === 0 && length - second > 8;
      if (outage > 0) outage -= 1;
      else if (random.next() < 0.004) outage = Math.round(random.between(5, 25));
      let sample: MotionSample | null = null;
      if (outage === 0 && t % (options.sampleEverySeconds ?? 1) === 0) {
        const spike = random.next() < 0.02;
        // Below ground iOS only has cell and wifi guesses: wide, jumpy, and occasionally overconfident.
        const lying = underground && random.next() < 0.03;
        const accuracy = underground ? (lying ? random.between(40, 64) : random.between(70, 600))
          : spike ? random.between(40, 90) : random.between(4, 14) * (physical === 'drive' || physical === 'transit' ? 1.2 : 1);
        const errorM = lying ? 160 : accuracy * 0.45;
        const noisyEast = east + random.gaussian() * errorM;
        const noisyNorth = north + random.gaussian() * errorM;
        const dopplerMissing = underground || random.next() < (speed < 0.5 ? 0.5 : 0.08);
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
        if (underground && random.next() < 0.85) sample = null;
      }
      seconds.push({ truth: mode, alsoAccepted, speed, sample, activity: options.motionActivity && t % 4 === 0 ? activity : null });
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
  observeActivity?: (timestampMs: number, mode: MotionMode) => MotionMode | null,
): ClassificationScore {
  let current: MotionMode | null = null;
  let correct = 0;
  let counted = 0;
  let switches = 0;
  let trueSwitches = 0;
  journey.forEach((second, index) => {
    if (index > 0 && journey[index - 1].truth !== second.truth) trueSwitches += 1;
    if (second.activity && observeActivity) {
      const next = observeActivity(Date.UTC(2026, 11, 14, 1, 0, 0) + index * 1000, second.activity);
      if (next && current && next !== current) switches += 1;
      if (next) current = next;
    }
    if (second.sample) {
      const next = classify(second.sample);
      if (current && next !== current) switches += 1;
      current = next;
    }
    if (index < warmupSeconds) return;
    counted += 1;
    if (current === second.truth || (current != null && current === second.alsoAccepted)) correct += 1;
  });
  return { accuracy: counted ? correct / counted : 0, seconds: counted, switches, trueSwitches };
}
