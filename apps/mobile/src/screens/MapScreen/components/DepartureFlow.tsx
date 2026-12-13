import React, { useState } from 'react';
import { Alert } from 'react-native';
import { sendCommand, setDestinationMeetTime } from '../../../api/client';
import { useMountEffect } from '../../../hooks/useMountEffect';
import type { TranslationKey } from '../../../i18n';
import { notifications } from '../../../native';
import { subscribeMapIntents, takeMapIntents } from '../../../state/notificationIntents';
import { claimOnce } from '../../../state/onceKeys';
import { rollCallDemoStartedAt, stopRollCallDemo, subscribeRollCallDemo } from '../../../state/rollCallDemo';
import type { DailyAccommodation, Destination, MemberLocation } from '../../../types';
import type { NavigationSession } from '../../../types/navigation';
import {
  departureOrigin,
  detectDeparture,
  nextDepartureLeg,
  postponedMeetAt,
  upcomingRollCall,
  type DepartureFix,
} from '../../../utils/departureFlow';
import { ARRIVAL_RADIUS_M } from '../../../utils/journeyProgress';
import { POSTPONE_MINUTES, type MapIntent } from '../../../utils/notificationActions';
import { getOperationErrorMessage } from '../../../utils/operationError';
import { buildRollCall } from '../../../utils/rollCall';
import { ROLL_CALL_DEMO_DURATION_MS, ROLL_CALL_DEMO_ORIGIN, rollCallDemoMembers } from '../../../utils/rollCallDemo';
import { currentTripDayNumber } from '../../../utils/tripDay';
import { RollCallModal } from './RollCallModal';

type Translate = (key: TranslationKey, params?: Record<string, string | number>) => string;

const ROLL_CALL_TICK_MS = 15_000;
const DETECTION_TICK_MS = 60_000;
const DEMO_TICK_MS = 250;

export interface DepartureFlowProps {
  groupId: string | null;
  userId: string | null;
  /** The viewer leads this scope's itinerary. */
  canLead: boolean;
  scopeId: string | null;
  members: readonly MemberLocation[];
  /** Every stop of the viewer's scope, completed ones included. */
  destinations: readonly Destination[];
  dailyAccommodations: readonly DailyAccommodation[];
  departureDate: string | null | undefined;
  tripDays: number | null | undefined;
  /** This scope's navigation session. */
  session: NavigationSession | null;
  defaultRedMinutes: number;
  gatheringHeight?: number;
  t: Translate;
  departNow: (destination: Destination) => void;
}

function inScope(member: MemberLocation, scopeId: string | null): boolean {
  return (member.subgroupId ?? null) === scopeId;
}

function fixOf(member: MemberLocation): DepartureFix {
  const at = member.capturedAt ?? member.uploadedAt ?? member.lastUpdated;
  const capturedAtMs = at ? Date.parse(at) : NaN;
  return {
    userId: member.userId,
    coordinates: member.coordinates,
    capturedAtMs: Number.isFinite(capturedAtMs) ? capturedAtMs : null,
    accuracyM: member.accuracyM,
  };
}

/** Opens the roll call when a stop's warning moment passes while the app is open. */
function RollCallAlarm({ warnAtMs, meetAtMs, onWarn, onPassed }: {
  warnAtMs: number;
  meetAtMs: number;
  onWarn: () => void;
  onPassed: () => void;
}) {
  useMountEffect(() => {
    const now = Date.now();
    if (now >= meetAtMs) {
      onPassed();
      return undefined;
    }
    const warn = setTimeout(onWarn, Math.max(0, warnAtMs - now));
    const passed = setTimeout(onPassed, meetAtMs - now + 1_000);
    return () => {
      clearTimeout(warn);
      clearTimeout(passed);
    };
  });
  return null;
}

function Ticker({ everyMs, onTick }: { everyMs: number; onTick: (nowMs: number) => void }) {
  useMountEffect(() => {
    onTick(Date.now());
    const timer = setInterval(() => onTick(Date.now()), everyMs);
    return () => clearInterval(timer);
  });
  return null;
}

function MapIntentInbox({ groupId, onIntents }: { groupId: string; onIntents: (intents: MapIntent[]) => void }) {
  useMountEffect(() => {
    const drain = () => {
      const intents = takeMapIntents(groupId);
      if (intents.length > 0) onIntents(intents);
    };
    drain();
    return subscribeMapIntents(drain);
  });
  return null;
}

function IntentRunner({ run }: { run: () => void }) {
  useMountEffect(run);
  return null;
}

function DepartureNotice({ noticeKey, groupId, next, t }: { noticeKey: string; groupId: string; next: Destination; t: Translate }) {
  useMountEffect(() => {
    void claimOnce('departure_detected', noticeKey).then(first => {
      if (!first) return;
      return notifications.scheduleLocalNotification({
        title: t('departure.detectedTitle'),
        body: t('departure.detectedBody', { title: next.title }),
        categoryIdentifier: 'departure_detected_leader',
        data: { kind: 'departure_detected', groupId, destinationId: next.id },
      });
    });
  });
  return null;
}

function DemoRollCall({ startedAt, gatheringHeight, t }: { startedAt: number; gatheringHeight?: number; t: Translate }) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const rollCall = buildRollCall(rollCallDemoMembers(nowMs - startedAt, nowMs), ROLL_CALL_DEMO_ORIGIN.coordinates, nowMs, ARRIVAL_RADIUS_M);
  return (
    <>
      <Ticker everyMs={DEMO_TICK_MS} onTick={setNowMs} />
      <RollCallModal originTitle={ROLL_CALL_DEMO_ORIGIN.title} rollCall={rollCall} meetAtMs={startedAt + ROLL_CALL_DEMO_DURATION_MS + 3 * 60_000}
        nowMs={nowMs} isLeader canReportLate={false} gatheringHeight={gatheringHeight} t={t}
        onPostpone={() => undefined} onDepart={() => undefined} onRunningLate={() => undefined} onClosed={stopRollCallDemo} />
    </>
  );
}

/**
 * Departure aids around 集合出發時間: the roll call at the warning moment or
 * from a notification, notification actions that need the map, and the
 * leader's notice when the group seems to have left without starting.
 */
export function DepartureFlow(props: DepartureFlowProps) {
  const { groupId, userId, canLead, scopeId, members, destinations, dailyAccommodations, departureDate, session, t } = props;
  const [openStopId, setOpenStopId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [demoStartedAt, setDemoStartedAt] = useState(rollCallDemoStartedAt);
  const [intents, setIntents] = useState<{ id: number; intent: MapIntent }[]>([]);
  const [nextIntentId, setNextIntentId] = useState(0);

  const activeSession = session?.status === 'active' ? session : null;
  const gathering = activeSession ? {
    destinationId: activeSession.destinationId,
    title: activeSession.destination.name,
    coordinates: activeSession.destination.coordinates,
  } : null;
  const scopeMembers = members.filter(member => inScope(member, scopeId) && !member.solo);
  const upcoming = upcomingRollCall(destinations, nowMs, props.defaultRedMinutes);

  const target = openStopId ? destinations.find(stop => stop.id === openStopId) ?? null : null;
  const origin = target ? departureOrigin({ target, destinations, gathering, dailyAccommodations, departureDate }) : null;
  if (openStopId && !origin) setOpenStopId(null);
  const radiusM = origin?.kind === 'gathering' && activeSession ? activeSession.destination.arrivalRadiusMeters : ARRIVAL_RADIUS_M;
  const rollCall = origin ? buildRollCall(scopeMembers, origin.coordinates, nowMs, radiusM) : null;
  const meetAtMs = target?.meetAt ? Date.parse(target.meetAt) : NaN;
  const meIsPending = !!rollCall?.pending.some(row => row.userId === userId);

  const leg = canLead && !activeSession ? nextDepartureLeg({
    destinations, dailyAccommodations, departureDate, today: currentTripDayNumber(departureDate, props.tripDays),
  }) : null;
  const detection = leg && userId ? detectDeparture({
    origin: leg.origin.coordinates,
    next: { coordinates: leg.next.coordinates, meetAt: leg.next.meetAt },
    hasActiveSession: !!activeSession,
    nowMs,
    leaderId: userId,
    members: scopeMembers.map(fixOf),
  }) : null;

  function openRollCall(destinationId: string) {
    setOpenStopId(destinationId);
  }

  function runIntent(intent: MapIntent) {
    if (intent.kind === 'roll_call') {
      openRollCall(intent.destinationId);
      return;
    }
    const stop = destinations.find(item => item.id === intent.destinationId);
    if (stop && canLead) props.departNow(stop);
  }

  function showFailure(error: unknown) {
    Alert.alert(t('map.setFailedTitle'), getOperationErrorMessage(error));
  }

  return (
    <>
      {groupId ? (
        <MapIntentInbox key={groupId} groupId={groupId} onIntents={received => {
          setIntents(current => [...current, ...received.map((intent, index) => ({ id: nextIntentId + index, intent }))]);
          setNextIntentId(id => id + received.length);
        }} />
      ) : null}
      {intents.map(({ id, intent }) => (
        <IntentRunner key={`intent-${id}`} run={() => {
          runIntent(intent);
          setIntents(current => current.filter(item => item.id !== id));
        }} />
      ))}
      <DemoSubscription onChange={setDemoStartedAt} />
      {upcoming ? (
        <RollCallAlarm key={upcoming.key} warnAtMs={upcoming.warnAtMs} meetAtMs={upcoming.meetAtMs}
          onWarn={() => void claimOnce('roll_call', upcoming.key).then(first => { if (first) openRollCall(upcoming.stop.id); })}
          onPassed={() => setNowMs(Date.now())} />
      ) : null}
      {leg ? <Ticker everyMs={DETECTION_TICK_MS} onTick={setNowMs} /> : null}
      {groupId && leg && detection?.kind === 'departed' ? (
        <DepartureNotice key={`${leg.origin.id}:${leg.next.id}`} noticeKey={`${leg.origin.id}:${leg.next.id}`}
          groupId={groupId} next={leg.next} t={t} />
      ) : null}
      {target && origin && rollCall && groupId ? (
        <>
          <Ticker everyMs={ROLL_CALL_TICK_MS} onTick={setNowMs} />
          <RollCallModal
            key={target.id}
            originTitle={origin.title}
            rollCall={rollCall}
            meetAtMs={Number.isFinite(meetAtMs) ? meetAtMs : nowMs}
            nowMs={nowMs}
            isLeader={canLead}
            canReportLate={meIsPending}
            gatheringHeight={props.gatheringHeight}
            t={t}
            onPostpone={() => {
              if (!target.meetAt) return;
              setDestinationMeetTime(target.id, postponedMeetAt(target.meetAt, Date.now(), POSTPONE_MINUTES),
                target.meetRedMinutes ?? props.defaultRedMinutes, groupId).catch(showFailure);
            }}
            onDepart={() => props.departNow(target)}
            onRunningLate={() => { sendCommand(groupId, 'running_late', t('command.running_late')).catch(showFailure); }}
            onClosed={() => setOpenStopId(null)}
          />
        </>
      ) : null}
      {demoStartedAt != null ? (
        <DemoRollCall key={demoStartedAt} startedAt={demoStartedAt} gatheringHeight={props.gatheringHeight} t={t} />
      ) : null}
    </>
  );
}

function DemoSubscription({ onChange }: { onChange: (startedAt: number | null) => void }) {
  useMountEffect(() => subscribeRollCallDemo(() => onChange(rollCallDemoStartedAt())));
  return null;
}
