import { TravelModeClassifier } from '../utils/travelModeClassifier';
import { scoreClassification, simulateJourney, type JourneyLeg } from './fixtures/journeySimulation';

const walk = (minutes: number): JourneyLeg => ({ kind: 'move', mode: 'walk', minutes, cruise: 1.35, stopEvery: 150, wait: [20, 70] });
const bike = (minutes: number): JourneyLeg => ({ kind: 'move', mode: 'bicycle', minutes, cruise: 4.8, stopEvery: 110, wait: [15, 55] });
const cityDrive = (minutes: number): JourneyLeg => ({ kind: 'move', mode: 'drive', minutes, cruise: 11, stopEvery: 80, wait: [15, 60] });
const bus = (minutes: number): JourneyLeg => ({ kind: 'move', mode: 'drive', minutes, cruise: 9.5, stopEvery: 55, wait: [20, 40] });
const highway = (minutes: number): JourneyLeg => ({ kind: 'move', mode: 'drive', minutes, cruise: 25 });
const trafficJam = (minutes: number): JourneyLeg => ({ kind: 'move', mode: 'drive', minutes, cruise: 5, congested: true });
const pause = (minutes: number): JourneyLeg => ({ kind: 'pause', minutes });

const SCENARIOS: Record<string, readonly JourneyLeg[]> = {
  'bike in dense city lights': [walk(3), { kind: 'move', mode: 'bicycle', minutes: 15, cruise: 4.2, stopEvery: 60, wait: [20, 70] }, walk(2)],
  'walk, wait at bus stop, bus, walk': [walk(4), pause(3), bus(15), walk(5)],
  'bike with restroom break': [walk(2), bike(12), pause(6), bike(10), walk(3)],
  'highway, traffic jam, city': [walk(2), highway(8), trafficJam(5), cityDrive(6), walk(3)],
  'walk, bike, walk, drive, rest, walk': [walk(5), bike(8), walk(2), cityDrive(12), pause(5), walk(6)],
  'long walk with many crossings and a coffee stop': [walk(10), pause(8), walk(12)],
  'scooter-paced bike then park walk': [{ kind: 'move', mode: 'bicycle', minutes: 9, cruise: 6.5, stopEvery: 140, wait: [10, 40] }, walk(7)],
};

const SEEDS = Array.from({ length: 20 }, (_, index) => 1_000 + index * 7_919);

function runScenario(legs: readonly JourneyLeg[], motionActivity: boolean, sampleEverySeconds = 1) {
  return SEEDS.map(seed => {
    const journey = simulateJourney(legs, { seed, motionActivity, sampleEverySeconds });
    const classifier = new TravelModeClassifier();
    return scoreClassification(journey, sample => classifier.push(sample));
  });
}

describe('TravelModeClassifier on simulated mixed journeys', () => {
  const summary: { scenario: string; variant: string; mean: number; worst: number; switches: number; trueSwitches: number }[] = [];

  afterAll(() => {
    // Printed so the accuracy can be read straight from the test run.
    console.log(summary.map(row => `${row.variant.padEnd(18)} mean ${(row.mean * 100).toFixed(1)}%  worst ${(row.worst * 100).toFixed(1)}%  switches ${row.switches.toFixed(1)}/${row.trueSwitches}  ${row.scenario}`).join('\n'));
  });

  const variants = [
    { label: 'GPS only', motionActivity: false, every: 1 },
    { label: 'GPS + Core Motion', motionActivity: true, every: 1 },
    { label: 'GPS every 3 s', motionActivity: false, every: 3 },
  ];
  for (const variant of variants) {
    for (const [name, legs] of Object.entries(SCENARIOS)) {
      it(`${variant.label}: ${name} is classified ≥ 90% of the time`, () => {
        const scores = runScenario(legs, variant.motionActivity, variant.every);
        const mean = scores.reduce((sum, score) => sum + score.accuracy, 0) / scores.length;
        const worst = Math.min(...scores.map(score => score.accuracy));
        const switches = scores.reduce((sum, score) => sum + score.switches, 0) / scores.length;
        const trueSwitches = scores[0].trueSwitches;
        summary.push({ scenario: name, variant: variant.label, mean, worst, switches, trueSwitches });
        expect(mean).toBeGreaterThanOrEqual(0.9);
        expect(worst).toBeGreaterThanOrEqual(0.85);
        // Red lights, crossings and rest stops must not make the mode flap.
        expect(switches).toBeLessThanOrEqual(trueSwitches + 1);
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
