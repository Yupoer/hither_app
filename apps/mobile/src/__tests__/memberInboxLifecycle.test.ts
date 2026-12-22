import React from 'react';
import { act, create } from 'react-test-renderer';
import { RESUME_SETTLE_MS } from '../state/foregroundUi';
import type { PendingStartRequest } from '../api/services/NotificationService';
import { useMemberInbox } from '../screens/MapScreen/hooks/useMemberInbox';

const mockFetchRequests = jest.fn<Promise<PendingStartRequest[]>, [string, string]>();
const mockRemoveChannel = jest.fn();
const mockJoins: { topic: string; onStatus: (status: string) => void }[] = [];
jest.mock('../api/client', () => ({ fetchPendingStartRequests: (groupId: string, actorId: string) => mockFetchRequests(groupId, actorId) }));
jest.mock('../api/supabase', () => ({ supabase: {
  channel: (topic: string) => ({ on: () => ({ subscribe: (onStatus: (status: string) => void) => {
    mockJoins.push({ topic, onStatus });
    return { topic };
  } }) }),
  removeChannel: (...args: unknown[]) => mockRemoveChannel(...args),
} }));
jest.mock('react-native', () => {
  const listeners = new Set<() => void>();
  return { AppState: {
    currentState: 'active',
    addEventListener: (_type: string, listener: () => void) => {
      listeners.add(listener);
      return { remove: () => { listeners.delete(listener); } };
    },
    emitChange: () => { for (const listener of listeners) listener(); },
  } };
});
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: async () => null }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mockAppState: { currentState: string; emitChange(): void } = jest.requireMock('react-native').AppState;

it('keeps the new team inbox when a response from the previous team arrives late', async () => {
  let deliverOld!: (requests: PendingStartRequest[]) => void;
  const oldRead = new Promise<PendingStartRequest[]>(resolve => { deliverOld = resolve; });
  mockFetchRequests.mockImplementation(groupId => groupId === 'previous'
    ? oldRead : Promise.resolve([{ id: 'new', title: 'Station', senderId: 'new-peer' }]));

  let requests: PendingStartRequest[] = [];
  function Team({ groupId }: { groupId: string }) {
    const inbox = useMemberInbox(groupId, 'leader');
    requests = inbox.requests;
    return inbox.lifecycle;
  }

  let root!: ReturnType<typeof create>;
  await act(async () => { root = create(React.createElement(Team, { groupId: 'previous' })); });
  try {
    expect(mockFetchRequests).toHaveBeenCalledWith('previous', 'leader');
    await act(async () => { root.update(React.createElement(Team, { groupId: 'current' })); });
    expect(requests.map(request => request.title)).toEqual(['Station']);
    await act(async () => { deliverOld([{ id: 'old', title: 'Private trip', senderId: 'old-peer' }]); });
    expect(requests.map(request => request.title)).toEqual(['Station']);
  } finally {
    await act(async () => { root.unmount(); });
  }
  expect(mockRemoveChannel).toHaveBeenCalledTimes(2);
});

afterEach(() => { jest.useRealTimers(); });

it('leaves the inbox channel in the background, keeps the list and reloads once it rejoins', async () => {
  mockRemoveChannel.mockClear();
  mockJoins.length = 0;
  mockFetchRequests.mockReset();
  mockFetchRequests.mockResolvedValue([{ id: 'r1', title: 'Station', senderId: 'peer' }]);
  let requests: PendingStartRequest[] = [];
  function Team() {
    const inbox = useMemberInbox('team', 'member');
    requests = inbox.requests;
    return inbox.lifecycle;
  }

  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
  let root!: ReturnType<typeof create>;
  await act(async () => { root = create(React.createElement(Team)); });
  try {
    expect(mockJoins).toHaveLength(1);
    expect(requests.map(request => request.title)).toEqual(['Station']);

    await act(async () => { mockAppState.currentState = 'background'; mockAppState.emitChange(); });
    expect(mockRemoveChannel).toHaveBeenCalledTimes(1);
    expect(requests.map(request => request.title)).toEqual(['Station']);

    await act(async () => { mockAppState.currentState = 'active'; mockAppState.emitChange(); });
    await act(async () => { jest.advanceTimersByTime(RESUME_SETTLE_MS); });
    expect(mockJoins).toHaveLength(2);
    expect(mockJoins[1]!.topic).not.toBe(mockJoins[0]!.topic);
    const reads = mockFetchRequests.mock.calls.length;
    await act(async () => { mockJoins[1]!.onStatus('SUBSCRIBED'); });
    expect(mockFetchRequests).toHaveBeenCalledTimes(reads + 1);
    expect(requests.map(request => request.title)).toEqual(['Station']);
  } finally {
    await act(async () => { root.unmount(); });
  }
  expect(mockRemoveChannel).toHaveBeenCalledTimes(2);
});
