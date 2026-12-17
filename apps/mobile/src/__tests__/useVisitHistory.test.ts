import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const mockAppStateListeners = new Set<(state: string) => void>();
const mockChannelHandlers: (() => void)[] = [];
let mockSubscribeStatusCb: ((status: string) => void) | null = null;
const mockRemoveChannel = jest.fn(async (_channel?: unknown) => 'ok');
const mockChannelObj: {
  on: jest.Mock;
  subscribe: jest.Mock;
} = {
  on: jest.fn((_event: string, _filter: unknown, cb: () => void) => {
    mockChannelHandlers.push(cb);
    return mockChannelObj;
  }),
  subscribe: jest.fn((cb: (status: string) => void) => {
    mockSubscribeStatusCb = cb;
    return mockChannelObj;
  }),
};
const mockChannel = jest.fn((_name?: string) => mockChannelObj);
const mockFetchVisitedWaypoints = jest.fn();

jest.mock('../state/arrivalSync', () => ({
  effectiveArrivalForOperation: (op: { entityId: string; payload: { userId?: string; sessionId?: string } }) => ({
    destinationId: op.entityId,
    userId: op.payload.userId ?? 'u-1',
    sessionId: op.payload.sessionId ?? 'sess-1',
    arrived: true,
    arrivedAt: '2026-12-15T10:05:00.000Z',
    updatedAt: '2026-12-15T10:05:30.000Z',
    source: 'manual' as const,
    markedBy: 'u-1',
  }),
}));

jest.mock('react-native', () => ({
  AppState: {
    addEventListener: jest.fn((_event: string, cb: (state: string) => void) => {
      mockAppStateListeners.add(cb);
      return { remove: () => { mockAppStateListeners.delete(cb); } };
    }),
  },
}));

jest.mock('../api/supabase', () => ({
  supabase: {
    channel: (name: string) => mockChannel(name),
    removeChannel: (channel: unknown) => mockRemoveChannel(channel),
  },
}));

jest.mock('../api/client', () => ({
  fetchVisitedWaypoints: (...args: unknown[]) => mockFetchVisitedWaypoints(...args),
}));

import { useVisitHistory, type UseVisitHistoryInput } from '../screens/MapScreen/hooks/useVisitHistory';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function makeInput(overrides: Partial<UseVisitHistoryInput> = {}): UseVisitHistoryInput {
  return {
    arrivalCorrections: [
      {
        destinationId: 'dest-1',
        userId: 'u-1',
        sessionId: 'sess-1',
        arrived: true,
        arrivedAt: '2026-12-15T10:05:00.000Z',
        updatedAt: '2026-12-15T10:06:00.000Z',
        source: 'manual',
        markedBy: 'u-1',
      },
    ],
    allScopedDestinations: [
      {
        id: 'dest-1',
        title: 'Taipei 101',
        coordinates: { latitude: 25.033, longitude: 121.565 },
        day: 1,
        order: 0,
      },
    ],
    arrivalOperations: [
      {
        id: 'op-1',
        entityId: 'dest-1',
        actorId: 'u-1',
        status: 'pending',
        payload: { actorId: 'u-1', userId: 'u-1', sessionId: 'sess-1' },
      } as unknown as UseVisitHistoryInput['arrivalOperations'][number],
    ],
    destinationArrivals: [
      {
        destinationId: 'dest-1',
        userId: 'u-1',
        navigationSessionId: 'sess-1',
        arrivedAt: '2026-12-15T10:00:00.000Z',
        updatedAt: '2026-12-15T10:02:00.000Z',
      } as unknown as UseVisitHistoryInput['destinationArrivals'][number],
    ],
    group: { id: 'grp-1', name: 'Trip', inviteCode: 'ABC123' } as UseVisitHistoryInput['group'],
    groupId: 'grp-1',
    isLeader: true,
    members: [
      { userId: 'u-1', name: 'Alice', role: 'leader', status: 'active' },
    ],
    overlay: 'history',
    routeDepartureDate: '2026-12-15',
    routeTripDays: 1,
    user: { id: 'u-1', name: 'Alice' } as UseVisitHistoryInput['user'],
    ...overrides,
  };
}

describe('useVisitHistory', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockAppStateListeners.clear();
    mockChannelHandlers.length = 0;
    mockSubscribeStatusCb = null;
    mockChannel.mockClear();
    mockChannelObj.on.mockClear();
    mockChannelObj.subscribe.mockClear();
    mockRemoveChannel.mockClear();
    mockFetchVisitedWaypoints.mockReset();
    mockFetchVisitedWaypoints.mockResolvedValue([
      {
        id: 'vw-1',
        destinationId: 'dest-1',
        title: 'Taipei 101',
        userId: 'u-1',
        navigationSessionId: 'sess-1',
        arrivedAt: '2026-12-15T10:00:00.000Z',
        updatedAt: '2026-12-15T10:01:00.000Z',
        status: 'arrived',
      },
    ]);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('keeps loadHistory stable across member updates so history does not refetch or resubscribe', async () => {
    let latestResult: ReturnType<typeof useVisitHistory> | null = null;
    function Harness({ input }: { input: UseVisitHistoryInput }) {
      latestResult = useVisitHistory(input);
      return latestResult.lifecycle;
    }

    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(React.createElement(Harness, { input: makeInput() }));
    });
    expect(mockFetchVisitedWaypoints).toHaveBeenCalledTimes(1);
    expect(mockChannel).toHaveBeenCalledTimes(1);
    const firstLoadHistory = latestResult!.loadHistory;

    // Simulate rapid member location updates while history overlay stays open.
    for (let tick = 0; tick < 5; tick += 1) {
      await act(async () => {
        renderer.update(React.createElement(Harness, {
          input: makeInput({
            members: [
              {
                userId: 'u-1',
                name: 'Alice',
                role: 'leader',
                status: 'active',
                coordinates: { latitude: 25.03 + tick * 0.001, longitude: 121.56 },
              },
            ],
          }),
        }));
      });
    }

    expect(latestResult!.loadHistory).toBe(firstLoadHistory);
    expect(mockFetchVisitedWaypoints).toHaveBeenCalledTimes(1);
    expect(mockChannel).toHaveBeenCalledTimes(1);
    expect(mockRemoveChannel).not.toHaveBeenCalled();

    // Realtime & foreground events debounce into a single reload.
    await act(async () => {
      mockSubscribeStatusCb?.('SUBSCRIBED');
      mockChannelHandlers.forEach(fn => fn());
      mockAppStateListeners.forEach(fn => fn('active'));
      jest.advanceTimersByTime(300);
    });
    expect(mockFetchVisitedWaypoints).toHaveBeenCalledTimes(2);

    // Closing overlay cleans up channel and AppState listener.
    await act(async () => {
      renderer.update(React.createElement(Harness, { input: makeInput({ overlay: null }) }));
    });
    expect(mockRemoveChannel).toHaveBeenCalledTimes(1);
    expect(mockAppStateListeners.size).toBe(0);

    await act(async () => {
      renderer.unmount();
    });
  });
});
