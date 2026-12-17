jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));

const requestTrackingPermissionsAsync = jest.fn();
const isAvailable = jest.fn(() => true);
jest.mock('expo-tracking-transparency', () => ({
  requestTrackingPermissionsAsync: () => requestTrackingPermissionsAsync(),
  isAvailable: () => isAvailable(),
}));

import { Platform } from 'react-native';
import {
  __resetTrackingAuthorizationForTests,
  ensureTrackingAuthorization,
} from '../native/trackingTransparency';

beforeEach(() => {
  __resetTrackingAuthorizationForTests();
  requestTrackingPermissionsAsync.mockReset();
  isAvailable.mockReset().mockReturnValue(true);
  (Platform as { OS: string }).OS = 'ios';
});

describe('ensureTrackingAuthorization', () => {
  it('shows the system prompt once and reuses the result', async () => {
    requestTrackingPermissionsAsync.mockResolvedValue({ status: 'granted' });
    await expect(ensureTrackingAuthorization()).resolves.toBe(true);
    await expect(ensureTrackingAuthorization()).resolves.toBe(true);
    expect(requestTrackingPermissionsAsync).toHaveBeenCalledTimes(1);
  });

  it('reports denial as not authorized', async () => {
    requestTrackingPermissionsAsync.mockResolvedValue({ status: 'denied' });
    await expect(ensureTrackingAuthorization()).resolves.toBe(false);
  });

  it('allows a retry after the request throws', async () => {
    requestTrackingPermissionsAsync.mockRejectedValueOnce(new Error('boom'));
    await expect(ensureTrackingAuthorization()).resolves.toBe(false);
    requestTrackingPermissionsAsync.mockResolvedValue({ status: 'granted' });
    await expect(ensureTrackingAuthorization()).resolves.toBe(true);
  });

  it('never prompts on Android or when tracking is unavailable', async () => {
    (Platform as { OS: string }).OS = 'android';
    await expect(ensureTrackingAuthorization()).resolves.toBe(false);
    (Platform as { OS: string }).OS = 'ios';
    isAvailable.mockReturnValue(false);
    await expect(ensureTrackingAuthorization()).resolves.toBe(false);
    expect(requestTrackingPermissionsAsync).not.toHaveBeenCalled();
  });
});
