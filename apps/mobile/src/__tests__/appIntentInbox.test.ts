import React from 'react';
import type { AppIntentInvocation } from '../native/appIntents';
import type { Destination } from '../types';

let queue: AppIntentInvocation[] = [];
let notify: (() => void) | undefined;
const mockNative = {
  addListener: jest.fn((_event: string, listener: () => void) => {
    notify = listener;
    return { remove: () => { notify = undefined; } };
  }),
  pendingInvocations: () => [...queue],
  claimInvocation: (id: string) => {
    const waiting = queue.some(item => item.id === id);
    queue = queue.filter(item => item.id !== id);
    return waiting;
  },
  completeInvocation: jest.fn(),
};
jest.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => mockNative }));
jest.mock('../api/client', () => ({
  addDestination: jest.fn(async () => 'new-stop'),
  setDestinationMeetTime: jest.fn(async () => undefined),
  requestGatheringStart: jest.fn(async () => undefined),
  sendCommand: jest.fn(async () => undefined),
}));

import { addDestination, requestGatheringStart, sendCommand, setDestinationMeetTime } from '../api/client';
import { AppIntentInbox, type AppIntentInboxProps } from '../screens/MapScreen/components/AppIntentInbox';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { act, create } = require('react-test-renderer') as typeof import('react-test-renderer');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const station = { id: 'stop-1', title: '公館站', coordinates: { latitude: 25.0147, longitude: 121.5344 }, meetRedMinutes: 7 } as Destination;
const place = { name: '大安森林公園', address: '台北市', coordinates: { latitude: 25.03, longitude: 121.535 } };
const meetAt = new Date();
meetAt.setHours(23, 30, 0, 0);

const props: AppIntentInboxProps = {
  groupId: 'group-1', scopeId: 'scope-1', tripDay: 2, departureDate: null, defaultRedMinutes: 5, onItineraryChange: jest.fn(),
  language: 'zh', isLeader: true, canEditItinerary: true, phase: 'ready', stop: station, openStops: [station],
  atDestinationLimit: false, t: key => key, suggestPlace: jest.fn(async () => true),
  startJourney: jest.fn(async () => ({ saved: Promise.resolve(true) })), endJourney: jest.fn(async () => true),
};
const invoke = (id: string, name: string, parameters = {}) => { queue.push({ id, name, parameters }); };

beforeEach(() => {
  jest.clearAllMocks();
  queue = [];
  notify = undefined;
});

it('answers a request that was waiting before the map opened, through the app services', async () => {
  invoke('cold', 'set_gathering_point', { place, meetAtMs: meetAt.getTime() });
  await act(async () => { create(React.createElement(AppIntentInbox, props)); });
  expect(addDestination).toHaveBeenCalledWith('group-1', { title: place.name, address: place.address,
    coordinates: place.coordinates, day: 2, placement: 'firstStop' }, 'scope-1');
  expect(setDestinationMeetTime).toHaveBeenCalledWith('new-stop', meetAt.toISOString(), 5, 'group-1');
  expect(props.onItineraryChange).toHaveBeenCalled();
  expect(mockNative.completeInvocation.mock.calls).toEqual([['cold', true, expect.any(String)]]);
});

it('uses the role and stop on screen when the request arrives, and runs it once', async () => {
  let view!: ReturnType<typeof create>;
  await act(async () => { view = create(React.createElement(AppIntentInbox, { ...props, stop: null, openStops: [] })); });
  await act(async () => { view.update(React.createElement(AppIntentInbox, props)); });
  invoke('time', 'set_gathering_time', { meetAtMs: meetAt.getTime() });
  invoke('command', 'send_quick_command', { command: 'gather' });
  await act(async () => { notify?.(); notify?.(); });
  expect(setDestinationMeetTime).toHaveBeenCalledWith('stop-1', meetAt.toISOString(), 7, 'group-1');
  expect(sendCommand).toHaveBeenCalledWith('group-1', 'gather', 'command.gather');
  expect(mockNative.completeInvocation).toHaveBeenCalledTimes(2);

  await act(async () => { view.update(React.createElement(AppIntentInbox, { ...props, isLeader: false, canEditItinerary: false })); });
  invoke('start', 'start_journey');
  await act(async () => { notify?.(); });
  expect(requestGatheringStart).toHaveBeenCalledWith('group-1', 'stop-1');
  expect(props.startJourney).not.toHaveBeenCalled();

  await act(async () => { view.unmount(); });
  expect(notify).toBeUndefined();
});
