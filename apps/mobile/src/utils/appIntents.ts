import type { AppIntentInvocation, AppIntentReply } from '../native/appIntents';
import type { PlaceResult } from '../native/maps';
import type { TranslationKey } from '../i18n';
import type { Language } from '../state/PreferencesContext';
import { quickCommandGridItems, type CommandType, type Coordinates, type Destination } from '../types';
import { distanceMeters } from './geo';
import { ARRIVAL_RADIUS_M } from './journeyProgress';
import { alignMeetTimeToTripDay, clampDateNotBeforeToday } from './meetTime';
import { getOperationErrorMessage } from './operationError';

type FixedCommand = Exclude<CommandType, 'custom'>;

export type AppIntentRequest =
  | { kind: 'set_gathering_point' | 'add_gathering_point'; place: PlaceResult; meetAt: Date | null }
  | { kind: 'set_gathering_time'; meetAt: Date }
  | { kind: 'start_journey'; to: Coordinates | null }
  | { kind: 'stop_journey' }
  | { kind: 'send_quick_command'; command: string };

export type JourneyStartRefusal =
  | 'already_started'
  | 'confirm_switch'
  | 'permission_denied'
  | 'services_disabled'
  | 'within_arrival_range'
  | 'interrupted'
  | 'failed';

export type JourneyStart = JourneyStartRefusal | { saved: Promise<boolean> };

export interface AppIntentTeam {
  language: Language;
  isLeader: boolean;
  canEditItinerary: boolean;
  phase: 'empty' | 'ready' | 'going' | 'arrived';
  stop: Destination | null;
  openStops: readonly Destination[];
  atDestinationLimit: boolean;
  tripDay: number;
  departureDate: string | null | undefined;
  t: (key: TranslationKey, params?: Record<string, string | number>) => string;
  addPlace: (place: PlaceResult, position: 'next' | 'last') => Promise<string | undefined>;
  suggestPlace: (place: PlaceResult) => Promise<boolean>;
  setMeetTime: (destinationId: string, meetAt: Date) => Promise<void>;
  startJourney: (stop: Destination) => Promise<JourneyStart>;
  requestStart: (stop: Destination) => Promise<void>;
  endJourney: () => Promise<boolean>;
  sendCommand: (command: FixedCommand, label: string) => Promise<void>;
}

const START_REFUSALS: Record<JourneyStartRefusal, TranslationKey> = {
  already_started: 'appIntent.alreadyStarted',
  confirm_switch: 'appIntent.confirmSwitch',
  permission_denied: 'map.locationPermissionDenied',
  services_disabled: 'nav.startLocationServicesDisabled',
  within_arrival_range: 'nav.alreadyWithinArrivalRange',
  interrupted: 'appIntent.startUnconfirmed',
  failed: 'appIntent.startUnconfirmed',
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function coordinates(value: unknown): Coordinates | null {
  const { latitude, longitude } = record(value);
  return typeof latitude === 'number' && typeof longitude === 'number' ? { latitude, longitude } : null;
}

export function parseAppIntent({ name, parameters }: AppIntentInvocation): AppIntentRequest | null {
  const meetAt = typeof parameters.meetAtMs === 'number' ? new Date(parameters.meetAtMs) : null;
  switch (name) {
    case 'set_gathering_point':
    case 'add_gathering_point': {
      const place = record(parameters.place);
      const at = coordinates(place.coordinates);
      if (!at || typeof place.name !== 'string' || !place.name.trim()) return null;
      const address = typeof place.address === 'string' && place.address ? place.address : undefined;
      return { kind: name, meetAt, place: { id: `${at.latitude},${at.longitude}`, name: place.name.trim(), address, coordinates: at } };
    }
    case 'set_gathering_time':
      return meetAt ? { kind: name, meetAt } : null;
    case 'start_journey':
      return { kind: name, to: coordinates(parameters.to) };
    case 'stop_journey':
      return { kind: name };
    case 'send_quick_command':
      return typeof parameters.command === 'string' ? { kind: name, command: parameters.command } : null;
    default:
      return null;
  }
}

function meetTimeOnDay(value: Date, day: number, team: AppIntentTeam): Date {
  return clampDateNotBeforeToday(alignMeetTimeToTripDay(value, team.departureDate, day));
}

function formatMeetTime(value: Date, language: Language): string {
  return value.toLocaleString(language === 'zh' ? 'zh-TW' : 'en-GB', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
}

async function addGatheringPoint(
  request: Extract<AppIntentRequest, { place: PlaceResult }>,
  team: AppIntentTeam,
): Promise<AppIntentReply> {
  const { t } = team;
  const { place, meetAt } = request;
  if (!team.canEditItinerary) {
    if (!await team.suggestPlace(place)) return { ok: false, message: t('command.sendFailed') };
    return { ok: true, message: t(meetAt ? 'appIntent.suggestedWithoutTime' : 'appIntent.suggested', { title: place.name }) };
  }
  if (team.atDestinationLimit) return { ok: false, message: t('appIntent.destinationLimit') };
  const next = request.kind === 'set_gathering_point';
  const id = await team.addPlace(place, next ? 'next' : 'last');
  const added = t(next ? 'appIntent.gatheringPointSet' : 'appIntent.gatheringPointAdded', { title: place.name });
  if (!meetAt) return { ok: true, message: added };
  const time = meetTimeOnDay(meetAt, team.tripDay, team);
  try {
    if (!id) throw new Error('destination_id_missing');
    await team.setMeetTime(id, time);
  } catch {
    return { ok: false, message: t('appIntent.addedWithoutTime', { title: place.name }) };
  }
  return { ok: true, message: `${added}${t('appIntent.withTime', { time: formatMeetTime(time, team.language) })}` };
}

async function startJourney(to: Coordinates | null, team: AppIntentTeam): Promise<AppIntentReply> {
  const { t } = team;
  const stop = to
    ? team.openStops.find(item => distanceMeters(item.coordinates, to) <= ARRIVAL_RADIUS_M)
    : team.stop;
  if (!stop) return { ok: false, message: t(to ? 'appIntent.notInItinerary' : 'appIntent.noGatheringPoint') };
  const current = stop.id === team.stop?.id;
  if (current && team.phase === 'going') return { ok: false, message: t('appIntent.alreadyStarted') };
  if (current && team.phase === 'arrived') return { ok: false, message: t('appIntent.everyoneArrived') };
  if (!team.canEditItinerary) {
    await team.requestStart(stop);
    return { ok: true, message: t('appIntent.startRequested', { title: stop.title }) };
  }
  const start = await team.startJourney(stop);
  if (typeof start === 'string') return { ok: false, message: t(START_REFUSALS[start]) };
  return await start.saved
    ? { ok: true, message: t('appIntent.started', { title: stop.title }) }
    : { ok: false, message: t('appIntent.startUnconfirmed') };
}

async function run(request: AppIntentRequest, team: AppIntentTeam): Promise<AppIntentReply> {
  const { t } = team;
  switch (request.kind) {
    case 'set_gathering_point':
    case 'add_gathering_point':
      return addGatheringPoint(request, team);
    case 'set_gathering_time': {
      if (!team.canEditItinerary) return { ok: false, message: t('appIntent.leaderOnly') };
      if (!team.stop) return { ok: false, message: t('appIntent.noGatheringPoint') };
      const time = meetTimeOnDay(request.meetAt, team.stop.day || 1, team);
      await team.setMeetTime(team.stop.id, time);
      return { ok: true, message: t('appIntent.timeSet', { title: team.stop.title, time: formatMeetTime(time, team.language) }) };
    }
    case 'start_journey':
      return startJourney(request.to, team);
    case 'stop_journey':
      if (!team.canEditItinerary) return { ok: false, message: t('appIntent.leaderOnly') };
      if (team.phase !== 'going') return { ok: false, message: t('appIntent.notStarted') };
      return await team.endJourney()
        ? { ok: true, message: t('appIntent.ended') }
        : { ok: false, message: t('map.setFailedTitle') };
    case 'send_quick_command': {
      const item = quickCommandGridItems(team.isLeader)
        .find(candidate => candidate.kind === 'fixed' && candidate.type === request.command);
      if (item?.kind !== 'fixed') {
        return { ok: false, message: t(team.isLeader ? 'appIntent.memberCommand' : 'appIntent.leaderCommand') };
      }
      const label = t(`command.${item.type}`);
      await team.sendCommand(item.type, label);
      return { ok: true, message: t('appIntent.commandSent', { command: label }) };
    }
  }
}

export async function answerAppIntent(invocation: AppIntentInvocation, team: AppIntentTeam): Promise<AppIntentReply> {
  const request = parseAppIntent(invocation);
  if (!request) return { ok: false, message: team.t('appIntent.unsupported') };
  try {
    return await run(request, team);
  } catch (cause) {
    return { ok: false, message: getOperationErrorMessage(cause, team.language) };
  }
}
