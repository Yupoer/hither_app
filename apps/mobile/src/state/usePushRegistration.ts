import { createElement, type ReactElement } from 'react';
import { useMountEffect } from '../hooks/useMountEffect';
import { Platform } from 'react-native';
import { notifications } from '../native';
import { savePushToken } from '../api/client';
import { useSession } from './SessionContext';

export type PushPlatform = 'ios' | 'android';

let remotePushRegistered = false;
const remotePushListeners = new Set<() => void>();

function setRemotePushRegistered(next: boolean): void {
  if (remotePushRegistered === next) return;
  remotePushRegistered = next;
  for (const listener of remotePushListeners) listener();
}

export const isRemotePushRegistered = () => remotePushRegistered;

export function subscribeRemotePushRegistered(listener: () => void): () => void {
  remotePushListeners.add(listener);
  return () => {
    remotePushListeners.delete(listener);
  };
}

export function __setRemotePushRegisteredForTests(next: boolean): void {
  setRemotePushRegistered(next);
}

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
        if (active) setRemotePushRegistered(Boolean(token));
      } catch {
        setRemotePushRegistered(false);
      }
    })();
    return () => {
      active = false;
      setRemotePushRegistered(false);
    };
  });
  return null;
}
