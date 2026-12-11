/**
 * Notifications boundary.
 *
 * The ONLY module that imports `expo-notifications`. Phase A: local
 * notifications + permission work in Expo Go. Remote push (APNs/FCM device
 * token) is NOT available in Android Expo Go — skip before calling remote
 * token APIs and warn once to use a development build.
 *
 * Deciding WHEN to push / WHO to push is server-side (Supabase Edge Function
 * + APNs/FCM), out of this client boundary's scope.
 */
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { requireOptionalNativeModule } from 'expo-modules-core';
import * as Notifications from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import { showAppNotice } from '../state/appNotice';
import { shouldDeliverOnce } from '../utils/notificationDeliveryPolicy';

/** Custom native module; `null` in Expo Go / when not built. */
const HitherNotifications = requireOptionalNativeModule<{
  getDevicePushToken?: () => Promise<string | null>;
}>('HitherNotifications');
const HitherLocation = requireOptionalNativeModule<{
  isDeviceLocked?: () => Promise<boolean | null>;
}>('HitherLocation');

let warnedAndroidExpoGoRemotePush = false;

function isAndroidExpoGo(): boolean {
  if (Platform.OS !== 'android') return false;
  return (
    Constants.executionEnvironment === ExecutionEnvironment.StoreClient ||
    Constants.appOwnership === 'expo'
  );
}

function warnAndroidExpoGoRemotePushOnce(): void {
  if (warnedAndroidExpoGoRemotePush) return;
  warnedAndroidExpoGoRemotePush = true;
  console.warn(
    '[native/notifications] Android Expo Go does not support remote push notifications. ' +
      'Use an Android development build (expo run:android / EAS dev client).',
  );
}

export interface LocalNotificationInput {
  title: string;
  body?: string;
  /** Arbitrary payload delivered with the notification. */
  data?: Record<string, unknown>;
  /** Registered action category whose buttons the notification shows. */
  categoryIdentifier?: string;
}

export interface NotificationActionButton {
  identifier: string;
  title: string;
  opensApp: boolean;
}

function localContent(input: LocalNotificationInput) {
  return {
    title: input.title,
    body: input.body,
    data: input.data ?? {},
    ...(input.categoryIdentifier ? { categoryIdentifier: input.categoryIdentifier } : {}),
  };
}

// Foreground presentation: without a handler, iOS suppresses notifications
// while the app is open. The interim local-notification flow (realtime event ->
// local notification) needs them visible in-app too, so always show a banner.
const presentedEvents = new Set<string>();
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const data = notification.request.content.data;
    if (data?.category === 'arrival') {
      // Old-account tokens may still receive delayed push. Never present an
      // arrival without a recipient matching the current authenticated actor.
      const { requireLocalActorId } = await import('../api/services/_helpers');
      const actor = await requireLocalActorId().catch(() => null);
      if (!actor || data.recipientId !== actor) return {
        shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false,
      };
    }
    const eventId = typeof data?.eventIdV2 === 'string' && data.eventIdV2.length > 0
      ? data.eventIdV2 : data?.eventId;
    const show = !(Platform.OS === 'ios' && notification.request.content.data?.kind === 'approach') && shouldDeliverOnce(
      presentedEvents, typeof eventId === 'string' ? eventId : null, 'device',
    );
    const content = notification.request.content;
    const arrivalInApp = show && AppState.currentState === 'active'
      && content.data?.category === 'arrival';
    if (arrivalInApp) showAppNotice({
      id: `arrival:${typeof eventId === 'string' ? eventId : notification.request.identifier}`,
      title: content.title ?? '', message: content.body ?? undefined,
    });
    return {
      shouldShowBanner: show && !arrivalInApp,
      shouldShowList: show && !arrivalInApp,
      shouldPlaySound: show,
      shouldSetBadge: false,
    };
  },
});

/** Request notification permission. Returns true if granted. */
export async function requestPermission(): Promise<boolean> {
  const { status } = await Notifications.requestPermissionsAsync();
  return status === 'granted';
}

/**
 * Native device push token (APNs/FCM). Returns null in Expo Go or when
 * unavailable, so callers must treat remote push as best-effort until a
 * Dev Build with the native module ships.
 *
 * Optional `HitherNotifications` is used only when it returns a non-empty
 * string. null / empty / missing methods fall through to expo-notifications
 * (FCM on Android, APNs on iOS). Android 13+ notification permission is
 * requested once via requestPermission(); denial returns null without retry
 * loops in this function.
 */
export async function getDevicePushToken(): Promise<string | null> {
  if (isAndroidExpoGo()) {
    warnAndroidExpoGoRemotePushOnce();
    return null;
  }

  if (HitherNotifications) {
    try {
      const fromNative = await HitherNotifications.getDevicePushToken?.();
      if (typeof fromNative === 'string' && fromNative.trim().length > 0) {
        return fromNative.trim();
      }
      // null / empty: fall through to Expo (FCM/APNs).
    } catch {
      // fall through to the Expo implementation
    }
  }

  try {
    const granted = await requestPermission();
    if (!granted) {
      return null;
    }
    const token = await Notifications.getDevicePushTokenAsync();
    return typeof token.data === 'string' ? token.data : String(token.data);
  } catch {
    console.warn(
      '[native/notifications] device push token unavailable (expected in Expo Go)',
    );
    return null;
  }
}

/**
 * Fire a local notification immediately (null trigger). Requests permission
 * first (same as scheduleLocalNotificationAt) so denied OS settings soft-fail
 * instead of throwing. Returns the scheduled id, or null if permission denied
 * / schedule failed. Callers must not block critical work on notify success.
 */
export async function scheduleLocalNotification(
  input: LocalNotificationInput,
): Promise<string | null> {
  try {
    if (input.data?.kind === 'approach' && Platform.OS === 'ios') {
      if (AppState.currentState === 'active' || await HitherLocation?.isDeviceLocked?.() !== true) return null;
    }
    if (AppState.currentState === 'active' && input.data?.category === 'arrival') {
      const eventId = typeof input.data.eventId === 'string' ? input.data.eventId : null;
      const id = eventId ?? `local-arrival:${Date.now()}`;
      if (shouldDeliverOnce(presentedEvents, eventId, 'device')) {
        showAppNotice({ id: `arrival:${id}`, title: input.title, message: input.body });
      }
      // In-app feedback does not depend on permission for system push banners.
      return id;
    }
    if (!(await requestPermission())) {
      return null;
    }
    return await Notifications.scheduleNotificationAsync({
      content: localContent(input),
      trigger: null,
    });
  } catch {
    console.warn('[native/notifications] scheduleLocalNotification failed');
    return null;
  }
}

/**
 * This-device alert when the leader auto-completes a gathering stop.
 *
 * Spec:
 * - Android → always local notification
 * - iOS → APNs / existing push path when a device token is registered
 *   (`complete_gathering_stop` notifies the acting leader via `target_user_id`);
 *   local notification only as fallback when no token (Expo Go / permission)
 *
 * Platform branching lives in this native boundary — UI screens must not call
 * `Platform.OS` for this decision.
 *
 * @returns which path was used (for contracts / diagnostics)
 */
export async function notifyThisDeviceAutoComplete(
  input: LocalNotificationInput,
): Promise<'local' | 'remote_expected' | 'none'> {
  try {
    if (Platform.OS === 'android') {
      const id = await scheduleLocalNotification(input);
      return id ? 'local' : 'none';
    }

    // iOS: prefer remote APNs when the device already registered a push token.
    const token = await getDevicePushToken();
    if (token) {
      // Remote path is owned by complete_gathering_stop → notify_push → APNs.
      // Do not also schedule local (avoids double banners).
      return 'remote_expected';
    }

    // No token (Expo Go / denied): local fallback so the leader still gets feedback.
    const id = await scheduleLocalNotification(input);
    return id ? 'local' : 'none';
  } catch {
    console.warn('[native/notifications] notifyThisDeviceAutoComplete failed');
    return 'none';
  }
}

/**
 * Schedule a local notification to fire AT a future date (OS-scheduled, so it
 * fires even if the app is backgrounded or closed — the OS also vibrates per
 * the user's notification settings). Returns the id, or null if the date is
 * already past / permission was denied. Used for gathering-point meet times.
 */
export async function scheduleLocalNotificationAt(
  input: LocalNotificationInput,
  date: Date,
): Promise<string | null> {
  if (date.getTime() <= Date.now()) {
    return null;
  }
  try {
    if (!(await requestPermission())) {
      return null;
    }
    return await Notifications.scheduleNotificationAsync({
      content: { ...localContent(input), sound: true },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date },
    });
  } catch {
    console.warn('[native/notifications] scheduleLocalNotificationAt failed');
    return null;
  }
}

/** Cancel a previously-scheduled local notification. Safe to call with a stale id. */
export async function cancelScheduledNotification(id: string): Promise<void> {
  try {
    await Notifications.cancelScheduledNotificationAsync(id);
  } catch {
    // already fired / unknown id — nothing to do
  }
}

/**
 * Subscribe to notifications arriving while the app is foregrounded. Returns an
 * unsubscribe function. Lets the UI add an in-app buzz on top of the OS banner.
 */
export function addForegroundListener(
  handler: (data: Record<string, unknown>) => void,
): () => void {
  const sub = Notifications.addNotificationReceivedListener((n) => {
    handler((n.request.content.data ?? {}) as Record<string, unknown>);
  });
  return () => sub.remove();
}

/** Registers the action buttons shown on notifications of each category. */
export async function setActionCategories(
  categories: ReadonlyArray<{ identifier: string; actions: readonly NotificationActionButton[] }>,
): Promise<void> {
  await Promise.all(categories.map(category => Notifications.setNotificationCategoryAsync(
    category.identifier,
    category.actions.map(action => ({
      identifier: action.identifier,
      buttonTitle: action.title,
      options: { opensAppToForeground: action.opensApp },
    })),
  )));
}

/** Subscribe to taps and action buttons on any notification. */
export function addResponseListener(handler: (response: unknown) => void): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener(handler);
  return () => sub.remove();
}

/** The response that launched or reopened the app, consumed so it is handled once. */
export function takeLaunchResponse(): unknown {
  const response = Notifications.getLastNotificationResponse();
  if (response) Notifications.clearLastNotificationResponse();
  return response;
}

/**
 * Route action responses that arrive while the app is not in the foreground to
 * a defined task. Android runs such tasks headlessly; iOS delivers action
 * responses only to the response listener, so the task is not registered there.
 */
export async function registerResponseTask(taskName: string): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.registerTaskAsync(taskName);
}
