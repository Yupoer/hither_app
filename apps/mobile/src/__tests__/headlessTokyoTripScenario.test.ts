const { runTokyoTrip } = require('../../test/headless/tokyo-trip.cjs');
const { World } = require('../../test/headless/world.cjs');
const { LEADER, PEER, GROUP_ID } = require('../../test/headless/backend.cjs');

type ClockObservation = { presentation: {
  route: { route: string };
  hosts: { testId?: string; acceptsInput: boolean; disabled: boolean }[];
  flockRows: { userId: string; lastUpdated: string; serverTimeOffsetMs: number; text: string }[];
} };

describe('Tokyo full App common-trip acceptance', () => {
  jest.setTimeout(600_000);

  it('preserves mixed-platform receiver notices, exact locations, two-day itinerary and abrupt offline restart', async () => {
    const summary = await runTokyoTrip({ output: process.env.HITHER_HEADLESS_TOKYO_OUTPUT, quiet: true });
    expect(summary.harnessFailure).toBeNull();
    expect(summary.steps).toBeGreaterThan(0);
    expect(summary.checks.filter((check: { pass: boolean }) => !check.pass)).toEqual([]);
  });

});
