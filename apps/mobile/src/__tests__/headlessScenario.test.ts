const { World } = require('../../test/headless/world.cjs');
const { LEADER, PEER, GROUP_ID, DESTINATION } = require('../../test/headless/backend.cjs');
const SUBSCRIBED_GROUP_POLL_MS = 240_000;
const locationExchange = (operation: any) => operation.args.p_location_events.length > 0;
const locationCalls = (world: any) => world.backend.trace.filter((call: any) => call.name === 'sync_group' && locationExchange(call));
const coreOperations = (world: any) => world.backend.trace.filter((call: any) => call.name === 'sync_group')
  .flatMap((call: any) => call.args.p_core_operations);

async function settleLocationStartup(world: any, device: any) {
  await device.gps(25, 121.5);
  await world.waitFor(device, (value: any) => value.external.watches === 1 && value.pending.length === 0
    && value.durable.locations.length === 0, 'startup one-shot completed and acknowledged');
  await world.advance(300_000);
  return locationCalls(world).length;
}

describe.each(['ios', 'android'])('headless multiplayer scenarios on %s', platform => {
  jest.setTimeout(90000);

  it('publishes an Expo GPS fix through real durable storage and services into the peer hook', async () => {
    const world = new World();
    try {
      const a = await world.device({ id: 'leader', userId: LEADER, platform });
      const b = await world.device({ id: 'peer', userId: PEER, platform });
      await a.perform('group.observe', { groupId: GROUP_ID });
      await b.perform('group.observe', { groupId: GROUP_ID });
      await world.waitFor(a, (value: any) => value.group.state?.members.length === 2, 'leader recovery');
      await world.waitFor(b, (value: any) => value.group.state?.members.length === 2, 'peer recovery');
      world.hold('sync_group', { matches: locationExchange });
      await a.gps(25.033, 121.565);
      const pending = await world.waitFor(a, (value: any) => value.durable.locations.length === 1, 'persisted GPS before ACK');
      expect(pending.location.coordinates).toEqual({ latitude: 25.033, longitude: 121.565 });
      await world.release('sync_group');
      await world.advance(250);
      const peer = await world.waitFor(b, (value: any) => value.group.state?.members.find((m: any) => m.userId === LEADER)?.coordinates?.latitude === 25.033,
        'peer location projection');
      expect(peer.group.state.members.find((m: any) => m.userId === LEADER).coordinates.longitude).toBe(121.565);
      expect((await a.observe()).durable.locations).toEqual([]);
      expect(world.backend.trace.some((call: any) => call.name === 'sync_group' && call.args.p_location_events.length > 0 && call.userId === LEADER)).toBe(true);
    } finally { await world.close(); }
  });

  it('repairs missed Realtime at the subscribed idle poll and restores an offline peer snapshot after restart', async () => {
    const world = new World();
    try {
      const a = await world.device({ id: 'leader', userId: LEADER, platform });
      const b = await world.device({ id: 'peer', userId: PEER, platform });
      await a.perform('group.observe', { groupId: GROUP_ID });
      await b.perform('group.observe', { groupId: GROUP_ID });
      await world.waitFor(b, (value: any) => value.group.dataSource === 'remote', 'initial remote peer');
      await b.input({ kind: 'consentContext', enabled: false });
      b.realtime = false;
      await a.gps(25.1, 121.5);
      await world.settle();
      const before = world.backend.trace.filter((call: any) => call.deviceId === 'peer' && call.name === 'sync_group').length;
      await world.advance(29999);
      expect(world.backend.trace.filter((call: any) => call.deviceId === 'peer' && call.name === 'sync_group')).toHaveLength(before);
      await world.advance(1);
      expect(world.backend.trace.filter((call: any) => call.deviceId === 'peer' && call.name === 'sync_group')).toHaveLength(before);
      await world.advance(SUBSCRIBED_GROUP_POLL_MS - 30001);
      expect((await b.observe()).group.state.members.find((m: any) => m.userId === LEADER).coordinates).toBeUndefined();
      expect(world.backend.trace.filter((call: any) => call.deviceId === 'peer' && call.name === 'sync_group')).toHaveLength(before);
      await world.advance(1);
      const recovered = await world.waitFor(b, (value: any) => value.group.state?.members.find((m: any) => m.userId === LEADER)?.coordinates?.latitude === 25.1, 'poll repair');
      expect(recovered.group.dataSource).toBe('remote');
      expect(world.backend.trace.filter((call: any) => call.deviceId === 'peer' && call.name === 'sync_group')).toHaveLength(before + 1);
      expect(world.backend.trace.findLast((call: any) => call.deviceId === 'peer' && call.name === 'sync_group')
        .result.data.snapshot.daily_accommodations).toEqual([]);
      b.online = false;
      const oldPid = recovered.pid;
      await b.restart();
      const cached = await world.waitFor(b, (value: any) => value.group.dataSource === 'local_cache', 'offline cache');
      expect(cached.pid).not.toBe(oldPid);
      expect(cached.group.state.members.find((m: any) => m.userId === LEADER).coordinates.latitude).toBe(25.1);
      expect(cached.group.snapshotFreshness.unit).not.toBe('missing');
    } finally { await world.close(); }
  });

  it('persists offline GPS across a real process restart and retries with the original actor', async () => {
    const world = new World();
    try {
      const a = await world.device({ id: 'leader', userId: LEADER, platform });
      const b = await world.device({ id: 'peer', userId: PEER, platform });
      await a.perform('group.observe', { groupId: GROUP_ID });
      await b.perform('group.observe', { groupId: GROUP_ID });
      await world.waitFor(a, (value: any) => value.group.dataSource === 'remote', 'initial leader');
      a.online = false;
      await a.gps(24.9, 121.4);
      const pending = await world.waitFor(a, (value: any) => value.durable.locations.length === 1 && value.durable.locations[0].attempts > 0, 'offline retry persisted');
      const id = pending.durable.locations[0].id;
      expect((await b.observe()).group.state.members.find((m: any) => m.userId === LEADER).coordinates).toBeUndefined();
      await a.restart();
      expect((await a.observe()).durable.locations[0].id).toBe(id);
      a.online = true;
      await world.advance(30000);
      await world.advance(250);
      await world.waitFor(b, (value: any) => value.group.state?.members.find((m: any) => m.userId === LEADER)?.coordinates?.latitude === 24.9, 'replayed fix');
      expect((await a.observe()).durable.locations).toEqual([]);
      const receipt = world.backend.trace.find((call: any) => call.name === 'sync_group' && call.args.p_location_events.length > 0 && call.args.p_location_events.some((event: any) => event.id === id));
      expect(receipt.userId).toBe(LEADER);
      expect(receipt.args.p_location_events[0].actorId).toBe(LEADER);
    } finally { await world.close(); }
  });

  it('runs real public journey Start and End hooks through the durable lane into the peer', async () => {
    const world = new World();
    try {
      const a = await world.device({ id: 'leader', userId: LEADER, platform });
      const b = await world.device({ id: 'peer', userId: PEER, platform });
      await a.perform('group.observe', { groupId: GROUP_ID });
      await b.perform('group.observe', { groupId: GROUP_ID });
      await world.waitFor(a, (value: any) => value.group.dataSource === 'remote', 'leader ready');
      world.hold('sync_group', { matches: (operation: any) => operation.args.p_core_operations.length > 0 });
      await a.perform('journey.start', { destinationId: DESTINATION });
      const optimistic = await world.waitFor(a, (value: any) => value.journey.targetId === DESTINATION && value.durable.operations.length > 0, 'durable optimistic Start');
      expect(optimistic.durable.snapshot.activeGathering.journeyPhase).toBe('en_route');
      expect(optimistic.durable.operations[0].actorId).toBe(LEADER);
      await a.perform('journey.start', { destinationId: DESTINATION });
      expect((await a.observe()).durable.operations.filter((row: any) => row.operationType === 'start_gathering')).toHaveLength(1);
      await world.release('sync_group');
      await world.advance(300);
      await world.waitFor(b, (value: any) => value.journey.targetId === DESTINATION, 'peer Start');
      expect((await a.observe()).durable.operations).toEqual([]);
      await a.perform('journey.end');
      await world.settle();
      await world.advance(300);
      await world.waitFor(b, (value: any) => !value.journey.targetId, 'peer End');
      const finished = await a.observe();
      expect(finished.journey.targetId).toBeNull();
      expect(finished.durable.snapshot.activeGathering.journeyPhase).toBe('staying');
      expect(finished.durable.operations).toEqual([]);
      const operations = coreOperations(world);
      expect(operations.map((call: any) => call.operation_type)).toEqual(['start_gathering', 'end_gathering']);
      expect(operations[1].payload.navigationSessionId).toBe(operations[0].operation_id);
    } finally { await world.close(); }
  });

  it('keeps End authoritative when the earlier Start acknowledgement is held', async () => {
    const world = new World();
    try {
      const a = await world.device({ id: 'leader', userId: LEADER, platform });
      const b = await world.device({ id: 'peer', userId: PEER, platform });
      await a.perform('group.observe', { groupId: GROUP_ID });
      await b.perform('group.observe', { groupId: GROUP_ID });
      await world.waitFor(a, (value: any) => value.group.dataSource === 'remote', 'leader ready');
      world.hold('sync_group', { matches: (operation: any) => operation.args.p_core_operations.length > 0, phase: 'delivery' });
      await a.perform('journey.start', { destinationId: DESTINATION });
      await world.waitFor(a, (value: any) => value.journey.targetId === DESTINATION && value.pending.length > 0, 'held Start acceptance');
      await a.perform('journey.stop');
      const ended = await world.waitFor(a, (value: any) => !value.journey.targetId && value.durable.operations.length === 2, 'durable End after Start');
      expect(ended.durable.operations.map((row: any) => row.operationType)).toEqual(['start_gathering', 'end_gathering']);
      expect(ended.durable.operations[1].dependencyIds).toContain(ended.durable.operations[0].id);
      await world.release('sync_group');
      await world.advance(300);
      await world.waitFor(a, (value: any) => !value.journey.targetId && value.durable.operations.length === 0, 'accepted terminal state');
      await world.waitFor(b, (value: any) => !value.journey.targetId && value.group.state?.group.journeyStatus === 'paused', 'peer terminal state');
      const receipts = coreOperations(world);
      expect(receipts.map((call: any) => call.operation_type)).toEqual(['start_gathering', 'end_gathering']);
    } finally { await world.close(); }
  });

  it('restores offline Start and End after restart and accepts their original durable FIFO identities', async () => {
    const world = new World();
    try {
      const a = await world.device({ id: 'leader', userId: LEADER, platform });
      const b = await world.device({ id: 'peer', userId: PEER, platform });
      await a.perform('group.observe', { groupId: GROUP_ID });
      await b.perform('group.observe', { groupId: GROUP_ID });
      await world.waitFor(a, (value: any) => value.group.dataSource === 'remote', 'leader ready');
      a.online = false;
      await a.perform('journey.start', { destinationId: DESTINATION });
      await world.waitFor(a, (value: any) => value.journey.targetId === DESTINATION && value.durable.operations.length === 1, 'offline Start');
      await a.perform('journey.end');
      const pending = await world.waitFor(a, (value: any) => !value.journey.targetId && value.durable.operations.length === 2, 'offline terminal intent');
      const ids = pending.durable.operations.map((row: any) => row.id);
      await a.restart();
      const restored = await a.observe();
      expect(restored.durable.operations.map((row: any) => row.id)).toEqual(ids);
      expect(restored.journey.targetId).toBeNull();
      expect(restored.durable.snapshot.activeGathering.journeyPhase).toBe('staying');
      a.online = true;
      await world.advance(SUBSCRIBED_GROUP_POLL_MS);
      await world.advance(300);
      await world.waitFor(a, (value: any) => value.durable.operations.length === 0 && !value.journey.targetId, 'replayed FIFO');
      const peer = await world.waitFor(b, (value: any) => value.group.state?.group.journeyStatus === 'paused' && !value.journey.targetId, 'peer after replay');
      expect(peer.navigation.session).toBeNull();
      const receipts = coreOperations(world);
      expect(receipts.map((call: any) => call.operation_id)).toEqual(ids);
      expect(receipts.map((call: any) => call.operation_type)).toEqual(['start_gathering', 'end_gathering']);
    } finally { await world.close(); }
  });
});

describe('headless mixed platform scenario', () => {
  jest.setTimeout(90000);

  it('publishes iOS GPS into an Android peer hook with independent app storage', async () => {
    const world = new World();
    try {
      const a = await world.device({ id: 'ios', userId: LEADER, platform: 'ios' });
      const b = await world.device({ id: 'android', userId: PEER, platform: 'android' });
      await a.perform('group.observe', { groupId: GROUP_ID });
      await b.perform('group.observe', { groupId: GROUP_ID });
      await world.waitFor(b, (value: any) => value.group.dataSource === 'remote', 'Android peer');
      await a.gps(25.04, 121.54);
      await world.settle();
      await world.advance(250);
      const peer = await world.waitFor(b, (value: any) => value.group.state?.members.find((m: any) => m.userId === LEADER)?.coordinates?.latitude === 25.04, 'mixed platform fix');
      expect(peer.group.state.members.find((m: any) => m.userId === LEADER).coordinates.longitude).toBe(121.54);
      expect((await a.observe()).durable.locations).toEqual([]);
      expect((await b.observe()).durable.locations).toEqual([]);
      expect((await a.observe()).pid).not.toBe(peer.pid);
    } finally { await world.close(); }
  });
});
