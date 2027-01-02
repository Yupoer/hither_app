import type { CoreGroupSnapshot, CoreOperation } from '../types/coreData';

const { setTimeout: realTimeout, clearTimeout: clearRealTimeout } = require('node:timers');
const { World } = require('../../test/headless/world.cjs');
const { LEADER, PEER, GROUP_ID, DESTINATION } = require('../../test/headless/backend.cjs');

type Device = Awaited<ReturnType<InstanceType<typeof World>['device']>>;
type MapObservation = {
  pid: number;
  actorId: string;
  presentation: { mapRoutePoints: unknown[] | null; receipts: { host: string; method?: string; action?: string }[]; hosts: { testId?: string; label?: string; text?: string; disabled?: boolean }[] };
  external: { watches: number; alertDetails: unknown[] };
  durable: { snapshot: CoreGroupSnapshot; operations: CoreOperation[] };
};
type CoreCall = {
  deviceId: string;
  name: string;
  userId: string;
  args: { p_actor_id: string; p_core_operations: { operation_id: string; operation_type: string; dependency_ids: string[];
    sequence: number; payload: Record<string, unknown> }[] };
};

const control = (value: MapObservation, id: string) => value.presentation.hosts.find(host => host.testId === id);

describe.each(['ios', 'android'])('actual Map offline journey parent on %s', platform => {
  jest.setTimeout(120000);
  const ios = platform === 'ios';
  const journeyId = ios ? 'home-journey-action' : `gather-nav-${DESTINATION}`;
  const readyLabel = ios ? 'Start' : '開始';
  const activeLeaderLabel = ios ? 'On the way, hold to end navigation' : '結束導航';
  const activeMemberLabel = ios ? 'On the way' : '前往中';
  const requestLabel = ios ? 'Ask leader to start' : '向隊長發送要求開始';

  async function prepare(world: InstanceType<typeof World>, device: Device) {
    const cardId = ios ? 'home-itinerary-toggle' : `gather-card-${DESTINATION}`;
    await world.waitFor(device, (value: MapObservation) => Boolean(control(value, cardId)), 'rendered Map destination');
    if (!ios) await device.perform('map.card.toggle', { destinationId: DESTINATION });
  }

  async function pressStart(device: Device) {
    if (ios) {
      for (const event of ['onPressIn', 'onPressOut']) {
        expect(await device.host.call({ kind: 'nativeEvent', testId: journeyId, value: { event } })).toEqual({ invoked: true });
      }
    }
    expect(await device.host.call({ kind: 'press', testId: journeyId })).toEqual({ invoked: true });
  }

  async function pressEnd(device: Device) {
    if (!ios) {
      await pressStart(device);
      return;
    }
    for (const event of ['onPressIn', 'onLongPress', 'onPressOut']) {
      expect(await device.host.call({ kind: 'nativeEvent', testId: journeyId, value: { event } })).toEqual({ invoked: true });
    }
  }

  it.each(['missing', 'inaccurate'])('MAP-NAV-01 starts offline with %s GPS and follows on the peer only after receipt', async signal => {
    const world = new World();
    try {
      const leader: Device = await world.device({ id: 'leader', userId: LEADER, platform,
        screen: { name: 'Map', params: { groupId: GROUP_ID } } });
      const peer: Device = await world.device({ id: 'peer', userId: PEER, platform,
        screen: { name: 'Map', params: { groupId: GROUP_ID } } });
      for (const device of [leader, peer]) await prepare(world, device);
      leader.online = false;
      if (signal === 'inaccurate') await leader.gps(25.03, 121.53, { accuracy: 500, timestamp: world.now });
      await pressStart(leader);
      await world.advance(1000);
      const started: MapObservation = await leader.observe();
      expect(control(started, journeyId)?.label).toBe(activeLeaderLabel);
      expect(started.external.alertDetails).toEqual([]);
      if (!ios) expect(control(started, `gather-route-status-${DESTINATION}`)?.text).toBe('等待定位');
      expect(started.presentation.mapRoutePoints).toBeNull();
      expect(started.durable.operations).toEqual([expect.objectContaining({ operationType: 'start_gathering' })]);
      expect(world.backend.sessions.size).toBe(0);
      expect(control(await peer.observe(), journeyId)?.label).not.toBe(activeMemberLabel);

      leader.online = true;
      await world.advance(120000);
      await world.waitFor(leader, (value: MapObservation) => value.durable.operations.length === 0, 'offline Start acknowledged');
      const followed: MapObservation = await world.waitFor(peer, (value: MapObservation) =>
        value.durable.snapshot.activeGathering.activeDestinationId === DESTINATION
        && value.durable.snapshot.activeGathering.journeyPhase === 'en_route', 'peer follows acknowledged Start');
      if (!control(followed, journeyId)) {
        await peer.perform('map.card.toggle', { destinationId: DESTINATION });
      }
      expect(control(await peer.observe(), journeyId)?.label).toBe(activeMemberLabel);
      expect([...world.backend.sessions.values()]).toEqual([expect.objectContaining({
        id: started.durable.operations[0].id, status: 'active', started_by: LEADER,
      })]);
    } finally { await world.close(); }
  });

  it.each(['permission', 'services'])('MAP-NAV-01 gives distinct Settings guidance when %s blocks location', async blocker => {
    const world = new World();
    try {
      const device: Device = await world.device({ id: 'leader', userId: LEADER, platform,
        capabilities: { locationServices: blocker !== 'services' }, screen: { name: 'Map', params: { groupId: GROUP_ID } } });
      await prepare(world, device);
      if (blocker === 'permission') {
        await device.input({ kind: 'appState', value: 'background' });
        await device.input({ kind: 'permission', status: 'denied' });
        await device.input({ kind: 'appState', value: 'active' });
        await world.settle();
      }
      await pressStart(device);
      await world.settle();
      const blocked: MapObservation = await device.observe();
      if (blocker === 'permission' && ios) {
        expect(blocked.external.alertDetails[0]).toMatchObject({
          message: 'Location has not started. Enable location access in Settings.',
          buttons: ['Cancel', 'Open Settings'],
        });
      }
      expect(blocked.external.alertDetails.at(-1)).toEqual(expect.objectContaining({
        message: blocker === 'permission'
          ? ios ? 'Location permission is unavailable. Enable it in Settings.' : '目前無法取得定位權限，請至設定開啟。'
          : ios ? 'Turn on Location Services in your device settings.' : '請在裝置設定中開啟定位服務。',
        buttons: ios ? blocker === 'services' ? ['OK'] : ['OK', 'Open Settings'] : ['好', '前往設定'],
      }));
      if (blocker === 'permission' || platform === 'android') {
        await device.input({ kind: 'alert', index: 1 });
        const opened: MapObservation = await device.observe();
        expect(opened.presentation.receipts).toContainEqual(blocker === 'permission'
          ? { host: 'Linking', method: 'openSettings' }
          : { host: 'Linking', method: 'sendIntent', action: 'android.settings.LOCATION_SOURCE_SETTINGS' });
      }
      expect(blocked.durable.operations).toEqual([]);
      expect(world.backend.sessions.size).toBe(0);
    } finally { await world.close(); }
  });

  it('MAP-NAV-01 starts and ends locally while the first team sync is held', async () => {
    const world = new World();
    try {
      const leader: Device = await world.device({ id: 'leader', userId: LEADER, platform,
        screen: { name: 'Map', params: { groupId: GROUP_ID } } });
      await prepare(world, leader);
      await world.settle();
      world.hold('sync_group', {
        deviceId: 'leader',
        matches: ({ args }: CoreCall) => args.p_core_operations.some(row => row.operation_type === 'start_gathering'),
      });
      await leader.input({ kind: 'permissionRead', action: 'holdNext' });
      await pressStart(leader);
      await world.advance(1000);
      const started: MapObservation = await leader.observe();
      expect(control(started, journeyId)).toMatchObject({ label: activeLeaderLabel, disabled: false });
      expect(started.durable.snapshot.activeGathering.journeyPhase).toBe('en_route');
      expect(started.durable.operations).toEqual([expect.objectContaining({ operationType: 'start_gathering' })]);
      expect(world.held).toHaveLength(1);
      expect(world.backend.sessions.size).toBe(0);

      await pressEnd(leader);
      const ended: MapObservation = await world.waitFor(leader, (value: MapObservation) =>
        value.durable.operations.length === 2, 'End is saved while Start is still waiting for transport');
      expect(control(ended, journeyId)?.label).toBe(readyLabel);
      const [start, end] = ended.durable.operations;
      expect(end).toMatchObject({ operationType: 'end_gathering', dependencyIds: [start.id] });
      expect(world.backend.sessions.size).toBe(0);
      await world.release('sync_group');
      await world.advance(1000);
      await world.waitFor(leader, (value: MapObservation) => value.durable.operations.length === 0, 'both commands acknowledged');
      expect([...world.backend.sessions.values()]).toEqual([expect.objectContaining({ id: start.id, status: 'cancelled' })]);
    } finally { await world.close(); }
  });

  it('MAP-NAV-01 restores the local journey when the server rejects a revoked leader', async () => {
    const world = new World();
    try {
      const leader: Device = await world.device({ id: 'leader', userId: LEADER, platform,
        screen: { name: 'Map', params: { groupId: GROUP_ID } } });
      await prepare(world, leader);
      world.hold('sync_group', {
        deviceId: 'leader',
        matches: ({ args }: CoreCall) => args.p_core_operations.some(row => row.operation_type === 'start_gathering'),
      });
      await pressStart(leader);
      await world.advance(1000);
      const started: MapObservation = await leader.observe();
      expect(control(started, journeyId)?.label).toBe(activeLeaderLabel);
      expect(started.durable.snapshot.activeGathering.journeyPhase).toBe('en_route');
      expect(world.held).toHaveLength(1);

      await pressEnd(leader);
      await world.waitFor(leader, (value: MapObservation) =>
        control(value, journeyId)?.label === readyLabel, 'local End');
      await pressStart(leader);
      const restarted: MapObservation = await world.waitFor(leader, (value: MapObservation) =>
        value.durable.operations.length === 3, 'local restart while the first Start is held');
      expect(restarted.durable.operations.map(row => row.operationType)).toEqual(['start_gathering', 'end_gathering', 'start_gathering']);
      expect(restarted.durable.snapshot.activeGathering.journeyPhase).toBe('en_route');

      const membership = world.backend.memberships.find((row: { user_id: string }) => row.user_id === LEADER);
      membership.role = 'member';
      await world.release('sync_group');
      const rejected: MapObservation = await world.waitFor(leader, (value: MapObservation) =>
        value.durable.operations.some(row => row.conflictResult?.code === 'unauthorized'), 'server refusal recorded');
      expect(rejected.durable.operations.map(row => row.status)).toEqual(['conflict', 'conflict', 'conflict']);
      expect(rejected.durable.snapshot.activeGathering.journeyPhase).toBe('staying');
      await world.waitFor(leader, (value: MapObservation) =>
        control(value, journeyId)?.label === requestLabel, 'revoked leader sees the member action');
      expect(world.backend.sessions.size).toBe(0);
    } finally { await world.close(); }
  });

});
