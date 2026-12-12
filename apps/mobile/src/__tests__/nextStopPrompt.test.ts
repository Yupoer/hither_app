const mockStore = new Map<string, string>();
const mockAlert = jest.fn();
const mockSetMeetTime = jest.fn(async (..._args: unknown[]) => undefined);

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockStore.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => { mockStore.set(key, value); }),
  },
}));
jest.mock('react-native', () => ({ Alert: { alert: (...args: unknown[]) => mockAlert(...args) } }));
jest.mock('../api/client', () => ({ setDestinationMeetTime: (...args: unknown[]) => mockSetMeetTime(...args) }));

import { promptNextStopTime } from '../screens/MapScreen/nextStopPrompt';
import type { Destination } from '../types';

const stop = (id: string, overrides: Partial<Destination> = {}): Destination =>
  ({ id, title: id.toUpperCase(), order: 0, day: 1, coordinates: { latitude: 0, longitude: 0 }, ...overrides }) as Destination;
const t = (key: string, params?: Record<string, string | number>) => (params ? `${key}:${JSON.stringify(params)}` : key);

describe('promptNextStopTime', () => {
  const completed = stop('museum', { order: 1, closedAt: '2026-12-12T03:00:00.000Z' });
  const base = { completed, dailyAccommodations: [], groupId: 'g1', redMinutes: 10, t };

  beforeEach(() => {
    mockStore.clear();
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(Date.parse('2026-12-12T03:00:20.000Z'));
  });
  afterEach(() => jest.useRealTimers());

  it('asks once when the next stop has no departure time and saves the chosen offset', async () => {
    const destinations = [completed, stop('park', { order: 2, meetRedMinutes: 15 })];
    await expect(promptNextStopTime({ ...base, destinations })).resolves.toBe(true);
    const [title, , buttons] = mockAlert.mock.calls[0] as [string, undefined, Array<{ text: string; onPress?: () => void; style?: string }>];
    expect(title).toBe('departure.nextStopTitle:{"from":"MUSEUM","to":"PARK"}');
    expect(buttons.map(button => button.text)).toEqual([
      'departure.nextStopIn:{"minutes":30}', 'departure.nextStopIn:{"minutes":60}', 'departure.nextStopSkip',
    ]);
    expect(buttons[2].style).toBe('cancel');
    buttons[0].onPress?.();
    expect(mockSetMeetTime).toHaveBeenCalledWith('park', '2026-12-12T03:31:00.000Z', 15, 'g1');

    await expect(promptNextStopTime({ ...base, destinations })).resolves.toBe(false);
    expect(mockAlert).toHaveBeenCalledTimes(1);
  });

  it('stays quiet when the next stop already has a time or there is none', async () => {
    await expect(promptNextStopTime({ ...base, destinations: [completed, stop('park', { order: 2, meetAt: '2026-12-12T04:00:00.000Z' })] })).resolves.toBe(false);
    await expect(promptNextStopTime({ ...base, destinations: [completed] })).resolves.toBe(false);
    expect(mockAlert).not.toHaveBeenCalled();
  });

  it('reports a failed save', async () => {
    mockSetMeetTime.mockRejectedValueOnce(new Error('offline'));
    await promptNextStopTime({ ...base, destinations: [completed, stop('park', { order: 2 })] });
    const buttons = mockAlert.mock.calls[0][2] as Array<{ onPress?: () => void }>;
    buttons[1].onPress?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(mockSetMeetTime).toHaveBeenCalledWith('park', '2026-12-12T04:01:00.000Z', 10, 'g1');
    expect(mockAlert).toHaveBeenLastCalledWith('map.setFailedTitle', expect.any(String));
  });
});
