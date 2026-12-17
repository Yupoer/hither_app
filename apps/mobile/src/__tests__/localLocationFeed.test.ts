jest.mock('../api/supabase', () => ({ getLocalAuthActorId: jest.fn(async () => 'location-actor') }));
jest.mock('@react-native-async-storage/async-storage', () => ({ getItem: jest.fn(async () => null) }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'sample-id' }));
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
jest.mock('react-native', () => ({ AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } }));
jest.mock('../native', () => ({ location: { getCurrentLocation: jest.fn(async () => null), watchLocation: jest.fn(async () => () => {}) } }));
jest.mock('../state/energyObservability', () => ({ energyObservability: { increment: jest.fn(), event: jest.fn() } }));
jest.mock('../native/debugLocation', () => ({ isDebugRouteActive: () => false, subscribeDebugLocation: () => () => {} }));
jest.mock('../state/locationOutbox', () => ({ enqueueLocationOutbox: jest.fn(async () => {}), flushLocationOutbox: jest.fn(async () => {}) }));
jest.mock('../state/backgroundLocationRefresh', () => ({ recoverPendingLocationRefreshes: jest.fn(async () => {}) }));
import { useDeviceLocation } from '../screens/MapScreen/hooks/useDeviceLocation';
import { holdGroupRealtimeHealthy } from '../state/syncTiming';
import { recoverPendingLocationRefreshes } from '../state/backgroundLocationRefresh';
import { enqueueLocationOutbox, flushLocationOutbox } from '../state/locationOutbox';
import { location } from '../native';
import { reportLocationSourceHealth } from '../native/locationSourceHealth';
import { locationStaleAfterMs } from '../utils/locationPolicy';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('throttles normal UI projection, preserves fresh uploads, rejects old fixes, and keeps sharing while the map is blurred', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(1_000);
  let feed!: ReturnType<typeof useDeviceLocation>;
  let renders = 0;
  const incoming = jest.fn();
  function Probe({ focused }: { focused: boolean }) {
    renders += 1;
    feed = useDeviceLocation({ groupId: 'g', highAccuracy: false, powerMode: 'journey',
      hasMembership: true, onIncomingSample: incoming });
    return feed.lifecycle;
  }
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(React.createElement(Probe, { focused: true })); });
  expect(location.getCurrentLocation).not.toHaveBeenCalled();
  expect(location.watchLocation).toHaveBeenCalledTimes(1);
  const sample = (latitude: number, timestamp: number) => ({ coordinates: { latitude, longitude: 121 }, accuracy: 5, timestamp });
  await act(async () => {
    reportLocationSourceHealth({ kind: 'receiving', lastCapturedAt: 1000 });
    feed.consumeForegroundSample(sample(25, 1000));
  });
  // Normal journey/foreground projection is capped at 1 Hz and still filters
  // sub-jitter movement; the raw fix is accepted without a React update.
  const rendersAfterFirstFix = renders;
  await act(async () => {
    reportLocationSourceHealth({ kind: 'receiving', lastCapturedAt: 1001 });
    feed.consumeForegroundSample(sample(25.000001, 1001));
  });
  expect(renders).toBe(rendersAfterFirstFix);
  expect(feed.deviceCoords?.latitude).toBe(25);
  expect(incoming).toHaveBeenCalledTimes(2);
  expect(incoming.mock.calls[1][0].coordinates.latitude).toBe(25.000001);
  jest.advanceTimersByTime(1_000);
  await act(async () => { feed.consumeForegroundSample(sample(25.0002, 2001)); });
  expect(feed.deviceCoords?.latitude).toBe(25.0002);
  expect(enqueueLocationOutbox).toHaveBeenCalledTimes(1);
  await act(async () => { feed.consumeForegroundSample(sample(26, 999)); });
  expect(feed.deviceCoords?.latitude).toBe(25.0002);
  await act(async () => { renderer.update(React.createElement(Probe, { focused: false })); });
  await act(async () => { feed.consumeForegroundSample(sample(26, 1002)); });
  expect(feed.deviceCoords?.latitude).toBe(25.0002);
  await act(async () => { renderer.update(React.createElement(Probe, { focused: true })); });
  expect(feed.deviceCoords?.latitude).toBe(25.0002);
  await act(async () => { jest.advanceTimersByTime(locationStaleAfterMs(false, 'journey') + 2); });
  const resumedAt = Date.now();
  await act(async () => { feed.consumeForegroundSample(sample(25.0002, resumedAt)); });
  expect(feed.deviceCoordsAcceptedAtMs).toBe(resumedAt);
  expect(location.watchLocation).toHaveBeenCalledTimes(1);
  await act(async () => renderer.unmount());
  jest.useRealTimers();
});

it('manual refresh requires this event to be accepted and passes precision to fresh GPS acquisition', async () => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  let feed!: ReturnType<typeof useDeviceLocation>;
  function Probe() { feed = useDeviceLocation({ groupId: 'g', highAccuracy: true }); return feed.lifecycle; }
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(React.createElement(Probe)); });
  const sample = (timestamp: number) => ({ coordinates: { latitude: 25, longitude: 121 }, accuracy: 5, timestamp });
  (location.getCurrentLocation as jest.Mock).mockResolvedValueOnce(sample(Date.now()));
  (flushLocationOutbox as jest.Mock).mockResolvedValueOnce({ acceptedIds: [], remaining: 1 });
  await act(async () => { await expect(feed.refreshDeviceLocation({ requireUpload: true })).rejects.toThrow('location_upload_not_confirmed'); });
  expect(location.getCurrentLocation).toHaveBeenLastCalledWith(true, 'journey');
  (location.getCurrentLocation as jest.Mock).mockResolvedValueOnce(sample(Date.now() + 1));
  (flushLocationOutbox as jest.Mock).mockResolvedValueOnce({ acceptedIds: ['sample-id'], remaining: 0 });
  await act(async () => { await expect(feed.refreshDeviceLocation({ requireUpload: true })).resolves.toEqual({ latitude: 25, longitude: 121 }); });
  (location.getCurrentLocation as jest.Mock).mockResolvedValueOnce(sample(Date.now() + 1));
  await act(async () => { await expect(feed.refreshDeviceLocation({ requireUpload: true })).rejects.toThrow('no_new_location_sample'); });
  await act(async () => renderer.unmount());
  jest.useRealTimers();
});

it('uploads without a group recovery snapshot while realtime streams the group and hands returned refresh commands to recovery', async () => {
  jest.clearAllMocks();
  let feed!: ReturnType<typeof useDeviceLocation>;
  function Probe() { feed = useDeviceLocation({ groupId: 'g', highAccuracy: true }); return feed.lifecycle; }
  let renderer!: ReactTestRenderer;
  await act(async () => { renderer = create(React.createElement(Probe)); });
  const pending = [{ groupId: 'g', requestedBy: 'leader', requestedAt: '2026-12-14T00:00:00Z' }];
  const upload = async (timestamp: number) => {
    (location.getCurrentLocation as jest.Mock).mockResolvedValueOnce({ coordinates: { latitude: 25, longitude: 121 }, accuracy: 5, timestamp });
    (flushLocationOutbox as jest.Mock).mockResolvedValueOnce({ acceptedIds: ['sample-id'], remaining: 0, pendingRefreshes: pending });
    await act(async () => { await feed.refreshDeviceLocation({ requireUpload: true }); });
  };
  const release = holdGroupRealtimeHealthy('g');
  await upload(Date.now() + 10);
  expect(flushLocationOutbox).toHaveBeenLastCalledWith(undefined, false);
  expect(recoverPendingLocationRefreshes).toHaveBeenCalledWith(pending);
  release();
  await upload(Date.now() + 20);
  expect(flushLocationOutbox).toHaveBeenLastCalledWith(undefined, undefined);
  expect(recoverPendingLocationRefreshes).toHaveBeenCalledTimes(1);
  await act(async () => renderer.unmount());
});
