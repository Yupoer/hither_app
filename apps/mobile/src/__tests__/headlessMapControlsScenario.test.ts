process.env.EXPO_PUBLIC_PAID_CONTENT_ENABLED = 'true';
process.env.EXPO_PUBLIC_STORE_ENABLED = 'true';

import type { CoreGroupSnapshot } from '../types/coreData';

const { World } = require('../../test/headless/world.cjs');
const { LEADER, PEER, GROUP_ID, DESTINATION } = require('../../test/headless/backend.cjs');
const { creditReward } = require('../../test/headless/backend-store.cjs');

type Device = Awaited<ReturnType<InstanceType<typeof World>['device']>>;
type Observation = { presentation: { hosts: { testId?: string; text?: string; value?: unknown; checked?: boolean; disabled?: boolean }[];
  preferences: Record<string, unknown>; session: any; route: { route: string }; receipts: any[];
  mapMembers: CoreGroupSnapshot['members'] | null }; native: any; external: { alerts: number; watches: number; backgroundTasks: { name: string; options: unknown }[] }; durable: any };
const field = (value: Observation, id: string) => value.presentation.hosts.find(host => host.testId === id);
const has = (value: Observation, id: string) => Boolean(field(value, id));
const press = (device: Device, testId: string) => device.host.call({ kind: 'press', testId });

describe('legacy Android Map controls', () => {
  const platform: string = 'android';
  jest.setTimeout(120000);
  async function map(world: InstanceType<typeof World>, userId = LEADER, capabilities = {}) {
    const device = await world.device({ id: `map-controls-${userId}`, userId, platform, capabilities, screen: { name: 'Map', params: { groupId: GROUP_ID } } });
    await world.waitFor(device, (value: Observation) => has(value, `gather-card-${DESTINATION}`), 'actual Map destination');
    await device.perform('map.card.toggle', { destinationId: DESTINATION });
    return device;
  }
  async function expand(world: InstanceType<typeof World>, device: Device) {
    for (const phase of ['onBegin', 'onUpdate', 'onEnd']) await device.host.call({ kind: 'gesture', testId: 'map-bottom-sheet', phase,
      value: phase === 'onBegin' ? {} : { translationY: -250, velocityY: 0 }, success: true });
    await world.settle();
  }
  async function pane(world: InstanceType<typeof World>, device: Device, index: number) {
    await expand(world, device);
    await device.perform('map.tab', { index });
    await world.settle();
  }
  async function settings(world: InstanceType<typeof World>, device: Device) {
    await device.perform('map.settings.open');
    await device.input({ kind: 'animation', finished: true });
    await world.waitFor(device, (value: Observation) => has(value, 'settings-go-home'), 'Map settings parent');
  }
  const confirmation = (world: InstanceType<typeof World>, device: Device) =>
    world.waitFor(device, (value: Observation) => value.external.alerts > 0, 'stealth confirmation');
  async function presence(world: InstanceType<typeof World>, device: Device, value: string) {
    await device.perform('map.presence.select', { value });
    await device.input({ kind: 'alert', index: ['follow', 'solo', 'stealth'].indexOf(value) });
    await world.settle();
  }

  it('MAP-PROFILE-01 actual Map profile saves trimmed identity and refreshes the member projection', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await device.perform('map.profile.open');
      await device.input({ kind: 'animation', finished: true });
      await device.perform('profile.name', { value: '  Map traveler  ' });
      const refreshes = world.backend.trace.filter((call: any) => call.name === 'sync_group').length;
      await device.perform('profile.save');
      await world.waitFor(device, (value: Observation) => value.presentation.session.user.name === 'Map traveler', 'actual saved profile');
      expect(world.backend.profiles.get(LEADER).nickname).toBe('Map traveler');
      expect(world.backend.trace.filter((call: any) => call.name === 'sync_group').length).toBeGreaterThan(refreshes);
      await device.input({ kind: 'animation', finished: true });
      expect(has(await device.observe(), 'profile-name')).toBe(false);
    } finally { await world.close(); }
  });

  it('MAP-STORE-01 actual Map Store waits for SSV and redemption refresh unlocks the parent tools control', async () => {
    const world = new World();
    world.backend.wallets.set(LEADER, 9);
    try {
      const device = await map(world);
      await pane(world, device, 3);
      await world.waitFor(device, (value: Observation) => has(value, 'store-ad-cta') && !has(value, 'store-loading'), 'Map Store loaded');
      await device.perform('store.watch-ad');
      const ad = await world.waitFor(device, (value: Observation) => value.native.ads.length === 1, 'Map rewarded ad');
      const reference = ad.native.ads[0].options.serverSideVerificationOptions.customData;
      await device.input({ kind: 'adEvent', event: 'loaded' });
      await device.input({ kind: 'appFocus', value: 'blur' });
      await device.input({ kind: 'appState', value: 'inactive' });
      await device.input({ kind: 'adEvent', event: 'earned', value: { amount: 999 } });
      await device.input({ kind: 'adEvent', event: 'closed' });
      await device.input({ kind: 'appState', value: 'active' });
      await device.input({ kind: 'appFocus', value: 'focus' });
      await world.waitFor(device, () => world.backend.rewardSessions.get(reference).status === 'verifying', 'Map SSV pending');
      expect(world.backend.wallets.get(LEADER)).toBe(9);
      creditReward(world.backend, reference);
      await world.advance(8000);
      await world.waitFor(device, (value: Observation) => value.presentation.hosts.some(host => host.text === '10'), 'Map server wallet');
      await device.perform('store.redeem', { productCode: 'personal_live_activity_lifetime' });
      await device.input({ kind: 'alert', index: 1 });
      await world.waitFor(device, () => world.backend.liveUnlocks?.has(LEADER), 'actual lifetime redemption');
      await world.settle();
      await device.perform('map.tab', { index: 2 });
      await device.perform('map.live-activity.toggle', { enabled: true });
      await world.waitFor(device, (value: Observation) => field(value, 'tools-live-activity-toggle')?.checked === true, 'parent entitlement refresh');
      expect((await device.observe()).presentation.preferences.liveActivityEnabled).toBe(true);
      expect(world.backend.wallets.get(LEADER)).toBe(0);
    } finally { await world.close(); }
  });

  it('MAP-LOC-01 MAP-LOC-02 MAP-LOC-03 MAP-LOC-04 actual fresh samples drive location upload and camera controls', async () => {
    const world = new World();
    try {
      const device = await map(world);
      const before = await device.observe();
      await device.gps(25.031, 121.521, { accuracy: 4 });
      await world.settle();
      expect(world.backend.locations.get(`${GROUP_ID}:${LEADER}`)).toMatchObject({ latitude: 25.031, longitude: 121.521 });
      const stale = { latitude: 25.4, longitude: 121.9, accuracy: 4, timestamp: world.now - 120000 };
      await device.gps(stale.latitude, stale.longitude, stale);
      await world.settle();
      expect(world.backend.locations.get(`${GROUP_ID}:${LEADER}`)).toMatchObject({ latitude: 25.031, longitude: 121.521 });
      const cameraBefore = (await device.observe()).presentation.receipts.length;
      await device.perform('map.location.locate');
      await world.settle();
      await world.advance(1);
      await device.gps(25.032, 121.522, { accuracy: 4 });
      await world.settle();
      await device.perform('map.location.fit');
      const camera = (await device.observe()).presentation.receipts.slice(cameraBefore);
      expect(camera.some((receipt: any) => ['animateCamera', 'animateToRegion'].includes(receipt.method))).toBe(true);
      expect(camera.some((receipt: any) => receipt.method === 'fitToCoordinates')).toBe(true);
      expect(before.external.watches).toBeGreaterThan(0);
      await expand(world, device);
      await device.perform('map.location.refresh');
      await world.settle();
      expect(world.backend.locationRefreshes).toHaveLength(1);
      expect(world.backend.locationRefreshes[0].recipient_ids).toEqual([PEER]);
      await world.advance(1);
      await device.gps(25.033, 121.523, { accuracy: 4 });
      await world.advance(20000);
      await world.waitFor(device, (value: Observation) => has(value, 'map-refresh-locations'), 'refresh completes without a peer response');
      await device.perform('map.location.refresh');
      await world.settle();
      expect(world.backend.locationRefreshes).toHaveLength(1);
    } finally { await world.close(); }
  });

  it('MAP-LOC-06 actual sharing reenable refuses denied permission then resumes permitted tracking', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await expand(world, device);
      await device.perform('map.sharing.toggle');
      await device.input({ kind: 'alert', index: 1 });
      await world.waitFor(device, (value: Observation) => value.presentation.preferences.sharingEnabled === false, 'sharing disabled');
      await device.input({ kind: 'permission', status: 'denied' });
      await device.perform('map.sharing.toggle');
      await device.input({ kind: 'alert', index: 1 });
      await world.settle();
      expect((await device.observe()).presentation.preferences.sharingEnabled).toBe(false);
      while ((await device.observe()).external.alerts) await device.input({ kind: 'alert', index: 0 });
      await device.input({ kind: 'permission', status: 'granted' });
      await device.perform('map.sharing.toggle');
      await device.input({ kind: 'alert', index: 1 });
      await world.waitFor(device, (value: Observation) => value.presentation.preferences.sharingEnabled === true, 'sharing reenabled');
      expect(world.backend.tables.member_privacy_settings.find((row: any) => row.user_id === LEADER).sharing_enabled).toBe(true);
    } finally { await world.close(); }
  });

  it('MAP-LOC-07 actual Map hands active navigation to ordinary background tracking and the foreground peer sees due fixes', async () => {
    const world = new World();
    try {
      const device = await map(world, LEADER, { nativeLocation: true });
      const peer = await map(world, PEER);
      const visibleLeader = (value: Observation) => value.presentation.mapMembers?.find(member => member.userId === LEADER);
      await device.perform('map.journey.command', { destinationId: DESTINATION });
      const activeSession = () => [...world.backend.sessions.values()].find((session: { status: string; id: string }) => session.status === 'active');
      await world.waitFor(device, () => Boolean(activeSession()), 'actual Map navigation start');
      await device.input({ kind: 'appState', value: 'background' });
      const running: Observation = await world.waitFor(device, (value: Observation) => value.external.watches === 0
        && value.external.backgroundTasks.length === 1, 'ordinary Android background owner');
      const task = running.external.backgroundTasks[0];
      expect(running.native.location).toMatchObject({ running: false, prepared: false });
      expect(task.options).toMatchObject({
        accuracy: 4, activityType: 1, timeInterval: 60_000,
        distanceInterval: 100, showsBackgroundLocationIndicator: false,
      });
      const sendFix = async (latitude: number) => {
        const sample = { timestamp: world.now, coords: { latitude, longitude: 121.511, accuracy: 5 } };
        await device.input({ kind: 'task', name: task.name, value: { data: { locations: [sample] }, error: null } });
        await world.settle();
        return sample;
      };
      const serverLocation = () => world.backend.locations.get(`${GROUP_ID}:${LEADER}`);

      await world.advance(1000);
      const first = await sendFix(25.021);
      const firstAt = new Date(first.timestamp).toISOString();
      expect(serverLocation()).toMatchObject({ latitude: first.coords.latitude, captured_at: firstAt, source: 'background_task',
        navigation_session_id: activeSession()?.id });
      await world.advance(250);
      await world.waitFor(peer, (value: Observation) => visibleLeader(value)?.capturedAt === firstAt, 'first background pin');

      await world.advance(59_749);
      await sendFix(25.023);
      expect(serverLocation()?.captured_at).toBe(firstAt);
      expect(visibleLeader(await peer.observe())?.coordinates).toEqual({ latitude: 25.021, longitude: 121.511 });

      await world.advance(1);
      const due = await sendFix(25.024);
      const dueAt = new Date(due.timestamp).toISOString();
      expect(serverLocation()).toMatchObject({ latitude: due.coords.latitude, longitude: due.coords.longitude,
        captured_at: dueAt, source: 'background_task', navigation_session_id: activeSession()?.id });
      const event = [...world.backend.locationEvents.values()].find((event: { actorId: string; capturedAt: number; source: string }) =>
        event.actorId === LEADER && event.capturedAt === due.timestamp && event.source === 'background_task');
      expect(world.backend.locationReceipts.get(event?.id)).toMatchObject({ groupId: GROUP_ID, capturedAt: due.timestamp });
      await world.advance(250);
      const updated: Observation = await world.waitFor(peer, (value: Observation) => visibleLeader(value)?.capturedAt === dueAt, 'due background pin without refresh');
      expect(visibleLeader(updated)).toMatchObject({ coordinates: { latitude: 25.024, longitude: 121.511 }, locationSource: 'background_task' });

      const sessionId = activeSession()?.id;
      await device.input({ kind: 'appState', value: 'active' });
      await expand(world, device);
      await device.perform('map.sharing.toggle');
      await device.input({ kind: 'alert', index: 1 });
      await world.waitFor(device, (value: Observation) => value.presentation.preferences.sharingEnabled === false, 'Map consent revoked');
      await device.input({ kind: 'appState', value: 'background' });
      await world.settle();
      const stopped: Observation = await device.observe();
      expect(stopped.external.backgroundTasks).toEqual([]);
      expect(stopped.native.location).toMatchObject({ running: false, prepared: false });
      expect(activeSession()?.id).toBe(sessionId);
    } finally { await world.close(); }
  });

  it('MAP-SHELL-01 MAP-SHELL-02 MAP-SHELL-03 MAP-SHELL-04 MAP-SHELL-05 actual pane guards carousel and card inactivity retain coherent controls', async () => {
    const world = new World();
    world.backend.itinerary.push({ ...world.backend.itinerary[0], id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', title: 'Second stop', position: 1, latitude: 25.2, longitude: 121.7 });
    try {
      const device = await map(world);
      await expand(world, device);
      expect(has(await device.observe(), 'map-presence')).toBe(true);
      await device.perform('map.tab', { index: 99 });
      expect(has(await device.observe(), 'map-presence')).toBe(true);
      await device.perform('map.tab', { index: 2 });
      expect(has(await device.observe(), 'tools-enter-passive')).toBe(true);
      await device.perform('map.tab', { index: 2 });
      expect(has(await device.observe(), 'tools-enter-passive')).toBe(true);
      await world.advance(300);
      await device.perform('map.card.toggle', { destinationId: DESTINATION });
      await world.advance(5000);
      await device.perform('map.travel-mode', { destinationId: DESTINATION });
      await world.advance(9999);
      expect(has(await device.observe(), `gather-meet-time-${DESTINATION}`)).toBe(true);
      await world.advance(1);
      expect(has(await device.observe(), `gather-meet-time-${DESTINATION}`)).toBe(false);
      const cameraStart = (await device.observe()).presentation.receipts.length;
      const cameraCalls = (value: Observation) => value.presentation.receipts.slice(cameraStart).filter(receipt => receipt.host === 'MapView');
      await device.perform('map.carousel.begin');
      await device.perform('map.carousel.end', { x: 100000 });
      await world.settle();
      expect(cameraCalls(await device.observe())).toEqual([]);
      await world.advance(139);
      expect(cameraCalls(await device.observe())).toEqual([]);
      await world.advance(1);
      const selectedCamera = cameraCalls(await device.observe());
      expect(selectedCamera).toEqual([expect.objectContaining({
        method: 'setCamera',
        value: expect.objectContaining({ center: { latitude: expect.any(Number), longitude: 121.7 }, pitch: 30 }),
      })]);
      await device.perform('map.carousel.end', { x: 0 });
      await world.advance(140);
      expect(cameraCalls(await device.observe())).toEqual(selectedCamera);
      await device.perform('map.pin.drop', { latitude: 25.1, longitude: 121.6 });
      await world.advance(0);
      expect(has(await device.observe(), 'confirm-place-name')).toBe(true);
      await device.perform('map.place.cancel');
      expect(has(await device.observe(), 'confirm-place-name')).toBe(false);
      expect(world.backend.itinerary).toHaveLength(2);
    } finally { await world.close(); }
  });

});
