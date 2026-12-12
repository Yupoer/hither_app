const mockStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockStore.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => { mockStore.set(key, value); }),
  },
}));

import { claimOnce, wasClaimed } from '../state/onceKeys';

describe('claimOnce', () => {
  beforeEach(() => mockStore.clear());

  it('grants a key once per namespace, including concurrent claims', async () => {
    const results = await Promise.all([claimOnce('roll_call', 'a'), claimOnce('roll_call', 'a'), claimOnce('next_stop_prompt', 'a')]);
    expect(results).toEqual([true, false, true]);
    await expect(wasClaimed('roll_call', 'a')).resolves.toBe(true);
    await expect(wasClaimed('roll_call', 'b')).resolves.toBe(false);
  });

  it('survives a restart through storage and forgets only the oldest keys', async () => {
    for (let index = 0; index < 65; index += 1) await claimOnce('notification_response', `k${index}`);
    let fresh: typeof import('../state/onceKeys') | undefined;
    jest.isolateModules(() => { fresh = require('../state/onceKeys'); });
    await expect(fresh!.claimOnce('notification_response', 'k64')).resolves.toBe(false);
    await expect(claimOnce('notification_response', 'k1')).resolves.toBe(false);
    await expect(claimOnce('notification_response', 'k0')).resolves.toBe(true);
  });

  it('treats unreadable storage as empty', async () => {
    mockStore.set('hither.once.v1.departure_detected', '{not json');
    await expect(claimOnce('departure_detected', 'x')).resolves.toBe(true);
    mockStore.set('hither.once.v1.departure_detected', '{"a":1}');
    await expect(wasClaimed('departure_detected', 'x')).resolves.toBe(false);
  });
});
