import { subscribeWhileVisible } from '../state/visibleRealtime';
import { RESUME_SETTLE_MS } from '../state/foregroundUi';

type FakeChannel = { topic: string; subscribe: (onStatus?: (status: string) => void) => FakeChannel };

const mockJoined = new Set<FakeChannel>();
const mockRemoved: FakeChannel[] = [];

jest.mock('react-native', () => {
  const listeners = new Set<() => void>();
  return {
    AppState: {
      currentState: 'active',
      addEventListener: (_type: string, listener: () => void) => {
        listeners.add(listener);
        return { remove: () => { listeners.delete(listener); } };
      },
      emitChange: () => { for (const listener of listeners) listener(); },
    },
  };
});
jest.mock('../api/supabase', () => ({
  supabase: {
    removeChannel: async (channel: FakeChannel) => {
      mockJoined.delete(channel);
      mockRemoved.push(channel);
      return 'ok';
    },
  },
}));

const appState: { currentState: string; emitChange(): void } = jest.requireMock('react-native').AppState;
function moveTo(state: string) {
  appState.currentState = state;
  appState.emitChange();
  jest.advanceTimersByTime(RESUME_SETTLE_MS);
}

let sequence = 0;
function build() {
  const channel: FakeChannel = {
    topic: `inbox:${++sequence}`,
    subscribe(onStatus) {
      mockJoined.add(channel);
      onStatus?.('SUBSCRIBED');
      return channel;
    },
  };
  return channel as never;
}

describe('subscribeWhileVisible', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockJoined.clear();
    mockRemoved.length = 0;
    appState.currentState = 'active';
  });

  it('leaves in the background, stays through brief covers and rejoins fresh with a reload cue', () => {
    const statuses: string[] = [];
    const leave = subscribeWhileVisible(build, status => statuses.push(status));
    expect([...mockJoined].map(channel => channel.topic)).toEqual(['inbox:1']);
    expect(statuses).toEqual(['SUBSCRIBED']);

    moveTo('inactive');
    expect(mockJoined.size).toBe(1);
    moveTo('background');
    expect(mockJoined.size).toBe(0);
    expect(mockRemoved.map(channel => channel.topic)).toEqual(['inbox:1']);

    moveTo('active');
    expect([...mockJoined].map(channel => channel.topic)).toEqual(['inbox:2']);
    expect(statuses).toEqual(['SUBSCRIBED', 'SUBSCRIBED']);

    leave();
    expect(mockJoined.size).toBe(0);
    moveTo('background');
    moveTo('active');
    expect(mockJoined.size).toBe(0);
  });

  it('stays closed when the app leaves again before the return settles', () => {
    const leave = subscribeWhileVisible(build);
    moveTo('background');
    appState.currentState = 'active';
    appState.emitChange();
    jest.advanceTimersByTime(RESUME_SETTLE_MS - 1);
    moveTo('background');
    expect(mockJoined.size).toBe(0);
    leave();
  });

  it('waits for the foreground when started in the background', () => {
    appState.currentState = 'background';
    const leave = subscribeWhileVisible(build);
    expect(mockJoined.size).toBe(0);
    moveTo('active');
    expect(mockJoined.size).toBe(1);
    leave();
  });
});
