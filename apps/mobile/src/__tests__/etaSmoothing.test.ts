import { arrivalCountdownSeconds, smoothArrivalEstimate, type ArrivalEstimate } from '../utils/etaSmoothing';
import { etaSecondsFor } from '../utils/geo';
import { TravelModeClassifier } from '../utils/travelModeClassifier';
import { simulateJourney, type JourneyLeg } from './fixtures/journeySimulation';

const LEGS: JourneyLeg[] = [
  { kind: 'move', mode: 'walk', minutes: 6, cruise: 1.35, stopEvery: 120, wait: [30, 80] },
  { kind: 'move', mode: 'bicycle', minutes: 14, cruise: 4.6, stopEvery: 90, wait: [20, 60] },
  { kind: 'pause', minutes: 3 },
  { kind: 'move', mode: 'walk', minutes: 4, cruise: 1.35, stopEvery: 150, wait: [20, 50] },
];

function replay(seed: number) {
  const journey = simulateJourney(LEGS, { seed });
  const total = journey.reduce((sum, second) => sum + second.speed, 0);
  const classifier = new TravelModeClassifier();
  let travelled = 0;
  let estimate: ArrivalEstimate | null = null;
  let mode: ReturnType<TravelModeClassifier['push']> = null;
  let routeBias = 1;
  let noise = 0;
  const rows: { raw: number; smooth: number; truth: number }[] = [];
  journey.forEach((second, index) => {
    travelled += second.speed;
    if (!second.sample) return;
    const detected = classifier.push(second.sample);
    // Route refreshes disagree by a few percent and GPS fixes wobble by metres, like MapKit + CoreLocation.
    if (index % 120 === 0) routeBias = 1 + (((seed * 31 + index) % 17) - 8) / 100;
    noise = noise * 0.8 + (((index * 7919 + seed) % 41) - 20) * 0.6;
    const remainingM = Math.max(0, (total - travelled) * routeBias + noise);
    const raw = etaSecondsFor(remainingM, detected ?? 'walk');
    estimate = smoothArrivalEstimate(estimate, { etaSeconds: raw, nowMs: second.sample.timestamp, modeChanged: detected !== mode });
    mode = detected;
    if (index % 5 === 0) rows.push({ raw, smooth: arrivalCountdownSeconds(estimate, second.sample.timestamp) ?? raw, truth: journey.length - index });
  });
  return rows;
}

/** Minutes the display moves beyond a plain countdown: the back-and-forth travellers notice. */
function wastedMinuteMoves(values: readonly number[]): number {
  let moved = 0;
  for (let index = 1; index < values.length; index += 1) {
    moved += Math.abs(Math.ceil(values[index] / 60) - Math.ceil(values[index - 1] / 60));
  }
  return moved - Math.abs(Math.ceil(values[values.length - 1] / 60) - Math.ceil(values[0] / 60));
}

describe('smoothArrivalEstimate', () => {
  it('keeps the arrival instant still while moving at a steady pace', () => {
    let estimate = smoothArrivalEstimate(null, { etaSeconds: 600, nowMs: 0 });
    for (let second = 1; second <= 120; second += 1) {
      estimate = smoothArrivalEstimate(estimate, { etaSeconds: 600 - second, nowMs: second * 1000 });
    }
    expect(arrivalCountdownSeconds(estimate, 120_000)).toBeCloseTo(480, 0);
  });

  it('absorbs a red light without jumping, but shows a change of vehicle at once', () => {
    let estimate = smoothArrivalEstimate(null, { etaSeconds: 900, nowMs: 0 });
    estimate = smoothArrivalEstimate(estimate, { etaSeconds: 1500, nowMs: 5_000 });
    expect(arrivalCountdownSeconds(estimate, 5_000)).toBeLessThan(1_100);
    estimate = smoothArrivalEstimate(estimate, { etaSeconds: 300, nowMs: 10_000, modeChanged: true });
    expect(arrivalCountdownSeconds(estimate, 10_000)).toBe(300);
    estimate = smoothArrivalEstimate(estimate, { etaSeconds: 280, nowMs: 15_000 });
    expect(arrivalCountdownSeconds(estimate, 15_000)).toBe(280);
    // Once settled, a red light on the new vehicle is glided over again.
    estimate = smoothArrivalEstimate(estimate, { etaSeconds: 330, nowMs: 60_000 });
    expect(arrivalCountdownSeconds(estimate, 60_000)).toBeLessThan(310);
  });

  it('shows a calmer and no less accurate countdown than the raw estimate on a simulated walk-bike-rest-walk trip', () => {
    for (const seed of [11, 23, 37, 41, 59]) {
      const rows = replay(seed);
      const rawError = rows.reduce((sum, row) => sum + Math.abs(row.raw - row.truth), 0) / rows.length;
      const smoothError = rows.reduce((sum, row) => sum + Math.abs(row.smooth - row.truth), 0) / rows.length;
      expect(wastedMinuteMoves(rows.map(row => row.smooth))).toBeLessThan(wastedMinuteMoves(rows.map(row => row.raw)) / 2);
      expect(smoothError).toBeLessThanOrEqual(rawError * 1.05);
    }
  });
});
