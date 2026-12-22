import { createElement, type ReactElement } from 'react';
import { useMountEffect } from '../hooks/useMountEffect';
import { Platform } from 'react-native';
import { notifications } from '../native';
import { savePushToken } from '../api/client';
import { useSession } from './SessionContext';

export type PushPlatform = 'ios' | 'android';

let remotePushRegistered = false;

/** Whether the server can reach this device by push for the signed-in user. */
export const isRemotePushRegistered = () => remotePushRegistered;

/**
 * Register this device for remote push once a user is signed in.
 *
 * Requests notification permission, fetches the native device push token
 * (APNs on iOS / FCM on Android via expo-notifications, with optional native
 * module fall-through), and upserts it to `push_tokens` with `platform` so
 * send-push can fan out to APNs or FCM. Safe everywhere: null token is a no-op.
 *
 * Keyed on the user id so a fresh sign-in re-registers; one-shot per user.
 * Logout revokes this installation before its authenticated session is removed.
 */
export function usePushRegistration(): ReactElement {
  const { user } = useSession();
  const userId = user?.id ?? null;

  return createElement(PushRegistration, { key: userId, userId });
}

function PushRegistration({ userId }: { userId: string | null }) {
  useMountEffect(() => {
    if (!userId) return;
    let active = true;
    void (async () => {
      try {
        await notifications.requestPermission();
        const token = await notifications.getDevicePushToken();
        const platform: PushPlatform =
          Platform.OS === 'android' ? 'android' : 'ios';
        if (!active) return;
        await savePushToken(token, platform, userId);
        if (active) remotePushRegistered = Boolean(token);
      } catch {
        // Best-effort: remote push simply stays unavailable for this session.
      }
    })();
    return () => {
      active = false;
      remotePushRegistered = false;
    };
  });
  return null;
}
