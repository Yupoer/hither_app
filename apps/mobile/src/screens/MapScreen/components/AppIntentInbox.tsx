import React, { useState } from 'react';
import { addDestination, requestGatheringStart, sendCommand, setDestinationMeetTime } from '../../../api/client';
import { useMountEffect } from '../../../hooks/useMountEffect';
import * as appIntents from '../../../native/appIntents';
import { answerAppIntent, type AppIntentTeam } from '../../../utils/appIntents';

export interface AppIntentInboxProps extends Omit<AppIntentTeam, 'addPlace' | 'setMeetTime' | 'requestStart' | 'sendCommand'> {
  groupId: string;
  scopeId: string | undefined;
  tripDay: number;
  defaultRedMinutes: number;
  onItineraryChange: () => void;
}

function Subscription({ onInvocation }: { onInvocation: (invocation: appIntents.AppIntentInvocation) => void }) {
  useMountEffect(() => appIntents.subscribeInvocations(onInvocation));
  return null;
}

function Runner({ run }: { run: () => void }) {
  useMountEffect(run);
  return null;
}

/** Runs Siri and Shortcuts requests with the open team's current role, itinerary and journey. */
export function AppIntentInbox({ groupId, scopeId, tripDay, defaultRedMinutes, onItineraryChange, ...team }: AppIntentInboxProps) {
  const [invocations, setInvocations] = useState<appIntents.AppIntentInvocation[]>([]);

  async function run(invocation: appIntents.AppIntentInvocation) {
    const reply = await answerAppIntent(invocation, {
      ...team,
      addPlace: async (place, position) => {
        const id = await addDestination(groupId, {
          title: place.name,
          address: place.address,
          coordinates: place.coordinates,
          day: tripDay,
          ...(position === 'next' ? { placement: 'firstStop' } : {}),
        }, scopeId);
        onItineraryChange();
        return id;
      },
      setMeetTime: async (destinationId, meetAt) => {
        const redMinutes = team.openStops.find(stop => stop.id === destinationId)?.meetRedMinutes ?? defaultRedMinutes;
        await setDestinationMeetTime(destinationId, meetAt.toISOString(), redMinutes, groupId);
        onItineraryChange();
      },
      requestStart: stop => requestGatheringStart(groupId, stop.id),
      sendCommand: (command, label) => sendCommand(groupId, command, label),
    });
    appIntents.completeInvocation(invocation.id, reply);
  }

  return (
    <>
      <Subscription onInvocation={invocation => setInvocations(current => [...current, invocation])} />
      {invocations.map(invocation => (
        <Runner key={invocation.id} run={() => {
          setInvocations(current => current.filter(item => item.id !== invocation.id));
          void run(invocation);
        }} />
      ))}
    </>
  );
}
