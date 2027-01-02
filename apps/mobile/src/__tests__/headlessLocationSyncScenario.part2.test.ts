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

  it('MAP-LOC-03 actual members refresh reads without self GPS and only wakes a stale peer', async () => {
    const world = new World();
    try {
      const leader = await map(world, 'refresh-leader', LEADER);
      const peer = await map(world, 'refresh-peer', PEER);
      expect(world.backend.locations.get(GROUP_ID + ':' + PEER)?.latitude).toBe(25.01);
      await world.advance(500);
      await leader.input({ kind: 'permission', status: 'denied' });
      const readRow = (value: Observation) => platform === 'ios'
        ? value.presentation.mapMembers?.find(row => row.userId === PEER)
        : value.presentation.flockRows.find(row => row.userId === PEER);
      const updatedAt = (member: ReturnType<typeof readRow>) => member?.lastUpdated;
      async function refreshTeam() {
        if (platform === 'ios') {
          if ((await leader.observe() as Observation).presentation.hosts.some(host => host.testId === 'd6-members-pane' && host.acceptsInput)) await press(leader, 'home-team-toggle');
          await press(leader, 'home-team-toggle');
        } else {
          if (!has(await leader.observe(), 'map-refresh-locations')) await expand(world, leader);
          await leader.perform('map.location.refresh');
        }
        await world.settle();
      }
      await refreshTeam();
      const before: Observation = await leader.observe();
      expect(updatedAt(readRow(before))).toBeDefined();
      if (platform === 'android') {
        expect(before.presentation.flockRows.find(row => row.userId === PEER)?.text).toMatch(/剛剛更新|Updated just now/);
      }
      expect(world.backend.locationRefreshes[0].recipient_ids).toEqual([]);
      expect(world.backend.locationRefreshPending.size).toBe(0);
      expect(updatedAt(readRow(await leader.observe()))).toBe(updatedAt(readRow(before)));

      await world.advance(180000);
      if (platform === 'android') {
        const value: Observation = await leader.observe();
        expect(value.presentation.flockRows.find(row => row.userId === PEER)?.text).toMatch(/3 分鐘|3 minutes/);
      }
      leader.realtime = false;
      peer.realtime = false;
      await peer.input({ kind: 'appState', value: 'background' });
      await world.waitFor(peer, (value: Observation) => value.external.watches === 0 && value.external.backgroundTasks.length > 0, 'peer passive background owner');
      await refreshTeam();
      await world.waitFor(leader, () => world.backend.locationRefreshes.length === 2, 'stale peer refresh ledger without self GPS');
      const request = world.backend.locationRefreshes[1];
      expect(request.recipient_ids).toEqual([PEER]);
      await world.advance(1);
      await peer.gps(25.034, 121.534, { accuracy: 5 });
      expect(request.acknowledgements).toEqual([]);
      await peer.input({ kind: 'task', name: 'hither-background-location-refresh',
        value: { data: { data: { category: 'location_refresh', groupId: GROUP_ID } }, error: null } });
      await world.waitFor(peer, () => request.acknowledgements.includes(PEER), 'silent push task captures and ACKs one new fix');
      expect(world.backend.locations.get(GROUP_ID + ':' + PEER)).toMatchObject({ source: 'refresh_request', latitude: 25.034 });
      await world.advance(2000);
      const result: Observation = await world.waitFor(leader, (value: Observation) =>
        updatedAt(readRow(value)) !== updatedAt(readRow(before))
          && value.durable.snapshot.members?.find(member => member.userId === PEER)?.coordinates?.latitude === 25.034,
        'requester receives peer sample');
      if (platform === 'android') {
        expect(result.presentation.flockRows.find(row => row.userId === PEER)?.text).toMatch(/剛剛更新|Updated just now/);
      }
      expect(result.external.alerts).toBe(before.external.alerts);
      await refreshTeam();
      expect(world.backend.locationRefreshes).toHaveLength(2);
    } finally { await world.close(); }
  });

  it('MAP-LOC-07 MAP-MEET-01 passive background callback uploads at 600 seconds and explicit captain schedule starts shared navigation once', async () => {
    const world = new World();
    world.backend.groups.get(GROUP_ID).straggler_alerts = true;
    world.backend.liveUnlocks = new Set([LEADER]);
    try {
      const leader = await map(world, 'scheduled-leader', LEADER);
      const peer = await map(world, 'scheduled-peer', PEER);
      if (platform === 'android') {
        await expand(world, leader);
        await leader.perform('map.tab', { index: 2 });
        await leader.perform('map.live-activity.toggle', { enabled: true });
        await world.waitFor(leader, (value: Observation) => value.presentation.hosts.some(host => host.testId === 'tools-live-activity-toggle' && host.checked), 'entitled Live Activity preference');
        await leader.perform('map.tab', { index: 0 });
      }
      await leader.input({ kind: 'appState', value: 'background' });
      const passive: Observation = await world.waitFor(leader, (value: Observation) => value.external.backgroundTasks.length === 1, 'idle sharing background owner');
      expect(passive.external.backgroundTasks[0].options).toMatchObject({ timeInterval: 600000, distanceInterval: 300, accuracy: 3 });
      await world.advance(600000);
      const sample = { timestamp: world.now, coords: { latitude: 25.021, longitude: 121.511, accuracy: 5 }, stationary: false };
      await leader.input({ kind: 'task', name: passive.external.backgroundTasks[0].name, value: { data: { locations: [sample] }, error: null } });
      await world.settle();
      await world.advance(250);
      await world.waitFor(peer, (value: Observation) => value.presentation.mapMembers?.some(member => member.userId === LEADER
        && member.coordinates?.latitude === sample.coords.latitude && member.coordinates.longitude === sample.coords.longitude
        && member.capturedAt === new Date(sample.timestamp).toISOString() && member.locationSource === 'background_task'), 'passive callback renders for recipient');
      const acceptedEventId = [...world.backend.locationEvents.values()].find((event: {
        id: string; actorId: string; capturedAt: number; source: string;
      }) => event.actorId === LEADER && event.capturedAt === sample.timestamp && event.source === 'background_task')?.id;
      expect(world.backend.locationReceipts.get(acceptedEventId)).toMatchObject({
        groupId: GROUP_ID, capturedAt: sample.timestamp, receivedAt: new Date(sample.timestamp).toISOString(),
      });
      const upload = world.backend.trace.filter((entry: {
        name: string; args?: { p_location_events?: { id: string }[] };
      }) => entry.name === 'background_beat'
        && entry.args?.p_location_events?.some(event => event.id === acceptedEventId));
      expect(upload).toHaveLength(1);
      expect(upload[0]).toMatchObject({
        args: { p_refresh: { includeSnapshot: false } }, result: { data: { snapshot: null } },
      });
      expect(world.backend.tables.group_alerts.filter((row: { kind: string }) => row.kind === 'straggler')).toEqual([]);
      const lockedTraceLength = world.backend.trace.length;
      await leader.input({ kind: 'appState', value: 'active' });
      await world.advance(600);
      await world.waitFor(leader, () => world.backend.trace.slice(lockedTraceLength).some((entry: {
        name: string; userId: string; result?: { data?: { snapshot?: unknown } };
      }) => entry.name === 'sync_group' && entry.userId === LEADER && Boolean(entry.result?.data?.snapshot)),
      'foreground requests a full snapshot after the receipt-only exchange');
      if (platform === 'ios') {
        await press(leader, 'home-itinerary-toggle');
        await press(leader, `d6-route-row-${DESTINATION}`);
        expect(await pressLabel(leader, 'Departure time')).toEqual({ invoked: true });
        expect(await pressLabel(leader, 'Add 15 minutes')).toEqual({ invoked: true });
        expect(await press(leader, 'd6-stop-time-save')).toEqual({ invoked: true });
      } else {
        await leader.perform('map.card.toggle', { destinationId: DESTINATION });
        await leader.perform('map.meet.open', { destinationId: DESTINATION });
        await leader.perform('map.meet.shortcut', { minutes: 10 });
        await leader.perform('map.meet.save');
      }
      await world.waitFor(leader, () => Boolean(world.backend.itinerary[0].meet_schedule_occurrence_id), 'captain persisted schedule occurrence');
      const destination = world.backend.itinerary[0];
      const due = Date.parse(destination.meet_at);
      await world.advance(due - world.now - 1);
      await world.processMeetTimes();
      expect(world.backend.sessions.size).toBe(0);
      await world.advance(1);
      expect(world.backend.sessions.size).toBe(0);
      await world.processMeetTimes();
      await world.advance(300);
      const session = world.backend.sessions.get(destination.meet_schedule_occurrence_id);
      expect(session).toMatchObject({ origin: 'scheduled', started_by: LEADER, destination_id: DESTINATION });
      for (const device of [leader, peer]) await world.waitFor(device, (value: Observation) =>
        value.durable.snapshot.activeGathering.activeDestinationId === DESTINATION && value.durable.snapshot.group.journeyStatus === 'going', 'scheduled shared navigation projection');
      if (platform === 'ios') await world.waitFor(leader, (value: Observation) => value.native.activities.some(activity => activity.navigationSessionId === session.id), 'supported scheduled Live Activity intent');
      expect(await world.processMeetTimes()).toBe(0);
      expect(world.backend.sessions.size).toBe(1);
      expect(world.backend.scheduledPushes.some((push: { category: string; entity_id: string; sender_id: string }) =>
        push.category === 'navigation_session' && push.entity_id === session.id && push.sender_id === LEADER)).toBe(true);
      if (platform === 'ios') {
        await world.waitFor(leader, (value: Observation) => value.native.location.prepared, 'scheduled iOS location session prepared in foreground');
      }
      await leader.input({ kind: 'appState', value: 'background' });
      const active: Observation = await world.waitFor(leader, (value: Observation) =>
        platform === 'ios' ? value.native.location.running
          : value.external.backgroundTasks.length === 1 && value.external.backgroundTasks[0].options.timeInterval < 600_000,
      'scheduled journey background owner');
      if (platform === 'ios') expect(active.external.backgroundTasks).toEqual([]);
      else {
        expect(active.external.backgroundTasks[0].options).toMatchObject({ timeInterval: 60_000, accuracy: 4, activityType: 1, showsBackgroundLocationIndicator: false });
        expect(active.native.location).toMatchObject({ running: false, prepared: false });
      }
    } finally { await world.close(); }
  });
});
