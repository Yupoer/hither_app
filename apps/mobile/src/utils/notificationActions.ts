import type { TranslationKey } from '../i18n';

/** Buttons on departure notifications. `opensApp: false` runs without bringing the app forward. */
export const NOTIFICATION_ACTIONS = {
  depart_now: { titleKey: 'notificationAction.departNow', opensApp: true },
  postpone_5: { titleKey: 'notificationAction.postpone5', opensApp: false },
  running_late: { titleKey: 'notificationAction.runningLate', opensApp: false },
  need_help: { titleKey: 'notificationAction.needHelp', opensApp: true },
} as const satisfies Record<string, { titleKey: TranslationKey; opensApp: boolean }>;

export type NotificationActionId = keyof typeof NOTIFICATION_ACTIONS;

/** Category identifiers shared with send-push `alertActionCategory`. */
export const NOTIFICATION_CATEGORIES = {
  meet_warning_leader: ['depart_now', 'postpone_5'],
  meet_warning_member: ['running_late', 'need_help'],
  meet_start_held_leader: ['depart_now', 'postpone_5'],
  departure_detected_leader: ['depart_now'],
} as const satisfies Record<string, readonly NotificationActionId[]>;

export type NotificationCategoryId = keyof typeof NOTIFICATION_CATEGORIES;

export const POSTPONE_MINUTES = 5;

export type NotificationIntent =
  | { kind: 'depart_now'; groupId: string; destinationId: string }
  | { kind: 'postpone'; groupId: string; destinationId: string; minutes: number }
  | { kind: 'running_late'; groupId: string }
  | { kind: 'need_help'; groupId: string }
  | { kind: 'roll_call'; groupId: string; destinationId: string };

/** Intents that need the map screen; the rest run as soon as the response arrives. */
export type MapIntent = Extract<NotificationIntent, { kind: 'depart_now' | 'roll_call' }>;

export function isMapIntent(intent: NotificationIntent): intent is MapIntent {
  return intent.kind === 'depart_now' || intent.kind === 'roll_call';
}

export const DEFAULT_ACTION_IDENTIFIER = 'expo.modules.notifications.actions.DEFAULT';

/** Notification kinds whose tap opens the roll call for their stop. */
const ROLL_CALL_TAP = new Set(['meet_warning', 'meetTimeWarn', 'meet_start_held']);

export interface NotificationActionResponse {
  identifier: string;
  actionIdentifier: string;
  data: Record<string, unknown>;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function notificationIntent(response: NotificationActionResponse): NotificationIntent | null {
  const groupId = text(response.data.groupId);
  if (!groupId) return null;
  const destinationId = text(response.data.destinationId);
  switch (response.actionIdentifier) {
    case DEFAULT_ACTION_IDENTIFIER: {
      const kind = text(response.data.category) ?? text(response.data.kind);
      return kind && ROLL_CALL_TAP.has(kind) && destinationId ? { kind: 'roll_call', groupId, destinationId } : null;
    }
    case 'depart_now':
      return destinationId ? { kind: 'depart_now', groupId, destinationId } : null;
    case 'postpone_5':
      return destinationId ? { kind: 'postpone', groupId, destinationId, minutes: POSTPONE_MINUTES } : null;
    case 'running_late':
      return { kind: 'running_late', groupId };
    case 'need_help':
      return { kind: 'need_help', groupId };
    default:
      return null;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function contentData(content: Record<string, unknown>): Record<string, unknown> | null {
  const data = record(content.data);
  const encoded = text(data?.dataString) ?? text(content.dataString);
  if (!encoded) return data && Object.keys(data).length > 0 ? data : null;
  try {
    return record(JSON.parse(encoded));
  } catch {
    return null;
  }
}

/**
 * Reads a response from the JS listener or from an Android background task
 * bundle, where the payload may arrive as `dataString`. iOS exposes the
 * top-level fields of a direct APNs payload only as the push trigger payload.
 */
export function parseNotificationResponse(raw: unknown): NotificationActionResponse | null {
  const response = record(raw);
  const request = record(record(response?.notification)?.request);
  const content = record(request?.content);
  const identifier = text(request?.identifier);
  const actionIdentifier = text(response?.actionIdentifier);
  if (!identifier || !actionIdentifier || !content) return null;
  const pushPayload = record(record(request?.trigger)?.payload);
  return { identifier, actionIdentifier, data: contentData(content) ?? pushPayload ?? {} };
}
