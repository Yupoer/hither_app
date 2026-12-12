import * as TaskManager from 'expo-task-manager';
import { AppState } from 'react-native';
import { getActiveLanguage, onActiveLanguageChange, translate } from '../i18n';
import type { Language } from './PreferencesContext';
import { notifications } from '../native';
import {
  NOTIFICATION_ACTIONS,
  NOTIFICATION_CATEGORIES,
  isMapIntent,
  notificationIntent,
  parseNotificationResponse,
  type NotificationIntent,
} from '../utils/notificationActions';
import { getOperationErrorMessage } from '../utils/operationError';
import { queueMapIntent } from './notificationIntents';
import { claimOnce } from './onceKeys';

export const NOTIFICATION_ACTION_TASK = 'hither-notification-action';

export function actionCategories(language: Language) {
  return Object.entries(NOTIFICATION_CATEGORIES).map(([identifier, actions]) => ({
    identifier,
    actions: actions.map(action => ({
      identifier: action,
      title: translate(language, NOTIFICATION_ACTIONS[action].titleKey),
      opensApp: NOTIFICATION_ACTIONS[action].opensApp,
    })),
  }));
}

export async function syncActionCategories(language: Language = getActiveLanguage()): Promise<void> {
  await notifications.setActionCategories(actionCategories(language));
}

async function runIntent(intent: NotificationIntent): Promise<void> {
  if (isMapIntent(intent)) {
    queueMapIntent(intent);
    return;
  }
  if (intent.kind === 'postpone') {
    const { postponeDestinationMeetTime } = await import('../api/services/DestinationService');
    await postponeDestinationMeetTime(intent.destinationId, intent.minutes);
    return;
  }
  const { sendCommand } = await import('../api/services/NotificationService');
  const { flushCoreOperationOutbox } = await import('./coreDataSync');
  await sendCommand(intent.groupId, intent.kind, translate(getActiveLanguage(), `command.${intent.kind}`));
  await flushCoreOperationOutbox();
}

/**
 * Acts on a notification tap or action button once, whichever of the
 * listener, the launch response or the Android task delivers it first.
 */
export async function handleNotificationResponse(raw: unknown): Promise<void> {
  const response = parseNotificationResponse(raw);
  const intent = response && notificationIntent(response);
  if (!response || !intent) return;
  if (!(await claimOnce('notification_response', `${response.identifier}:${response.actionIdentifier}`))) return;
  try {
    await runIntent(intent);
  } catch (cause) {
    const language = getActiveLanguage();
    await notifications.scheduleLocalNotification({
      title: translate(language, 'map.setFailedTitle'),
      body: getOperationErrorMessage(cause, language),
    });
  }
}

function handleLaunchResponse(): void {
  void handleNotificationResponse(notifications.takeLaunchResponse());
}

if (!TaskManager.isTaskDefined(NOTIFICATION_ACTION_TASK)) {
  TaskManager.defineTask(NOTIFICATION_ACTION_TASK, async ({ data, error }) => {
    if (!error) await handleNotificationResponse(data);
  });
}
void notifications.registerResponseTask(NOTIFICATION_ACTION_TASK).catch(() => undefined);
notifications.addResponseListener(raw => void handleNotificationResponse(raw));
handleLaunchResponse();
void syncActionCategories().catch(() => undefined);
onActiveLanguageChange(language => void syncActionCategories(language).catch(() => undefined));
AppState.addEventListener('change', state => {
  if (state === 'active') handleLaunchResponse();
});
