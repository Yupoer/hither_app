const mockReceived = new Set<(notification: { request: { content: { data: Record<string, unknown> } } }) => void>();
const mockConstants = { executionEnvironment: 'storeClient', appOwnership: 'expo' };
const mockNativeToken = jest.fn(async () => null);
const mockNotifications = {
  setNotificationHandler: jest.fn(),
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getDevicePushTokenAsync: jest.fn(async () => ({ data: 'expo-device-token' })),
  addNotificationReceivedListener: jest.fn((listener: Parameters<typeof mockReceived.add>[0]) => {
    mockReceived.add(listener);
    return { remove: () => mockReceived.delete(listener) };
  }),
  setNotificationCategoryAsync: jest.fn(async () => null),
  addNotificationResponseReceivedListener: jest.fn((listener: (response: unknown) => void) => {
    mockResponses.add(listener);
    return { remove: () => mockResponses.delete(listener) };
  }),
  getLastNotificationResponse: jest.fn((): unknown => null),
  clearLastNotificationResponse: jest.fn(),
  registerTaskAsync: jest.fn(async () => null),
  scheduleNotificationAsync: jest.fn(async () => 'scheduled-id'),
  SchedulableTriggerInputTypes: { DATE: 'date' },
};
const mockResponses = new Set<(response: unknown) => void>();
jest.mock('expo-notifications', () => mockNotifications);
jest.mock('expo-constants', () => ({ __esModule: true, default: mockConstants, ExecutionEnvironment: { StoreClient: 'storeClient' } }));
jest.mock('expo-modules-core', () => ({ requireOptionalNativeModule: (name: string) =>
  name === 'HitherNotifications' ? { getDevicePushToken: mockNativeToken } : null }));
jest.mock('react-native', () => ({ Platform: { OS: 'android' }, AppState: { currentState: 'active' } }));

describe('notifications boundary remote push guard', () => {
  beforeEach(() => {
    jest.resetModules();
    jest.clearAllMocks();
    mockReceived.clear();
    mockConstants.executionEnvironment = 'storeClient';
    mockConstants.appOwnership = 'expo';
  });
  afterEach(() => {
    expect(mockReceived.size).toBe(0);
    jest.restoreAllMocks();
  });

  it('skips remote push APIs in Android Expo Go, warns once and permits the development-build token path', async () => {
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const notifications = jest.requireActual<typeof import('../native/notifications')>('../native/notifications');
    await expect(notifications.getDevicePushToken()).resolves.toBeNull();
    await expect(notifications.getDevicePushToken()).resolves.toBeNull();
    expect(mockNativeToken).not.toHaveBeenCalled();
    expect(mockNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(mockNotifications.getDevicePushTokenAsync).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledTimes(1);
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('Android Expo Go does not support remote push'));

    mockConstants.executionEnvironment = 'standalone';
    mockConstants.appOwnership = 'standalone';
    await expect(notifications.getDevicePushToken()).resolves.toBe('expo-device-token');
    expect(mockNativeToken).toHaveBeenCalledTimes(1);
    expect(mockNotifications.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mockNotifications.getDevicePushTokenAsync).toHaveBeenCalledTimes(1);
  });

  it('forwards the complete foreground payload and stops delivering after unsubscribe', () => {
    const notifications = jest.requireActual<typeof import('../native/notifications')>('../native/notifications');
    const received = jest.fn();
    const unsubscribe = notifications.addForegroundListener(received);
    const data = { category: 'journey', eventId: 'legacy-event', eventIdV2: 'canonical-event', recipientId: 'actor-a' };
    expect(mockReceived.size).toBe(1);
    try {
      for (const listener of mockReceived) listener({ request: { content: { data } } });
      expect(received).toHaveBeenCalledTimes(1);
      expect(received).toHaveBeenCalledWith(data);
    } finally { unsubscribe(); }
    expect(mockReceived.size).toBe(0);
    for (const listener of mockReceived) listener({ request: { content: { data } } });
    expect(received).toHaveBeenCalledTimes(1);
  });

  it('registers action categories with buttons that open the app only when they need it', async () => {
    const notifications = jest.requireActual<typeof import('../native/notifications')>('../native/notifications');
    await notifications.setActionCategories([{ identifier: 'meet_warning_member', actions: [
      { identifier: 'running_late', title: '我會晚到', opensApp: false },
      { identifier: 'need_help', title: '需要協助', opensApp: true },
    ] }]);
    expect(mockNotifications.setNotificationCategoryAsync).toHaveBeenCalledWith('meet_warning_member', [
      { identifier: 'running_late', buttonTitle: '我會晚到', options: { opensAppToForeground: false } },
      { identifier: 'need_help', buttonTitle: '需要協助', options: { opensAppToForeground: true } },
    ]);
  });

  it('delivers responses until unsubscribed and consumes the launch response once', async () => {
    const notifications = jest.requireActual<typeof import('../native/notifications')>('../native/notifications');
    const handler = jest.fn();
    const off = notifications.addResponseListener(handler);
    for (const listener of mockResponses) listener({ actionIdentifier: 'depart_now' });
    off();
    expect(mockResponses.size).toBe(0);
    expect(handler).toHaveBeenCalledWith({ actionIdentifier: 'depart_now' });

    expect(notifications.takeLaunchResponse()).toBeNull();
    expect(mockNotifications.clearLastNotificationResponse).not.toHaveBeenCalled();
    mockNotifications.getLastNotificationResponse.mockReturnValueOnce({ actionIdentifier: 'postpone_5' });
    expect(notifications.takeLaunchResponse()).toEqual({ actionIdentifier: 'postpone_5' });
    expect(mockNotifications.clearLastNotificationResponse).toHaveBeenCalledTimes(1);

    await notifications.registerResponseTask('hither-notification-action');
    expect(mockNotifications.registerTaskAsync).toHaveBeenCalledWith('hither-notification-action');
  });

  it('attaches the action category to local notifications', async () => {
    const notifications = jest.requireActual<typeof import('../native/notifications')>('../native/notifications');
    await notifications.scheduleLocalNotification({ title: 'T', body: 'B', data: { kind: 'departure_detected' }, categoryIdentifier: 'departure_detected_leader' });
    expect(mockNotifications.scheduleNotificationAsync).toHaveBeenLastCalledWith({
      content: { title: 'T', body: 'B', data: { kind: 'departure_detected' }, categoryIdentifier: 'departure_detected_leader' },
      trigger: null,
    });
    const at = new Date(Date.now() + 60_000);
    await notifications.scheduleLocalNotificationAt({ title: 'W', data: { kind: 'meetTimeWarn' } }, at);
    expect(mockNotifications.scheduleNotificationAsync).toHaveBeenLastCalledWith({
      content: { title: 'W', body: undefined, data: { kind: 'meetTimeWarn' }, sound: true },
      trigger: { type: 'date', date: at },
    });
  });
});
