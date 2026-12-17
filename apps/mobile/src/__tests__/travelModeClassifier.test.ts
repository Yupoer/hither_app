import { TravelModeClassifier } from '../utils/travelModeClassifier';
import { scoreClassification, simulateJourney, type JourneyLeg } from './fixtures/journeySimulation';

const walk = (minutes: number): JourneyLeg => ({ kind: 'move', mode: 'walk', minutes, cruise: 1.35, stopEvery: 150, wait: [20, 70] });
const bike = (minutes: number): JourneyLeg => ({ kind: 'move', mode: 'bicycle', minutes, cruise: 4.8, stopEvery: 110, wait: [15, 55] });
const cityDrive = (minutes: number): JourneyLeg => ({ kind: 'move', mode: 'drive', minutes, cruise: 11, stopEvery: 80, wait: [15, 60] });
const bus = (minutes: number): JourneyLeg => ({ kind: 'move', mode: 'drive', minutes, cruise: 9.5, stopEvery: 55, wait: [20, 40] });
const highway = (minutes: number): JourneyLeg => ({ kind: 'move', mode: 'drive', minutes, cruise: 25 });
const trafficJam = (minutes: number): JourneyLeg => ({ kind: 'move', mode: 'drive', minutes, cruise: 5, congested: true });
const pause = (minutes: number): JourneyLeg => ({ kind: 'pause', minutes });
const errand = (minutes: number, radius = 300): JourneyLeg => ({ kind: 'wander', minutes, radius, errand: true, standEvery: 20 });
const stroll = (minutes: number, radius = 250): JourneyLeg => ({ kind: 'wander', minutes, radius, pace: 1.1, standEvery: 30 });
const metro = (minutes: number): JourneyLeg => ({ kind: 'move', mode: 'transit', minutes, cruise: 15, rail: { stationEvery: 130, dwell: [20, 35], underground: true } });
const commuterTrain = (minutes: number): JourneyLeg => ({ kind: 'move', mode: 'transit', minutes, cruise: 24, rail: { stationEvery: 260, dwell: [30, 70] } });
const highSpeedRail = (minutes: number): JourneyLeg => ({ kind: 'move', mode: 'transit', minutes, cruise: 80, rail: { stationEvery: 900, dwell: [60, 120] } });

const SCENARIOS: Record<string, readonly JourneyLeg[]> = {
  'bike in dense city lights': [walk(3), { kind: 'move', mode: 'bicycle', minutes: 15, cruise: 4.2, stopEvery: 60, wait: [20, 70] }, walk(2)],
  'walk, wait at bus stop, bus, walk': [walk(4), pause(3), bus(15), walk(5)],
  'bike with restroom break': [walk(2), bike(12), pause(6), bike(10), walk(3)],
  'highway, traffic jam, city': [walk(2), highway(8), trafficJam(5), cityDrive(6), walk(3)],
  'walk, bike, walk, drive, rest, walk': [walk(5), bike(8), walk(2), cityDrive(12), pause(5), walk(6)],
  'long walk with many crossings and a coffee stop': [walk(10), pause(8), walk(12)],
  'highway rest-area restroom: 300 m stroll, loops and stand-stills, then drive on': [cityDrive(2), highway(8), errand(5), highway(8), cityDrive(3)],
  'bike stop at a park, wander 300 m, ride on': [bike(10), errand(6), bike(10), walk(3)],
  'shopping mall stroll after the bus, then walk out': [bus(12), walk(3), stroll(15), walk(5)],
  'walk, metro underground, walk': [walk(5), metro(18), walk(6)],
  'walk, commuter train, station transfer, metro, walk': [walk(4), commuterTrain(20), walk(5), metro(12), walk(4)],
  'taxi, station concourse, high-speed rail, metro, walk': [cityDrive(10), stroll(8, 120), highSpeedRail(45), walk(4), metro(10), walk(5)],
  'full day: walk, bike, bus, metro, restroom, HSR, taxi, walk': [walk(4), bike(8), bus(10), metro(15), errand(4, 200), highSpeedRail(30), cityDrive(10), walk(5)],
  'scooter-paced bike then park walk': [{ kind: 'move', mode: 'bicycle', minutes: 9, cruise: 6.5, stopEvery: 140, wait: [10, 40] }, walk(7)],
};

const SEEDS = Array.from({ length: 20 }, (_, index) => 1_000 + index * 7_919);

function runScenario(legs: readonly JourneyLeg[], motionActivity: boolean, sampleEverySeconds = 1) {
  return SEEDS.map(seed => {
    const journey = simulateJourney(legs, { seed, motionActivity, sampleEverySeconds });
    const classifier = new TravelModeClassifier();
    return scoreClassification(journey, sample => classifier.push(sample), 20,
      motionActivity ? (at, mode) => classifier.noteActivity(at, mode) : undefined);
  });
}

const isUnderground = (legs: readonly JourneyLeg[]) => legs.some(leg => leg.kind === 'move' && leg.rail?.underground);

describe('TravelModeClassifier on simulated mixed journeys', () => {
  const summary: { scenario: string; variant: string; mean: number; worst: number; switches: number; trueSwitches: number }[] = [];

  afterAll(() => {
    // Printed so the accuracy can be read straight from the test run.
    console.log(summary.map(row => `${row.variant.padEnd(21)} mean ${(row.mean * 100).toFixed(1)}%  worst ${(row.worst * 100).toFixed(1)}%  switches ${row.switches.toFixed(1)}/${row.trueSwitches}  ${row.scenario}`).join('\n'));
  });

  const variants = [
    { label: 'GPS only', motionActivity: false, every: 1 },
    { label: 'GPS + Core Motion', motionActivity: true, every: 1 },
    { label: 'GPS 3 s + Core Motion', motionActivity: true, every: 3 },
  ];
  for (const variant of variants) {
    for (const [name, legs] of Object.entries(SCENARIOS)) {
      // Below ground GPS is gone, and without Core Motion nothing says the traveller is riding.
      const blind = !variant.motionActivity && isUnderground(legs);
      it(`${variant.label}: ${name} is classified ≥ ${blind ? 80 : 90}% of the time`, () => {
        const scores = runScenario(legs, variant.motionActivity, variant.every);
        const mean = scores.reduce((sum, score) => sum + score.accuracy, 0) / scores.length;
        const worst = Math.min(...scores.map(score => score.accuracy));
        const switches = scores.reduce((sum, score) => sum + score.switches, 0) / scores.length;
        const trueSwitches = scores[0].trueSwitches;
        summary.push({ scenario: name, variant: variant.label, mean, worst, switches, trueSwitches });
        expect(mean).toBeGreaterThanOrEqual(blind ? 0.8 : 0.9);
        expect(worst).toBeGreaterThanOrEqual(blind ? 0.65 : 0.85);
        // Lights, crossings and rest stops must not make the mode flap; each errand may legitimately
        // step to walking and back, and each rail leg may blip once while speed climbs.
        const errands = legs.filter(leg => leg.kind === 'wander' && leg.errand).length;
        const railLegs = legs.filter(leg => leg.kind === 'move' && leg.rail).length;
        expect(switches).toBeLessThanOrEqual(trueSwitches + 1 + errands * 2 + railLegs);
      });
    }
  }
});

describe('TravelModeClassifier pauses', () => {
  it('keeps the driving mode through a long red light and a rest stop', () => {
    const classifier = new TravelModeClassifier();
    const modes = simulateJourney([cityDrive(3), pause(6)], { seed: 42 })
      .flatMap(second => second.sample ? [classifier.push(second.sample)] : []);
    expect(modes.at(-1)).toBe('drive');
    expect(new Set(modes.slice(60))).toEqual(new Set(['drive']));
  });
});
