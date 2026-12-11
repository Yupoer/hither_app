const mockStore = new Map<string, string>();
const mockTasks = new Map<string, (input: { data: unknown; error: unknown }) => Promise<void>>();
const mockResponseListeners: Array<(raw: unknown) => void> = [];
const mockAppStateListeners: Array<(state: string) => void> = [];
const mockNotifications = {
  setActionCategories: jest.fn(async () => undefined),
  registerResponseTask: jest.fn(async () => undefined),
  addResponseListener: jest.fn((listener: (raw: unknown) => void) => { mockResponseListeners.push(listener); return () => undefined; }),
  takeLaunchResponse: jest.fn((): unknown => null),
  scheduleLocalNotification: jest.fn(async () => 'local'),
};
const mockPostpone = jest.fn(async (..._args: unknown[]): Promise<string | null> => '2026-12-12T03:15:00.000Z');
const mockSendCommand = jest.fn(async (..._args: unknown[]) => undefined);
const mockFlush = jest.fn(async () => undefined);

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (key: string) => mockStore.get(key) ?? null),
    setItem: jest.fn(async (key: string, value: string) => { mockStore.set(key, value); }),
  },
}));
jest.mock('expo-task-manager', () => ({
  isTaskDefined: (name: string) => mockTasks.has(name),
  defineTask: (name: string, task: (input: { data: unknown; error: unknown }) => Promise<void>) => { mockTasks.set(name, task); },
}));
jest.mock('react-native', () => ({ AppState: { addEventListener: (_: string, listener: (state: string) => void) => { mockAppStateListeners.push(listener); } } }));
jest.mock('../native', () => ({ notifications: mockNotifications }));
jest.mock('../api/services/DestinationService', () => ({ postponeDestinationMeetTime: (...args: unknown[]) => mockPostpone(...args) }));
jest.mock('../api/services/NotificationService', () => ({ sendCommand: (...args: unknown[]) => mockSendCommand(...args) }));
jest.mock('../state/coreDataSync', () => ({ flushCoreOperationOutbox: () => mockFlush() }));

import { setActiveLanguage } from '../i18n';
import { NOTIFICATION_ACTION_TASK, actionCategories, handleNotificationResponse } from '../state/notificationActionRuntime';
import { takeMapIntents } from '../state/notificationIntents';

const response = (identifier: string, actionIdentifier: string, data: Record<string, unknown>) => ({
  actionIdentifier,
  notification: { request: { identifier, content: { data } } },
});
const meet = { category: 'meet_warning', groupId: 'g1', destinationId: 'd1' };
const flush = () => new Promise(resolve => setImmediate(resolve));

describe('notification action runtime', () => {
  beforeEach(() => {
    mockStore.clear();
    jest.clearAllMocks();
  });

  it('registers localized categories and its Android task at startup and on language change', async () => {
    expect(mockTasks.has(NOTIFICATION_ACTION_TASK)).toBe(true);
    expect(actionCategories('en').find(category => category.identifier === 'meet_warning_member')?.actions).toEqual([
      { identifier: 'running_late', title: "I'll be late", opensApp: false },
      { identifier: 'need_help', title: 'Need help', opensApp: true },
    ]);
    setActiveLanguage('en');
    await flush();
    expect(mockNotifications.setActionCategories).toHaveBeenCalledWith(actionCategories('en'));
    setActiveLanguage('zh');
  });

  it('postpones in the background once, even when the task and the listener both deliver it', async () => {
    const raw = response('n1', 'postpone_5', meet);
    await mockTasks.get(NOTIFICATION_ACTION_TASK)!({ data: raw, error: null });
    mockResponseListeners[0](raw);
    await flush();
    expect(mockPostpone).toHaveBeenCalledTimes(1);
    expect(mockPostpone).toHaveBeenCalledWith('d1', 5);
  });

  it('sends running late and help requests to the leader and flushes them', async () => {
    await handleNotificationResponse(response('n2', 'running_late', meet));
    await handleNotificationResponse(response('n2', 'need_help', meet));
    expect(mockSendCommand.mock.calls).toEqual([['g1', 'running_late', '我會晚到'], ['g1', 'need_help', '需要幫忙']]);
    expect(mockFlush).toHaveBeenCalledTimes(2);
  });

  it('hands depart and roll-call intents to the map, including from a cold launch', async () => {
    mockNotifications.takeLaunchResponse.mockReturnValueOnce(response('n3', 'depart_now', meet));
    mockAppStateListeners[0]('active');
    await flush();
    await handleNotificationResponse(response('n4', 'expo.modules.notifications.actions.DEFAULT', meet));
    expect(takeMapIntents('g1')).toEqual([
      { kind: 'depart_now', groupId: 'g1', destinationId: 'd1' },
      { kind: 'roll_call', groupId: 'g1', destinationId: 'd1' },
    ]);
    expect(takeMapIntents('g1')).toEqual([]);
  });

  it('tells the user when a background action fails', async () => {
    mockPostpone.mockRejectedValueOnce(new Error('offline'));
    await handleNotificationResponse(response('n5', 'postpone_5', meet));
    expect(mockNotifications.scheduleLocalNotification).toHaveBeenCalledWith(expect.objectContaining({ title: expect.any(String) }));
  });

  it('ignores task errors and unrelated notifications', async () => {
    await mockTasks.get(NOTIFICATION_ACTION_TASK)!({ data: response('n6', 'postpone_5', meet), error: new Error('x') });
    await handleNotificationResponse(response('n7', 'expo.modules.notifications.actions.DEFAULT', { category: 'arrival', groupId: 'g1' }));
    await handleNotificationResponse({ data: { category: 'location_refresh' } });
    expect(mockPostpone).not.toHaveBeenCalled();
    expect(mockStore.size).toBe(0);
  });
});
