import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { RESUME_REPAIR_DELAY_MS, RESUME_REPAIR_SKIP_MS, RESUME_REPAIR_STAGGER_MS, useForegroundReconcile } from '../state/useForegroundReconcile';

const mockListeners = new Set<(state: string) => void>();
const mockRemove = jest.fn();
const mockApp = {
  currentState: 'active',
  addEventListener: jest.fn((_event: string, callback: (state: string) => void) => {
    mockListeners.add(callback);
    return { remove: () => { mockRemove(); mockListeners.delete(callback); } };
  }),
};
jest.mock('react-native', () => ({ get AppState() { return mockApp; } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function RepairProbe({ reload, enabled = true, intervalMs = 30_000 }: {
  reload: () => unknown; enabled?: boolean; intervalMs?: number;
}) { return useForegroundReconcile(enabled, reload, intervalMs); }

let root: ReactTestRenderer;
let diagnostics: jest.SpyInstance;
beforeEach(() => { diagnostics = jest.spyOn(console, 'error'); jest.useFakeTimers(); jest.clearAllMocks(); mockListeners.clear(); mockApp.currentState = 'active'; });
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  const errors = diagnostics.mock.calls.map(call => call.join(' ')).join('\n');
  diagnostics.mockRestore();
  jest.useRealTimers();
  expect(errors).not.toContain('same key');
});

test('commits the latest callback without restarting the existing repair deadline', async () => {
  const first = jest.fn(); const second = jest.fn();
  await act(async () => { root = create(React.createElement(RepairProbe, { reload: first })); });
  expect(mockListeners.size).toBe(1);
  await act(async () => { jest.advanceTimersByTime(20_000); });
  await act(async () => { root.update(React.createElement(RepairProbe, { reload: second })); });
  expect(mockApp.addEventListener).toHaveBeenCalledTimes(1);
  await act(async () => { jest.advanceTimersByTime(10_000); });
  expect(first).not.toHaveBeenCalled(); expect(second).toHaveBeenCalledTimes(1);
  await act(async () => { root.update(React.createElement(RepairProbe, { reload: second })); });
  expect(mockApp.addEventListener).toHaveBeenCalledTimes(1);
  await act(async () => { root.update(React.createElement(RepairProbe, { reload: first })); });
  await act(async () => { jest.advanceTimersByTime(RESUME_REPAIR_SKIP_MS); });
  await act(async () => { for (const listener of mockListeners) listener('active'); jest.advanceTimersByTime(RESUME_REPAIR_DELAY_MS + RESUME_REPAIR_STAGGER_MS * 8); });
  expect(first).toHaveBeenCalledTimes(1);
});

test('a resume skips repairs that ran recently and staggers the rest instead of firing them in one tick', async () => {
  const reloads = [jest.fn(), jest.fn(), jest.fn()];
  await act(async () => { root = create(React.createElement(React.Fragment, null,
    ...reloads.map((reload, index) => React.createElement(RepairProbe, { key: index, reload, intervalMs: 600_000 })))); });
  const resume = async () => act(async () => {
    mockApp.currentState = 'background';
    for (const listener of mockListeners) listener('background');
    mockApp.currentState = 'active';
    for (const listener of mockListeners) listener('active');
  });

  await act(async () => { jest.advanceTimersByTime(RESUME_REPAIR_SKIP_MS * 2); });
  await resume();
  await act(async () => { jest.advanceTimersByTime(RESUME_REPAIR_DELAY_MS); });
  expect(reloads.map(reload => reload.mock.calls.length)).toEqual([1, 0, 0]);
  await act(async () => { jest.advanceTimersByTime(RESUME_REPAIR_STAGGER_MS); });
  expect(reloads.map(reload => reload.mock.calls.length)).toEqual([1, 1, 0]);
  await act(async () => { jest.advanceTimersByTime(RESUME_REPAIR_STAGGER_MS); });
  expect(reloads.map(reload => reload.mock.calls.length)).toEqual([1, 1, 1]);

  await act(async () => { jest.advanceTimersByTime(RESUME_REPAIR_SKIP_MS - RESUME_REPAIR_STAGGER_MS * 3); });
  await resume();
  await act(async () => { jest.advanceTimersByTime(RESUME_REPAIR_DELAY_MS + RESUME_REPAIR_STAGGER_MS * 8); });
  expect(reloads.map(reload => reload.mock.calls.length)).toEqual([1, 1, 1]);

  await act(async () => { jest.advanceTimersByTime(RESUME_REPAIR_SKIP_MS); });
  await act(async () => { for (const listener of mockListeners) listener('active'); });
  await act(async () => {
    mockApp.currentState = 'background';
    for (const listener of mockListeners) listener('background');
    jest.advanceTimersByTime(RESUME_REPAIR_DELAY_MS + RESUME_REPAIR_STAGGER_MS * 8);
  });
  expect(reloads.map(reload => reload.mock.calls.length)).toEqual([1, 1, 1]);
});

test('the first resume after mount repairs even when the repair job was just installed or replaced', async () => {
  const reload = jest.fn();
  await act(async () => { root = create(React.createElement(RepairProbe, { reload, intervalMs: 30_000 })); });
  await act(async () => { for (const listener of mockListeners) listener('active'); jest.advanceTimersByTime(RESUME_REPAIR_DELAY_MS + RESUME_REPAIR_STAGGER_MS * 8); });
  expect(reload).toHaveBeenCalledTimes(1);

  await act(async () => { jest.advanceTimersByTime(RESUME_REPAIR_SKIP_MS); });
  await act(async () => { root.update(React.createElement(RepairProbe, { reload, intervalMs: 120_000 })); });
  await act(async () => { for (const listener of mockListeners) listener('active'); jest.advanceTimersByTime(RESUME_REPAIR_DELAY_MS + RESUME_REPAIR_STAGGER_MS * 8); });
  expect(reload).toHaveBeenCalledTimes(2);

  await act(async () => { root.update(React.createElement(RepairProbe, { reload, intervalMs: 30_000 })); });
  await act(async () => { for (const listener of mockListeners) listener('active'); jest.advanceTimersByTime(RESUME_REPAIR_DELAY_MS + RESUME_REPAIR_STAGGER_MS * 8); });
  expect(reload).toHaveBeenCalledTimes(2);
});

test('a realtime rejoin during the resume window replaces the resume repair', async () => {
  const reload = jest.fn();
  await act(async () => { root = create(React.createElement(RepairProbe, { reload, intervalMs: 30_000 })); });
  await act(async () => { for (const listener of mockListeners) listener('active'); jest.advanceTimersByTime(RESUME_REPAIR_DELAY_MS - 1); });
  await act(async () => { root.update(React.createElement(RepairProbe, { reload, intervalMs: 120_000 })); });
  await act(async () => { jest.advanceTimersByTime(RESUME_REPAIR_DELAY_MS + RESUME_REPAIR_STAGGER_MS * 8); });
  expect(reload).not.toHaveBeenCalled();
});

test('replaces only enabled or interval repair jobs and releases both native listener and timer', async () => {
  const reload = jest.fn();
  await act(async () => { root = create(React.createElement(RepairProbe, { reload })); });
  await act(async () => { root.update(React.createElement(RepairProbe, { reload, intervalMs: 1000 })); });
  expect(mockRemove).toHaveBeenCalledTimes(1);
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(reload).toHaveBeenCalledTimes(1);
  mockApp.currentState = 'background';
  await act(async () => { jest.advanceTimersByTime(1000); });
  expect(reload).toHaveBeenCalledTimes(1);
  await act(async () => { root.update(React.createElement(RepairProbe, { reload, enabled: false })); });
  expect(mockListeners.size).toBe(0);
  mockApp.currentState = 'active';
  await act(async () => { jest.advanceTimersByTime(60_000); });
  expect(reload).toHaveBeenCalledTimes(1);
  await act(async () => { root.update(React.createElement(RepairProbe, { reload })); });
  expect(mockListeners.size).toBe(1);
  await act(async () => root.unmount());
  expect(mockListeners.size).toBe(0);
});

test('Strict replay retains one repair subscription and suppresses rejected callbacks', async () => {
  const reload = jest.fn(async () => { throw new Error('offline'); });
  await act(async () => { root = create(React.createElement(React.StrictMode, null,
    React.createElement(RepairProbe, { reload })));
  });
  expect(mockListeners.size).toBe(1);
  await act(async () => { jest.advanceTimersByTime(30_000); });
  expect(reload).toHaveBeenCalledTimes(1);
});
