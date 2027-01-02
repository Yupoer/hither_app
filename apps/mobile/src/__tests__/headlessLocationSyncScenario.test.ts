import type { CoreGroupSnapshot, CoreOperation } from '../types/coreData';

const { World } = require('../../test/headless/world.cjs');
const { GROUP_ID, LEADER, PEER, DESTINATION } = require('../../test/headless/backend.cjs');

type Device = Awaited<ReturnType<InstanceType<typeof World>['device']>>;
type Observation = {
  presentation: { hosts: { testId?: string; label?: string; checked?: boolean; text?: string; acceptsInput?: boolean }[];
    mapRoutePoints: { latitude: number; longitude: number }[] | null;
    flockRows: { userId: string; lastUpdated?: string; text: string }[];
    mapMembers: NonNullable<CoreGroupSnapshot['members']> | null; preferences: { sharingEnabled: boolean } };
  durable: { snapshot: CoreGroupSnapshot; operations: CoreOperation[]; locations: { id: string; actor_id: string }[] };
  external: { watches: number; alerts: number; alertDetails: { message: string }[];
    backgroundTasks: { name: string; options: { timeInterval: number; distanceInterval: number; accuracy: number } }[] };
  native: { location: { running: boolean; prepared: boolean }; activities: { navigationSessionId: string }[] };
};
type SyncCall = { name: string; deviceId: string; args: { p_core_operations: { operation_id: string }[];
  p_location_events: { id: string; actorId: string }[]; p_refresh: { requestPeers?: boolean; requestedAt?: string } } };
const has = (value: Observation, id: string) => value.presentation.hosts.some(host => host.testId === id);

const press = (device: Device, testId: string) => device.host.call({ kind: 'press', testId });
const pressLabel = (device: Device, label: string) => device.host.call({ kind: 'press', label });

describe.each(['ios', 'android'])('changed location exchange on %s', platform => {
  jest.setTimeout(120000);
  async function map(world: InstanceType<typeof World>, id: string, userId: string) {
    const device = await world.device({ id, userId, platform, capabilities: { nativeLocation: true },
      screen: { name: 'Map', params: { groupId: GROUP_ID } } });
    await world.waitFor(device, (value: Observation) => has(value, platform === 'ios' ? 'home-journey-action' : `gather-card-${DESTINATION}`), 'mounted Map destination');
    await device.gps(userId === LEADER ? 25.02 : 25.01, 121.52, { accuracy: 5 });
    await world.settle();
    return device;
  }
  async function expand(world: InstanceType<typeof World>, device: Device) {
    for (const phase of ['onBegin', 'onUpdate', 'onEnd']) await device.host.call({ kind: 'gesture', testId: 'map-bottom-sheet', phase,
      value: phase === 'onBegin' ? {} : { translationY: -250, velocityY: 0 }, success: true });
    await world.settle();
  }

  async function start(device: Device) {
    if (platform === 'ios') {
      expect(await press(device, 'home-journey-action')).toEqual({ invoked: true });
      return;
    }
    await device.perform('map.card.toggle', { destinationId: DESTINATION });
    await device.perform('map.journey.command', { destinationId: DESTINATION });
  }

  it('MAP-LOC-01 MAP-ARRIVAL-02 shows SDK interruption until a new fix and stops only the arrived personal route', async () => {
    const world = new World();
    try {
      const leader = await map(world, 'health-arrival', LEADER);
      await leader.input({ kind: 'mapsConfigure', patch: { route: { distanceMeters: 1000, expectedTravelTimeSeconds: 600,
        points: [{ latitude: 25.031, longitude: 121.53 }, { latitude: 25.04, longitude: 121.53 }] } } });
      const interrupted = (value: Observation) => value.presentation.hosts.some(host =>
        /Location updates interrupted|定位更新已中斷/.test(host.text ?? ''));
      expect(interrupted(await leader.observe())).toBe(false);
      await leader.input({ kind: 'locationError', message: 'Location provider unavailable' });
      await world.waitFor(leader, interrupted, 'visible SDK interruption');
      await world.advance(1000);
      await leader.gps(25.03, 121.53, { accuracy: 5 });
      await world.waitFor(leader, (value: Observation) => !interrupted(value), 'new fix clears interruption');
      await start(leader);
      await world.advance(1000);
      await leader.gps(25.031, 121.53, { accuracy: 5 });
      await world.waitFor(leader, (value: Observation) => Boolean(value.presentation.mapRoutePoints?.length), 'active self route rendered');
      await world.advance(1000);
      await leader.gps(25.04, 121.53, { accuracy: 5 });
      await world.waitFor(leader, (value: Observation) => value.presentation.mapRoutePoints === null
        && world.backend.tables.destination_arrivals.some((row: { user_id: string }) => row.user_id === LEADER), 'arrival clears only personal route');
      expect(world.backend.itinerary[0].closed_at).toBeNull();
      const routeRequests = (value: { maps: { receipts: { method: string; value?: { action?: string } }[] } }) =>
        value.maps.receipts.filter(receipt => receipt.method === 'maps.getDirections'
          || receipt.method === 'maps.proxy' && receipt.value?.action === 'route').length;
      const requestsAtArrival = routeRequests(await leader.observe());
      await world.advance(60000);
      await leader.gps(25.041, 121.531, { accuracy: 5 });
      const sharing: Observation = await world.waitFor(leader, () =>
        world.backend.locations.get(`${GROUP_ID}:${LEADER}`)?.latitude === 25.041, 'sharing continues after personal arrival');
      expect(sharing.presentation.preferences.sharingEnabled).toBe(true);
      expect(sharing.presentation.mapRoutePoints).toBeNull();
      expect(routeRequests(await leader.observe())).toBe(requestsAtArrival);
    } finally { await world.close(); }
  });

  it('MAP-NAV-02 MAP-LOC-03 exchanges offline Start and GPS once and consumes the returned peer snapshot', async () => {
    const world = new World();
    try {
      const leader = await map(world, 'mixed-leader', LEADER);
      const peer = await map(world, 'mixed-peer', PEER);
      await world.advance(300000);
      leader.online = false;
      leader.realtime = false;
      await start(leader);
      await world.advance(1000);
      await leader.gps(25.025, 121.525, { accuracy: 5 });
      const pending: Observation = await world.waitFor(leader, (value: Observation) =>
        value.durable.operations.some(row => row.operationType === 'start_gathering') && value.durable.locations.length > 0, 'both durable offline queues');
      const operation = pending.durable.operations.find(row => row.operationType === 'start_gathering');
      if (!operation) throw new Error('Expected durable Start operation');
      const operationId = operation.id;
      const locationIds = pending.durable.locations.map(row => row.id);
      await peer.gps(25.015, 121.515, { accuracy: 5 });
      await world.waitFor(peer, () => world.backend.locations.get(`${GROUP_ID}:${PEER}`)?.latitude === 25.015, 'peer upload while leader disconnected');
      await world.settle();
      expect((await leader.observe()).durable.locations.map((row: { id: string }) => row.id).sort()).toEqual([...locationIds].sort());
      world.check();
      expect(leader.pending.size).toBe(0);
      expect(leader.child.kill()).toBe(true);
      let exitTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([leader.exited, new Promise((_, reject) => {
          exitTimer = setTimeout(() => reject(new Error('Intentional process stop deadline')), 5000);
        })]);
      } finally { clearTimeout(exitTimer); }
      leader.child = null;
      await leader.boot();
      await world.settle();
      const restored: Observation = await leader.observe();
      expect(restored.durable.operations.some(row => row.id === operationId)).toBe(true);
      expect(restored.durable.locations.map(row => row.id).sort()).toEqual([...locationIds].sort());
      leader.online = true;
      for (let attempt = 0; attempt < 12; attempt++) {
        await world.advance(30000);
        const progress: Observation = await leader.observe();
        if (progress.durable.operations.length === 0 && progress.durable.locations.length === 0) break;
      }
      const settled: Observation = await world.waitFor(leader, (value: Observation) => value.durable.operations.length === 0
        && value.durable.locations.length === 0 && value.durable.snapshot.members?.some(member => member.userId === PEER && member.coordinates?.latitude === 25.015), 'mixed ACK and returned peer state');
      const mixed = world.backend.trace.filter((call: SyncCall) => call.deviceId === 'mixed-leader' && call.name === 'sync_group'
        && call.args.p_core_operations.some(row => row.operation_id === operationId) && call.args.p_location_events.some(row => locationIds.includes(row.id)));
      expect(mixed).toHaveLength(1);
      expect(mixed[0].args.p_location_events.every((row: { actorId: string }) => row.actorId === LEADER)).toBe(true);
      expect(settled.durable.snapshot.activeGathering.activeDestinationId).toBe(DESTINATION);
      await world.advance(300);
      await world.waitFor(peer, (value: Observation) => value.durable.snapshot.activeGathering.activeDestinationId === DESTINATION, 'recipient shared Start');
    } finally { await world.close(); }
  });

});
