import { rollCallDemoStartedAt, startRollCallDemo, stopRollCallDemo, subscribeRollCallDemo } from '../state/rollCallDemo';
import { buildRollCall } from '../utils/rollCall';
import { ROLL_CALL_DEMO_ORIGIN, rollCallDemoMembers } from '../utils/rollCallDemo';

const NOW = Date.parse('2026-12-12T03:00:00.000Z');
const arrivedAt = (seconds: number) =>
  buildRollCall(rollCallDemoMembers(seconds * 1000, NOW), ROLL_CALL_DEMO_ORIGIN.coordinates, NOW, 50);

describe('roll-call QA scenario', () => {
  it('starts with two arrived, one stale and three approaching, who arrive one at a time', () => {
    const start = arrivedAt(0);
    expect(start.total).toBe(6);
    expect(start.arrived.map(row => row.userId)).toEqual(['demo-a', 'demo-b']);
    expect(start.pending.map(row => row.status.kind)).toEqual(['away', 'away', 'away', 'stale']);
    expect(arrivedAt(4).arrived).toHaveLength(3);
    expect(arrivedAt(7).arrived).toHaveLength(4);
    expect(arrivedAt(10).arrived).toHaveLength(5);
    expect(arrivedAt(30).pending.map(row => row.userId)).toEqual(['demo-c']);
  });

  it('notifies the map when the scenario starts and stops', () => {
    const listener = jest.fn();
    const off = subscribeRollCallDemo(listener);
    startRollCallDemo(NOW);
    expect(rollCallDemoStartedAt()).toBe(NOW);
    stopRollCallDemo();
    expect(rollCallDemoStartedAt()).toBeNull();
    off();
    startRollCallDemo(NOW);
    expect(listener).toHaveBeenCalledTimes(2);
    stopRollCallDemo();
  });
});
