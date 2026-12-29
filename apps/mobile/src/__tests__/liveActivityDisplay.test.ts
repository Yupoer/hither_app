import React from 'react';
const mockListeners = new Set<() => void>();
const mockApp = { currentState: 'active', addEventListener: (_: string, callback: () => void) => {
  mockListeners.add(callback); return { remove: () => mockListeners.delete(callback) };
} };
const mockNative = {
  endGroupActivity: jest.fn(async () => {}), endAllGroupActivities: jest.fn(async () => {}),
  completeGroupActivity: jest.fn(async () => {}),
  startGroupActivity: jest.fn(async () => ({ activityId: 'activity' })),
  listGroupActivities: jest.fn(async () => []), updateGroupActivity: jest.fn(async () => {}),
  observeExistingActivities: jest.fn(async () => {}),
  addPushTokenListener: () => ({ remove() {} }), addPushToStartTokenListener: () => ({ remove() {} }),
  startPushToStartTokenObservation: jest.fn(async () => {}),
};
let mockUser: { id: string } | null = null;
const mockPersistSession = jest.fn(async (..._args: unknown[]) => {});
const mockDeleteMySessions = jest.fn(async () => {});
jest.mock('react-native', () => ({ AppState: mockApp, Platform: { OS: 'ios' } }));
jest.mock('../native', () => ({ liveActivity: mockNative }));
jest.mock('../api/services/LiveActivityService', () => ({
  deleteLiveActivitySession: jest.fn(async () => {}), deleteMyLiveActivitySessions: mockDeleteMySessions,
  getOrCreateLiveActivityDeviceId: jest.fn(async () => 'device'), upsertLiveActivitySession: (...args: unknown[]) => mockPersistSession(...args),
}));
jest.mock('../state/SessionContext', () => ({ useSession: () => ({ user: mockUser }) }));
jest.mock('../state/diagnostics', () => ({ diagnostics: { write: jest.fn(async () => {}) } }));
import { LiveActivityRuntime, clearLiveActivities } from '../state/useLiveActivity';
import { useNearMeeting } from '../state/useNearMeeting';
const { act, create } = require('react-test-renderer');
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

it('delivers GPS progress changes immediately, throttles same-progress jitter, and sends the same deadline on resume', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  jest.setSystemTime(100000);
  function Harness({ progress, distanceMeters = 900 }: { progress: number; distanceMeters?: number }) {
    return React.createElement(LiveActivityRuntime, {
    active: true,
    state: { groupName: 'Team', distanceMeters, etaSeconds: 600,
      sampledAtMs: 100000, etaTargetAtMs: 700000, progress },
    session: { groupId: 'team', destinationId: 'stop', initialDistanceM: 1000, travelMode: 'walk' },
  });

  }
  let tree: any;
  await act(async () => { tree = create(React.createElement(Harness, { progress: 0 })); });
  await act(async () => { tree.update(React.createElement(Harness, { progress: 0.1 })); });
  const firstCount = mockNative.updateGroupActivity.mock.calls.length;
  await act(async () => { jest.advanceTimersByTime(1000); tree.update(React.createElement(Harness, { progress: 0.2 })); });
  expect(mockNative.updateGroupActivity).toHaveBeenCalledTimes(firstCount + 1);
  expect(mockNative.updateGroupActivity).toHaveBeenLastCalledWith('activity', expect.objectContaining({ progress: 0.2, etaTargetAtMs: 700000 }));
  const afterMoveCount = mockNative.updateGroupActivity.mock.calls.length;
  await act(async () => { jest.advanceTimersByTime(1000); tree.update(React.createElement(Harness, { progress: 0.2, distanceMeters: 895 })); });
  expect(mockNative.updateGroupActivity).toHaveBeenCalledTimes(afterMoveCount);
  await act(async () => { jest.advanceTimersByTime(3999); });
  expect(mockNative.updateGroupActivity).toHaveBeenCalledTimes(afterMoveCount);
  await act(async () => { jest.advanceTimersByTime(1); });
  expect(mockNative.updateGroupActivity).toHaveBeenLastCalledWith('activity', expect.objectContaining({ progress: 0.2, distanceMeters: 895, etaTargetAtMs: 700000 }));
  await act(async () => { tree.update(React.createElement(Harness, { progress: 0.2, distanceMeters: 890 })); });
  expect(jest.getTimerCount()).toBe(1);
  await act(async () => { mockApp.currentState = 'background'; mockListeners.forEach(cb => cb()); });
  expect(jest.getTimerCount()).toBe(0);
  const hiddenCount = mockNative.updateGroupActivity.mock.calls.length;
  await act(async () => { jest.advanceTimersByTime(120000); });
  expect(mockNative.updateGroupActivity).toHaveBeenCalledTimes(hiddenCount);
  await act(async () => { mockApp.currentState = 'active'; mockListeners.forEach(cb => cb()); });
  expect(mockNative.updateGroupActivity).toHaveBeenCalledTimes(hiddenCount + 1);
  expect(mockNative.updateGroupActivity).toHaveBeenLastCalledWith('activity', expect.objectContaining({ progress: 0.2, distanceMeters: 890, etaTargetAtMs: 700000 }));
  await act(async () => { tree.unmount(); });
  expect(jest.getTimerCount()).toBe(0);
  jest.useRealTimers();
});

it('terminal cleanup ends native activities without entering the authenticated session-delete path', async () => {
  mockNative.endAllGroupActivities.mockClear();
  mockDeleteMySessions.mockClear();
  await clearLiveActivities({ localOnly: true });
  expect(mockNative.endAllGroupActivities).toHaveBeenCalledTimes(1);
  expect(mockDeleteMySessions).not.toHaveBeenCalled();
  await clearLiveActivities();
  expect(mockNative.endAllGroupActivities).toHaveBeenCalledTimes(2);
  expect(mockDeleteMySessions).toHaveBeenCalledTimes(1);
});

it('persists changed snapshots at 15 seconds while native delivery updates immediately on GPS progress', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  jest.setSystemTime(200000);
  mockUser = { id: 'self' };
  mockPersistSession.mockClear();
  function Harness({ progress }: { progress: number }) {
    return React.createElement(LiveActivityRuntime, {
    active: true,
    state: { groupName: 'Team', distanceMeters: 900, etaSeconds: 600, progress },
    session: { groupId: 'team', destinationId: 'stop', initialDistanceM: 1000, travelMode: 'walk' },
  });

  }
  let tree: any;
  await act(async () => { tree = create(React.createElement(Harness, { progress: 0 })); });
  expect(mockPersistSession).toHaveBeenCalled();
  const initialCount = mockPersistSession.mock.calls.length;
  for (const progress of [0.1, 0.2]) {
    await act(async () => { jest.advanceTimersByTime(5000); tree.update(React.createElement(Harness, { progress })); });
    expect(mockPersistSession).toHaveBeenCalledTimes(initialCount);
  }
  await act(async () => { jest.advanceTimersByTime(4999); tree.update(React.createElement(Harness, { progress: 0.3 })); });
  expect(mockPersistSession).toHaveBeenCalledTimes(initialCount);
  await act(async () => { jest.advanceTimersByTime(1); tree.update(React.createElement(Harness, { progress: 0.4 })); });
  expect(mockPersistSession).toHaveBeenCalledTimes(initialCount + 1);
  expect(mockPersistSession).toHaveBeenLastCalledWith(expect.objectContaining({ progress: 0.4 }), 'self');
  await act(async () => { tree.unmount(); });
  mockUser = null;
  jest.useRealTimers();
});

it('sends and persists a mode change immediately with its new estimate inside the display/persist throttle', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  jest.setSystemTime(300000);
  mockUser = { id: 'self' };
  mockPersistSession.mockClear();
  mockNative.updateGroupActivity.mockClear();
  function Harness({ mode }: { mode: 'walk' | 'bicycle' }) {
    const etaSeconds = mode === 'walk' ? 600 : 200;
    return React.createElement(LiveActivityRuntime, {
    active: true,
    state: { groupName: 'Team', distanceMeters: 900, etaSeconds, progress: 0.1,
      travelMode: mode, sampledAtMs: 300000, etaTargetAtMs: 300000 + etaSeconds * 1000 },
    session: { groupId: 'team', destinationId: 'stop', initialDistanceM: 1000, travelMode: mode },
  });

  }
  let tree: any;
  await act(async () => { tree = create(React.createElement(Harness, { mode: 'walk' })); });
  const persisted = mockPersistSession.mock.calls.length;
  await act(async () => { tree.update(React.createElement(Harness, { mode: 'bicycle' })); });
  expect(mockNative.updateGroupActivity).toHaveBeenLastCalledWith('activity', expect.objectContaining({
    travelMode: 'bicycle', etaSeconds: 200, etaTargetAtMs: 500000, progress: 0.1 }));
  expect(mockPersistSession.mock.calls.length).toBeGreaterThan(persisted);
  expect(mockPersistSession).toHaveBeenLastCalledWith(expect.objectContaining({
    travelMode: 'bicycle', etaSeconds: 200, etaTargetAtMs: 500000, progress: 0.1 }), 'self');
  await act(async () => tree.unmount());
  mockUser = null;
  jest.useRealTimers();
});

it('does not advance the successful-delivery throttle after a native failure', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  jest.setSystemTime(400000);
  mockNative.updateGroupActivity.mockReset().mockResolvedValue(undefined);
  function Harness({ name = 'Team', progress }: { name?: string; progress: number }) {
    return React.createElement(LiveActivityRuntime, { active: true,
      state: { groupName: name, distanceMeters: 900, progress },
      session: { groupId: 'g', destinationId: 'stop', initialDistanceM: 1000, travelMode: 'walk' },
    });
  }
  let tree!: import('react-test-renderer').ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Harness, { progress: 0 })); });
  await act(async () => { tree.update(React.createElement(Harness, { progress: 0.1 })); });
  mockNative.updateGroupActivity.mockRejectedValueOnce(new Error('native busy'));
  await act(async () => { tree.update(React.createElement(Harness, { name: 'New Team', progress: 0.2 })); });
  const failedCount = mockNative.updateGroupActivity.mock.calls.length;
  await act(async () => { tree.update(React.createElement(Harness, { name: 'New Team', progress: 0.3 })); });
  expect(mockNative.updateGroupActivity).toHaveBeenCalledTimes(failedCount + 1);
  expect(mockNative.updateGroupActivity).toHaveBeenLastCalledWith('activity', expect.objectContaining({ groupName: 'New Team', progress: 0.3 }));
  expect(jest.getTimerCount()).toBe(0);
  await act(async () => { tree.unmount(); });
  jest.useRealTimers();
});

it('keeps one display queue while payload jobs are replaced and cancels queued background sends', async () => {
  mockNative.updateGroupActivity.mockReset().mockResolvedValue(undefined);
  function Harness({ progress }: { progress: number }) {
    return React.createElement(LiveActivityRuntime, { active: true,
      state: { groupName: 'Team', distanceMeters: 900, progress },
      session: { groupId: 'g', destinationId: 'stop', initialDistanceM: 1000, travelMode: 'walk' },
    });
  }
  let tree!: import('react-test-renderer').ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Harness, { progress: 0 })); });
  let release!: () => void;
  mockNative.updateGroupActivity.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve; }));
  await act(async () => { tree.update(React.createElement(Harness, { progress: 0.1 })); });
  const runningCount = mockNative.updateGroupActivity.mock.calls.length;
  await act(async () => { tree.update(React.createElement(Harness, { progress: 0.2 })); });
  expect(mockNative.updateGroupActivity).toHaveBeenCalledTimes(runningCount);
  await act(async () => { mockApp.currentState = 'background'; mockListeners.forEach(callback => callback()); });
  await act(async () => { release(); });
  expect(mockNative.updateGroupActivity).toHaveBeenCalledTimes(runningCount);
  await act(async () => { mockApp.currentState = 'active'; mockListeners.forEach(callback => callback()); });
  expect(mockNative.updateGroupActivity).toHaveBeenCalledTimes(runningCount + 1);
  expect(mockNative.updateGroupActivity).toHaveBeenLastCalledWith('activity', expect.objectContaining({ progress: 0.2 }));
  await act(async () => { tree.unmount(); });
});

it('runs meet_countdown native lifecycle without persisting a Supabase live_activity_sessions row', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  jest.setSystemTime(500000);
  mockUser = { id: 'self' };
  mockPersistSession.mockClear();
  mockNative.startGroupActivity.mockClear();
  mockNative.updateGroupActivity.mockClear();
  mockNative.endGroupActivity.mockClear();
  function Harness({ active, gatheredCount }: { active: boolean; gatheredCount: number }) {
    return React.createElement(LiveActivityRuntime, {
      active,
      state: {
        groupName: 'Team',
        status: 'meet_countdown',
        phase: 'meetCountdown',
        meetTimeMs: 1_100_000,
        distanceMeters: 500,
        gatheredCount,
        memberCount: 3,
      },
      session: { groupId: 'team', destinationId: 'stop-1', initialDistanceM: 500, travelMode: 'walk' },
    });
  }
  let tree!: import('react-test-renderer').ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Harness, { active: true, gatheredCount: 0 })); });
  expect(mockNative.startGroupActivity).toHaveBeenCalledTimes(1);
  expect(mockNative.updateGroupActivity).toHaveBeenLastCalledWith('activity', expect.objectContaining({
    status: 'meet_countdown',
    phase: 'meetCountdown',
    meetTimeMs: 1_100_000,
  }));
  expect(mockPersistSession).not.toHaveBeenCalled();

  await act(async () => { tree.update(React.createElement(Harness, { active: true, gatheredCount: 1 })); });
  expect(mockNative.updateGroupActivity).toHaveBeenLastCalledWith('activity', expect.objectContaining({
    gatheredCount: 1,
    phase: 'meetCountdown',
  }));
  expect(mockPersistSession).not.toHaveBeenCalled();

  await act(async () => { tree.update(React.createElement(Harness, { active: false, gatheredCount: 1 })); });
  expect(mockNative.endGroupActivity).toHaveBeenCalledWith('activity');
  expect(mockPersistSession).not.toHaveBeenCalled();

  await act(async () => { tree.unmount(); });
  mockUser = null;
  jest.useRealTimers();
});

it('delivers state.phase transitions immediately without waiting for the 5-second throttle', async () => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  jest.setSystemTime(600000);
  mockNative.updateGroupActivity.mockReset().mockResolvedValue(undefined);
  function Harness({ phase }: { phase: 'meetCountdown' | 'enRoute' | 'late' }) {
    return React.createElement(LiveActivityRuntime, {
      active: true,
      state: {
        groupName: 'Team',
        status: phase === 'meetCountdown' ? 'meet_countdown' : 'active',
        phase,
        distanceMeters: 900,
        etaSeconds: 600,
        progress: 0.1,
      },
      session: { groupId: 'team', destinationId: 'stop-1', initialDistanceM: 1000, travelMode: 'walk' },
    });
  }
  let tree!: import('react-test-renderer').ReactTestRenderer;
  await act(async () => { tree = create(React.createElement(Harness, { phase: 'enRoute' })); });
  const beforeCount = mockNative.updateGroupActivity.mock.calls.length;
  await act(async () => { jest.advanceTimersByTime(1000); tree.update(React.createElement(Harness, { phase: 'late' })); });
  expect(mockNative.updateGroupActivity).toHaveBeenCalledTimes(beforeCount + 1);
  expect(mockNative.updateGroupActivity).toHaveBeenLastCalledWith('activity', expect.objectContaining({ phase: 'late' }));
  expect(jest.getTimerCount()).toBe(0);
  await act(async () => { tree.unmount(); });
  jest.useRealTimers();
});

it('supports custom windowMinutes in useNearMeeting (e.g. 10-minute meetRedMinutes)', () => {
  jest.useFakeTimers();
  const base = Date.parse('2026-11-14T05:00:00.000Z');
  jest.setSystemTime(base);
  const meetAt = new Date(base + 12 * 60_000).toISOString();
  function Probe(_props: { nearMeeting: boolean }) { return null; }
  function Harness({ windowMinutes }: { windowMinutes?: number }) {
    const { nearMeeting, lifecycle } = useNearMeeting(meetAt, true, windowMinutes);
    return React.createElement(React.Fragment, null, lifecycle, React.createElement(Probe, { nearMeeting }));
  }
  let tree!: import('react-test-renderer').ReactTestRenderer;
  act(() => { tree = create(React.createElement(Harness, { windowMinutes: 10 })); });
  expect(tree.root.findByType(Probe).props.nearMeeting).toBe(false);
  act(() => { jest.advanceTimersByTime(2 * 60_000 - 1); });
  expect(tree.root.findByType(Probe).props.nearMeeting).toBe(false);
  act(() => { jest.advanceTimersByTime(1); });
  expect(tree.root.findByType(Probe).props.nearMeeting).toBe(true);
  act(() => { tree.update(React.createElement(Harness, { windowMinutes: 5 })); });
  expect(tree.root.findByType(Probe).props.nearMeeting).toBe(false);
  act(() => { tree.unmount(); });
  expect(jest.getTimerCount()).toBe(0);
  jest.useRealTimers();
});

it('completes the scoped activity when allArrived and clears sessions on initial inactive mount', async () => {
  mockNative.completeGroupActivity.mockClear();
  mockNative.endAllGroupActivities.mockClear();
  mockDeleteMySessions.mockClear();
  mockNative.completeGroupActivity.mockRejectedValueOnce(new Error('gone'));
  mockDeleteMySessions.mockRejectedValueOnce(new Error('offline'));
  let tree!: import('react-test-renderer').ReactTestRenderer;
  await act(async () => {
    tree = create(React.createElement(LiveActivityRuntime, {
      active: true,
      allArrived: true,
      state: { groupName: 'Team', distanceMeters: 0, progress: 1 },
      session: { groupId: 'team', navigationSessionId: 'nav-1', destinationId: 'stop-1', initialDistanceM: 100, travelMode: 'walk' },
    }));
  });
  expect(mockNative.completeGroupActivity).toHaveBeenCalledWith('nav-1', 'stop-1');
  await act(async () => { tree.unmount(); });

  mockNative.endAllGroupActivities.mockClear();
  mockDeleteMySessions.mockClear();
  mockNative.endAllGroupActivities.mockRejectedValueOnce(new Error('gone'));
  mockDeleteMySessions.mockRejectedValueOnce(new Error('offline'));
  await act(async () => {
    tree = create(React.createElement(LiveActivityRuntime, {
      active: false,
      state: { groupName: 'Team' },
      session: undefined,
    }));
  });
  expect(mockNative.endAllGroupActivities).toHaveBeenCalledTimes(1);
  expect(mockDeleteMySessions).toHaveBeenCalledTimes(1);
  await act(async () => { tree.unmount(); });

  mockNative.startGroupActivity.mockRejectedValueOnce(new Error('denied'));
  await act(async () => {
    tree = create(React.createElement(LiveActivityRuntime, {
      active: true,
      state: { groupName: 'Team', distanceMeters: 500 },
      session: { groupId: 'team', destinationId: 'stop-2', initialDistanceM: 500, travelMode: 'walk' },
    }));
  });
  await act(async () => { tree.unmount(); });
});
