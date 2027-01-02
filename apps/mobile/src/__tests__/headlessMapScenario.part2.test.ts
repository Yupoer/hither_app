const { World } = require('../../test/headless/world.cjs');
const { LEADER, PEER, GROUP_ID, DESTINATION } = require('../../test/headless/backend.cjs');

type Host = { testId?: string; label?: string; text?: string; value?: unknown; disabled?: boolean };
type Presentation = { hosts: Host[]; receipts: { host: string; method: string; args?: unknown[] }[];
  preferences: { sharingEnabled: boolean; passiveCompanionMode: boolean; travelMode: string; dayColors: Record<string, string> } };
type MapObservation = { presentation: Presentation; external: { alerts: number; watches: number; alertDetails: { title: string; message?: string; buttons: string[] }[] };
  durable: { snapshot: { destinations: { id: string; title: string; day: number | null; closedAt?: string; kind?: string }[];
    dailyAccommodations: { title: string; sourceDestinationId?: string | null; stayDate: string }[] };
    locations: unknown[]; operations: { operationType: string; entityId: string; payload: { actorId?: string; navigationSessionId?: string; source?: string; occurredAt?: string; arrivedAt?: string } }[] } };
type Device = Awaited<ReturnType<InstanceType<typeof World>['device']>>;
const has = (value: { presentation: Presentation }, id: string) => value.presentation.hosts.some(host => host.testId === id);
const field = (value: { presentation: Presentation }, id: string) => value.presentation.hosts.find(host => host.testId === id);

describe('actual Map screen operations on Android', () => {
  const platform = 'android';
  jest.setTimeout(120000);
  const run = (device: Device, name: string, input = {}) => device.perform(name, input);
  async function map(world: InstanceType<typeof World>, userId = LEADER, id = 'map') {
    const device = await world.device({ id, userId, platform, screen: { name: 'Map', params: { groupId: GROUP_ID } } });
    await world.waitFor(device, (value: MapObservation) => has(value, 'map-search'), 'actual MapScreen controls');
    await world.waitFor(device, (value: MapObservation) => has(value, `gather-card-${DESTINATION}`), 'actual destination card');
    await run(device, 'map.card.toggle', { destinationId: DESTINATION });
    return device;
  }
  async function startTrip(world: InstanceType<typeof World>, device: Device, destinationId = DESTINATION, latitude = 25.03) {
    await world.waitFor(device, (value: MapObservation) => value.external.watches > 0, 'foreground GPS watcher');
    await world.advance(1000);
    await device.gps(latitude, 121.53, { accuracy: 5, timestamp: world.now });
    await run(device, 'map.journey.command', { destinationId });
  }
  async function drop(device: Device, title: string, latitude = 25.05) {
    await run(device, 'map.pin.drop', { latitude, longitude: 121.54 });
    await device.world.advance(0);
    await run(device, 'map.place.rename', { value: title });
  }
  async function expand(world: InstanceType<typeof World>, device: Device) {
    await device.host.call({ kind: 'gesture', testId: 'map-bottom-sheet', phase: 'onBegin', value: {} });
    await device.host.call({ kind: 'gesture', testId: 'map-bottom-sheet', phase: 'onUpdate', value: { translationY: -250, velocityY: 0 } });
    await device.host.call({ kind: 'gesture', testId: 'map-bottom-sheet', phase: 'onEnd', value: { translationY: -250, velocityY: 0 }, success: true });
    await world.settle();
  }
  async function route(world: InstanceType<typeof World>, device: Device) {
    await expand(world, device);
    await run(device, 'map.tab', { index: 1 });
    await run(device, 'map.route.open');
    await device.input({ kind: 'animation', finished: true });
    await world.settle();
  }
  async function done(world: InstanceType<typeof World>, device: Device) {
    await run(device, 'map.overlay.done', { label: '完成' });
    await world.settle();
  }

  it('MAP-DEST-07 MAP-DEST-08 MAP-DEST-09 actual Map KML opener reads quota and commits the selected batch atomically', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await route(world, device);
      await run(device, 'map.kml.open');
      await device.input({ kind: 'animation', finished: true });
      await world.waitFor(device, (value: MapObservation) => has(value, 'kml-pick-file'), 'Map-owned KML sheet');
      const content = '<kml><Placemark><name>North &amp; South</name><Point><coordinates>121.55,25.03</coordinates></Point></Placemark><Placemark><name>East</name><Point><coordinates>121.56,25.04</coordinates></Point></Placemark></kml>';
      await device.input({ kind: 'mapFile', uri: 'content://map/route', content });
      await device.input({ kind: 'mapsConfigure', patch: { picker: { canceled: false, assets: [{ uri: 'content://map/route', name: 'route.kml' }] } } });
      await run(device, 'map.kml.pick');
      await run(device, 'map.kml.import');
      await world.settle();
      expect(world.backend.itinerary.filter((row: { title: string }) => ['North & South', 'East'].includes(row.title))).toEqual(expect.arrayContaining([
        expect.objectContaining({ title: 'North & South', day: null }), expect.objectContaining({ title: 'East', day: null }),
      ]));
      expect(world.backend.trace.filter((call: { name: string }) => call.name === 'import_itinerary_batch')).toHaveLength(1);
      expect((await device.observe()).durable.operations).toEqual([]);
      await world.advance(1000);
      expect(has(await device.observe(), 'kml-import-confirm')).toBe(false);
    } finally { await world.close(); }
  });

  it('MAP-ROUTE-08 MAP-ROUTE-09 MAP-ROUTE-10 MAP-ROUTE-12 actual marker trip and multi-selection controls save edits and honor delete cancellation', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await route(world, device);
      await run(device, 'map.route.emoji.open', { destinationId: DESTINATION });
      await run(device, 'map.route.emoji.category', { category: 'food' });
      expect(has(await device.observe(), 'route-emoji-preset-🚉')).toBe(false);
      await run(device, 'map.route.emoji.preset', { emoji: '☕' });
      await run(device, 'map.route.emoji.save');
      await world.settle();
      expect(world.backend.itinerary[0]).toMatchObject({ emoji: '☕', marker_color: null });
      await run(device, 'map.route.day-color.open', { day: 1 });
      await run(device, 'map.route.day-color', { color: '#6FA8FF' });
      expect((await device.observe()).presentation.preferences.dayColors['1']).toBe('#6FA8FF');
      await run(device, 'map.route.trip.open');
      await run(device, 'map.route.trip.more-days');
      await run(device, 'map.route.trip.fewer-days');
      await run(device, 'map.route.trip.fewer-days');
      await run(device, 'map.route.trip.more-days');
      await run(device, 'map.overlay.done', { label: 'commit' });
      expect(world.backend.groups.get(GROUP_ID).trip_days).toBe(1);
      await done(world, device);
      expect(world.backend.groups.get(GROUP_ID).trip_days).toBe(2);
      await route(world, device);
      await run(device, 'map.route.interaction-mode');
      await run(device, 'map.route.select', { destinationId: DESTINATION });
      await run(device, 'map.route.delete-selected');
      await device.input({ kind: 'alert', index: 0 });
      expect(world.backend.itinerary).toHaveLength(1);
      await run(device, 'map.route.delete-selected');
      await device.input({ kind: 'alert', index: 1 });
      await world.settle();
      expect(world.backend.itinerary).toEqual([]);
      expect((await device.observe()).durable.snapshot.destinations).toEqual([]);
    } finally { await world.close(); }
  });

  it('MAP-DEST-05 MAP-GATHER-01 MAP-GATHER-02 actual follower KML submits a request and leader inbox approval materializes its pool stops', async () => {
    const world = new World();
    try {
      const follower = await map(world, PEER, 'follower');
      await expand(world, follower);
      await run(follower, 'map.tab', { index: 1 });
      await run(follower, 'map.kml.open');
      await follower.input({ kind: 'animation', finished: true });
      await follower.input({ kind: 'mapFile', uri: 'content://member/route', content: '<kml><Placemark><name>Suggested KML</name><Point><coordinates>121.56,25.04</coordinates></Point></Placemark></kml>' });
      await follower.input({ kind: 'mapsConfigure', patch: { picker: { canceled: false, assets: [{ uri: 'content://member/route', name: 'member.kml' }] } } });
      await run(follower, 'map.kml.pick');
      await run(follower, 'map.kml.import');
      await world.settle();
      expect(world.backend.itinerary).toHaveLength(1);
      const request = world.backend.tables.gather_point_requests[0];
      expect(request).toMatchObject({ requester_id: PEER, status: 'pending', items: [expect.objectContaining({ title: 'Suggested KML', day: null })] });
      const leader = await map(world, LEADER, 'leader');
      await expand(world, leader);
      await run(leader, 'map.tab', { index: 0 });
      await world.advance(2500);
      await world.waitFor(leader, (value: MapObservation) => has(value, `member-inbox-open-${PEER}`), 'member row has the pending request');
      await run(leader, 'map.member.inbox', { userId: PEER });
      await world.waitFor(leader, (value: MapObservation) => has(value, `gather-request-approve-${request.id}`), 'actual leader inbox');
      leader.online = false;
      await run(leader, 'map.suggestion.approve', { requestId: request.id });
      await world.waitFor(leader, (value: MapObservation) => value.durable.operations.some(row => row.operationType === 'resolve_gather_point_request'), 'offline approval saved');
      expect(request.status).toBe('pending');
      leader.online = true;
      await world.advance(30000);
      await world.waitFor(leader, () => request.status === 'approved', 'request approval accepted by transport');
      await world.advance(2500);
      await world.waitFor(leader, (value: MapObservation) => !has(value, `gather-request-approve-${request.id}`), 'approved request leaves inbox');
      expect(request.status).toBe('approved');
      expect(world.backend.itinerary.find((row: { title: string }) => row.title === 'Suggested KML')).toMatchObject({ day: null });
      await world.advance(300);
      expect((await follower.observe()).durable.snapshot.destinations.some((row: { title: string }) => row.title === 'Suggested KML')).toBe(true);
      const rejected = await run(follower, 'map.service.gathering.suggest', { args: [GROUP_ID, null, [{ title: 'Rejected suggestion', coordinates: { latitude: 25.06, longitude: 121.57 } }]] });
      await world.waitFor(follower, () => world.backend.tables.gather_point_requests.some((row: { id: string }) => row.id === rejected), 'next suggestion accepted by transport');
      await world.advance(2500);
      await world.waitFor(leader, (value: MapObservation) => has(value, `gather-request-reject-${rejected}`), 'next coalesced inbox request');
      expect((await leader.observe()).external.alertDetails).toEqual([{
        title: '新的集合點請求', message: '有隊員送出集合點，請前往成員頁審核。', buttons: [],
      }]);
      await leader.input({ kind: 'alert', index: 0 });
      expect((await leader.observe()).external.alertDetails).toEqual([]);
      await run(leader, 'map.suggestion.reject', { requestId: rejected });
      await world.waitFor(leader, () => world.backend.tables.gather_point_requests.find((row: { id: string }) => row.id === rejected).status === 'rejected', 'request rejection accepted by transport');
      await world.advance(2500);
      await world.waitFor(leader, (value: MapObservation) => !has(value, `gather-request-reject-${rejected}`), 'rejected request leaves inbox');
      expect(world.backend.tables.gather_point_requests.find((row: { id: string }) => row.id === rejected).status).toBe('rejected');
      expect(world.backend.itinerary.some((row: { title: string }) => row.title === 'Rejected suggestion')).toBe(false);
    } finally { await world.close(); }
  });

  it('MAP-GATHER-07 offline member Start request stays pending until the leader approves it in Members', async () => {
    const world = new World();
    try {
      world.backend.tables.notification_preferences.push({ user_id: LEADER, follower_requests: false });
      const follower = await map(world, PEER, 'start-follower');
      const leader = await map(world, LEADER, 'start-leader');
      await expand(world, leader);
      await run(leader, 'map.tab', { index: 1 });
      expect(has(await leader.observe(), 'sheet-pane-badge-members')).toBe(false);

      follower.online = false;
      await run(follower, 'map.journey.command', { destinationId: DESTINATION });
      await world.waitFor(follower, (value: MapObservation) => value.durable.operations.some(row => row.operationType === 'send_command'), 'offline request saved');
      expect(world.backend.tables.commands).toHaveLength(0);
      follower.online = true;
      await world.advance(30000);
      await world.waitFor(leader, (value: MapObservation) => has(value, 'sheet-pane-badge-members'), 'leader badge appears from Gathering');
      const request = world.backend.tables.commands[0];
      expect(request).toMatchObject({ sender_id: PEER, target_user_id: LEADER, destination_id: DESTINATION, request_status: 'pending' });
      expect(world.backend.sessions.size).toBe(0);

      await run(leader, 'map.tab', { index: 0 });
      await run(leader, 'map.member.inbox', { userId: PEER });
      await world.waitFor(leader, (value: MapObservation) => has(value, `start-request-approve-${request.id}`), 'actual leader request sheet');
      expect(has(await leader.observe(), 'sheet-pane-badge-members')).toBe(true);
      await run(leader, 'map.start-request.approve', { requestId: request.id });
      await world.waitFor(leader, (value: MapObservation) => !has(value, 'sheet-pane-badge-members'), 'approval clears pending badge');
      expect(request.request_status).toBe('approved');
      expect(world.backend.sessions.get(request.id)).toMatchObject({ started_by: LEADER, destination_id: DESTINATION, status: 'active' });
      await world.advance(2500);
      if (!has(await follower.observe(), `gather-nav-${DESTINATION}`)) {
        await run(follower, 'map.card.toggle', { destinationId: DESTINATION });
      }
      await world.waitFor(follower, (value: MapObservation) => field(value, `gather-nav-${DESTINATION}`)?.label === '前往中', 'member sees accepted navigation');
    } finally { await world.close(); }
  });

  it('MAP-LOC-05 confirmation cancel preserves sharing and accepted disable persists actual local consent before network retry', async () => {
    const world = new World();
    try {
      const device = await map(world);
      const before = await device.observe();
      expect(before.presentation.preferences.sharingEnabled).toBe(true);
      await expand(world, device);
      await run(device, 'map.sharing.toggle');
      await device.input({ kind: 'alert', index: 0 });
      expect((await device.observe()).presentation.preferences.sharingEnabled).toBe(true);
      device.online = false;
      await run(device, 'map.sharing.toggle');
      await device.input({ kind: 'alert', index: 1 });
      const disabled = await world.waitFor(device, (value: MapObservation) => value.presentation.preferences.sharingEnabled === false, 'actual privacy confirmation');
      expect(disabled.durable.locations).toEqual([]);
      expect(world.backend.tables.member_privacy_settings.some((row: { sharing_enabled: boolean }) => row.sharing_enabled === false)).toBe(false);
    } finally { await world.close(); }
  });

  it('MAP-ROUTE-11 actual read-only scope collapse persists for the same account and group after restart', async () => {
    const world = new World();
    try {
      const device = await map(world, PEER);
      await expand(world, device);
      await run(device, 'map.tab', { index: 1 });
      expect(has(await device.observe(), 'map-edit-itinerary')).toBe(false);
      const titles = (value: MapObservation) => value.presentation.hosts.filter(host => host.text === 'Meeting point').length;
      const expandedCount = titles(await device.observe());
      expect(expandedCount).toBeGreaterThan(0);
      await run(device, 'map.route.scope', { scope: 'main' });
      const collapsedCount = titles(await device.observe());
      expect(collapsedCount).toBeLessThan(expandedCount);
      await device.restart();
      await world.waitFor(device, (value: MapObservation) => has(value, 'map-search'), 'restarted real Map');
      await expand(world, device);
      await run(device, 'map.tab', { index: 1 });
      expect(titles(await device.observe())).toBe(collapsedCount);
      await run(device, 'map.route.scope', { scope: 'main' });
      expect(titles(await device.observe())).toBe(expandedCount);
    } finally { await world.close(); }
  });

  it('MAP-ROUTES-01 MAP-PROGRESS-01 MAP-PROGRESS-02 MAP-NAV-06 MAP-NAV-07 actual GPS directions feed card metrics and external provider choice respects travel mode', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await device.input({ kind: 'mapsConfigure', patch: { route: { distanceMeters: 1000, expectedTravelTimeSeconds: 600,
        points: [{ latitude: 25.03, longitude: 121.53 }, { latitude: 25.04, longitude: 121.53 }] } } });
      const sample = async (latitude: number) => {
        await world.advance(1000);
        await device.input({ kind: 'gps', latitude, longitude: 121.53, accuracy: 5, timestamp: world.now });
        await world.settle();
      };
      await sample(25.03);
      await startTrip(world, device);
      await world.waitFor(device, (value: MapObservation) => field(value, `gather-travel-mode-${DESTINATION}`)?.label?.includes('10 min') === true, 'real route metrics');
      expect(field(await device.observe(), `gather-travel-mode-${DESTINATION}`)?.label).toContain('1.0 km');
      await world.settle();
      const receipts = (await device.observe()).presentation.receipts;
      expect(receipts.some((receipt: { host: string; method: string }) => receipt.host === 'MapView' && receipt.method === 'fitToCoordinates')).toBe(true);
      await run(device, 'map.external-navigation', { destinationId: DESTINATION });
      await device.input({ kind: 'alert', index: 2 });
      expect((await device.observe()).presentation.receipts.filter((receipt: { host: string }) => receipt.host === 'Linking')).toEqual([]);
      await run(device, 'map.travel-mode', { destinationId: DESTINATION });
      expect((await device.observe()).presentation.preferences.travelMode).toBe('bicycle');
      await run(device, 'map.external-navigation', { destinationId: DESTINATION });
      await device.input({ kind: 'alert', index: 0 });
      expect((await device.observe()).presentation.receipts.filter((receipt: { host: string }) => receipt.host === 'Linking')).toEqual([
        expect.objectContaining({ method: 'openURL', url: 'https://www.google.com/maps/dir/?api=1&destination=25.04%2C121.53&travelmode=bicycling' }),
      ]);
      await run(device, 'map.external-navigation', { destinationId: DESTINATION });
      await device.input({ kind: 'alert', index: 1 });
      expect((await device.observe()).presentation.receipts.filter((receipt: { host: string }) => receipt.host === 'Linking')).toEqual(expect.arrayContaining([
        expect.objectContaining({ url: 'https://maps.apple.com/directions?destination=25.04%2C121.53&mode=cycling' }),
      ]));
      await sample(25.035);
      const near = field(await device.observe(), `gather-travel-mode-${DESTINATION}`)?.label;
      expect(near).toBeTruthy();
      await device.input({ kind: 'appState', value: 'background' });
      await device.input({ kind: 'appState', value: 'active' });
      expect((await device.observe()).presentation.preferences.travelMode).toBe('bicycle');
      expect(world.backend.itinerary[0].closed_at).toBeNull();
    } finally { await world.close(); }
  });

  it('MAP-COORD-02 MAP-COORD-03 MAP-COORD-04 actual create respond and override controls retain the resolved request', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await expand(world, device);
      await run(device, 'map.tab', { index: 0 });
      await run(device, 'map.coordination.open');
      await run(device, 'map.coordination.create.open');
      expect(await run(device, 'map.coordination.create.submit')).toMatchObject({ invoked: false });
      await run(device, 'map.coordination.subject', { value: '  Choose lunch  ' });
      await run(device, 'map.coordination.option-a', { value: ' Stay ' });
      await run(device, 'map.coordination.option-b', { value: ' Move ' });
      await run(device, 'map.coordination.policy', { policy: 'organizer_override' });
      await run(device, 'map.coordination.create.submit');
      await world.waitFor(device, (value: MapObservation) => has(value, 'coordination-detail'), 'created request detail');
      const request = world.backend.tables.coordination_requests[0];
      expect(request.subject).toBe('Choose lunch');
      expect(request.options).toEqual([{ id: 'opt_a', label: 'Stay', kind: 'keep_current' }, { id: 'opt_b', label: 'Move', kind: 'itinerary' }]);
      await run(device, 'map.coordination.respond', { optionId: 'opt_b' });
      await world.settle();
      expect(world.backend.tables.coordination_responses[0]).toMatchObject({ user_id: LEADER, option_id: 'opt_b' });
      await run(device, 'map.coordination.override', { optionId: 'opt_a' });
      await world.settle();
      expect(request.status).toBe('resolved');
      expect(request.resolved_outcome).toBe('opt_a');
      expect(has(await device.observe(), 'coordination-option-opt_b')).toBe(false);
      await run(device, 'map.coordination.back');
      await run(device, 'map.coordination.select', { requestId: request.id });
      expect(has(await device.observe(), 'coordination-option-opt_b')).toBe(false);
      await run(device, 'map.coordination.back');
      await run(device, 'map.coordination.create.open');
      await run(device, 'map.coordination.subject', { value: 'Discard draft' });
      await run(device, 'map.coordination.create.cancel');
      await run(device, 'map.coordination.create.open');
      expect(field(await device.observe(), 'coordination-subject-input')?.value).toBe('');
      await run(device, 'map.coordination.subject', { value: 'Cancel me' });
      await run(device, 'map.coordination.option-a', { value: 'One' });
      await run(device, 'map.coordination.option-b', { value: 'Two' });
      await run(device, 'map.coordination.create.submit');
      await world.waitFor(device, (value: MapObservation) => has(value, 'coordination-cancel'), 'second actual request detail');
      const cancellable = world.backend.tables.coordination_requests.find((row: { subject: string }) => row.subject === 'Cancel me');
      device.online = false;
      await run(device, 'map.coordination.cancel');
      await world.settle();
      expect(cancellable.status).toBe('open');
      expect(has(await device.observe(), 'coordination-detail')).toBe(true);
      device.online = true;
      await run(device, 'map.coordination.cancel');
      await world.waitFor(device, (value: MapObservation) => !has(value, 'coordination-detail'), 'successful cancel leaves detail');
      expect(cancellable.status).toBe('cancelled');
    } finally { await world.close(); }
  });

  it('MAP-NAV-01 starts with fresh GPS while its location upload ACK is delayed', async () => {
    const world = new World();
    try {
      const device = await map(world);
      world.hold('sync_group', { deviceId: 'map', phase: 'delivery',
        matches: (operation: { args: { p_location_events: unknown[] } }) => operation.args.p_location_events.length > 0 });
      await startTrip(world, device);
      const active = await world.waitFor(device, (value: MapObservation) =>
        value.durable.operations.some(row => row.operationType === 'start_gathering')
          && field(value, `gather-nav-${DESTINATION}`)?.label === '結束導航',
      'fresh Start is durable and actionable before location upload ACK');
      expect(active.external.alertDetails).toEqual([]);
      expect(world.held.some((item: { operation: { name: string; args: { p_location_events: unknown[] } } }) =>
        item.operation.name === 'sync_group' && item.operation.args.p_location_events.length > 0)).toBe(true);
      expect(active.durable.locations.length).toBeGreaterThan(0);
      await world.release('sync_group');
      await world.waitFor(device, () => [...world.backend.sessions.values()].some((session: { status: string }) =>
        session.status === 'active'), 'server Start converges after shared ACK');
    } finally {
      await world.release('sync_group');
      await world.close();
    }
  });

  it.each(['leader', 'member', 'subgroup-leader'])('MAP-NAV-01 MAP-GATHER-07 active card omits manual arrival and undo for %s', async role => {
    const world = new World();
    try {
      const subgroup = role === 'subgroup-leader';
      if (subgroup) {
        const subgroupId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
        world.backend.tables.subgroups.push({ id: subgroupId, group_id: GROUP_ID, name: 'Peer subgroup', mode: 'led', leader_id: PEER, parent_subgroup_id: null });
        world.backend.memberships.find((row: { user_id: string }) => row.user_id === PEER).subgroup_id = subgroupId;
        world.backend.itinerary[0].subgroup_id = subgroupId;
      }
      const leader = await map(world, subgroup ? PEER : LEADER, 'leader');
      await startTrip(world, leader);
      await world.waitFor(leader, () => [...world.backend.sessions.values()].some((session: { status: string }) => session.status === 'active'), 'scoped leader Start');
      const device = role === 'member' ? await map(world, PEER, 'member') : leader;
      const active = await device.observe();
      expect(active.presentation.hosts.filter((host: Host) => host.testId?.startsWith('gather-arrival-'))).toEqual([]);
      if (role === 'member') {
        expect(field(active, `gather-nav-${DESTINATION}`)?.label).toBe('前往中');
        expect(has(active, `gather-complete-${DESTINATION}`)).toBe(false);
      } else {
        expect(field(active, `gather-nav-${DESTINATION}`)?.label).toBe('結束導航');
        expect(field(active, `gather-complete-${DESTINATION}`)?.label).toBe('完成行程');
        expect(active.presentation.hosts.filter((host: Host) => host.testId === `gather-complete-${DESTINATION}`)).toHaveLength(1);
      }
      expect(world.backend.tables.destination_arrivals).toEqual([]);
      expect(world.backend.itinerary[0].closed_at).toBeNull();
      if (role === 'member') {
        await world.advance(1000);
        await device.input({ kind: 'gps', latitude: 25.04, longitude: 121.53, accuracy: 5, timestamp: world.now });
        const arrived = await world.waitFor(device, (value: MapObservation) => value.presentation.hosts.some(host => host.label?.endsWith('1/2')), 'member automatic arrival reflected');
        expect(field(arrived, `gather-nav-${DESTINATION}`)?.label).toBe('前往中');
        expect(field(arrived, `gather-nav-${DESTINATION}`)?.disabled).toBe(true);
        expect(has(arrived, `gather-complete-${DESTINATION}`)).toBe(false);
        expect(arrived.presentation.hosts.filter((host: Host) => host.testId?.startsWith('gather-arrival-'))).toEqual([]);
        expect(world.backend.itinerary[0].closed_at).toBeNull();
      }
    } finally { await world.close(); }
  });

  it('MAP-NAV-02 MAP-NAV-05 actual held Start then End keeps terminal intent authoritative across ACK and restart', async () => {
    const world = new World();
    try {
      const device = await map(world);
      world.hold('sync_group', { phase: 'delivery', matches: (operation: { args: { p_core_operations: unknown[] } }) => operation.args.p_core_operations.length > 0 });
      await startTrip(world, device);
      await world.waitFor(device, (value: MapObservation) => value.durable.operations.length === 1, 'durable Start before ACK');
      await run(device, 'map.journey.command', { destinationId: DESTINATION });
      const ended = await world.waitFor(device, (value: MapObservation) => value.durable.operations.length === 2, 'durable End follows Start');
      expect(ended.durable.operations.map((row: { operationType: string }) => row.operationType)).toEqual(['start_gathering', 'end_gathering']);
      expect(ended.durable.operations[1].dependencyIds).toContain(ended.durable.operations[0].id);
      expect(field(ended, `gather-nav-${DESTINATION}`)?.label).toBe('開始');
      await world.release('sync_group');
      await world.advance(300);
      await world.waitFor(device, (value: MapObservation) => value.durable.operations.length === 0, 'terminal intents accepted');
      expect([...world.backend.sessions.values()]).toEqual([expect.objectContaining({ status: 'cancelled' })]);
      await device.restart();
      await world.waitFor(device, (value: MapObservation) => has(value, `gather-card-${DESTINATION}`), 'Map restarted');
      await run(device, 'map.card.toggle', { destinationId: DESTINATION });
      expect(field(await device.observe(), `gather-nav-${DESTINATION}`)?.label).toBe('開始');
      expect(has(await device.observe(), `gather-arrival-${DESTINATION}`)).toBe(false);
    } finally { await world.close(); }
  });

  it('MAP-ROUTE-04 MAP-NAV-02 actual switch confirmation preserves old session on cancel and promotes the accepted target within its day', async () => {
    const world = new World();
    const secondId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    try {
      world.backend.itinerary.push({ ...world.backend.itinerary[0], id: secondId, title: 'Second stop', position: 1, latitude: 25.06, longitude: 121.54 });
      const device = await map(world);
      await startTrip(world, device);
      await world.settle();
      const cameraStart = (await device.observe()).presentation.receipts.length;
      const cameraCalls = (value: MapObservation) => value.presentation.receipts.slice(cameraStart).filter(receipt => receipt.host === 'MapView');
      await run(device, 'map.carousel.begin');
      await run(device, 'map.carousel.end', { x: 390 });
      await run(device, 'map.card.toggle', { destinationId: secondId });
      expect(cameraCalls(await device.observe())).toEqual([]);
      await world.advance(139);
      expect(cameraCalls(await device.observe())).toEqual([]);
      await world.advance(1);
      const selectedCamera = cameraCalls(await device.observe());
      expect(selectedCamera).toEqual([expect.objectContaining({
        method: 'setCamera',
        value: expect.objectContaining({ center: { latitude: expect.any(Number), longitude: 121.54 }, pitch: 30 }),
      })]);
      await run(device, 'map.carousel.end', { x: 0 });
      await world.advance(140);
      expect(cameraCalls(await device.observe())).toEqual(selectedCamera);
      await run(device, 'map.journey.command', { destinationId: secondId });
      await device.input({ kind: 'alert', index: 0 });
      expect([...world.backend.sessions.values()].find((row: { status: string }) => row.status === 'active').destination_id).toBe(DESTINATION);
      await run(device, 'map.journey.command', { destinationId: secondId });
      await device.input({ kind: 'alert', index: 1 });
      await world.waitFor(device, () => [...world.backend.sessions.values()].some((row: { status: string; destination_id: string }) => row.status === 'active' && row.destination_id === secondId), 'accepted switch target');
      expect([...world.backend.sessions.values()].find((row: { status: string }) => row.status === 'active').destination_id).toBe(secondId);
      expect(world.backend.itinerary.find((row: { id: string }) => row.id === secondId).position).toBeLessThan(world.backend.itinerary.find((row: { id: string }) => row.id === DESTINATION).position);
      expect(world.backend.itinerary.every((row: { closed_at: string | null }) => row.closed_at === null)).toBe(true);
    } finally { await world.close(); }
  });

  it('MAP-ARRIVAL-02 MAP-ARRIVAL-05 actual GPS arrival ignores poor fixes and projects one durable automatic receipt without manual controls', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await startTrip(world, device);
      await world.settle();
      const session = [...world.backend.sessions.values()][0];
      const sample = async (latitude: number, accuracy: number) => {
        await world.advance(1000);
        await device.input({ kind: 'gps', latitude, longitude: 121.53, accuracy, timestamp: world.now });
        await world.settle();
      };
      await sample(25.04, 200);
      expect(world.backend.tables.destination_arrivals).toEqual([]);
      expect((await device.observe()).durable.operations.filter((row: { operationType: string }) => row.operationType === 'record_arrival')).toEqual([]);
      world.hold('sync_group', { deviceId: 'map', phase: 'execution', matches: (operation: { args: { p_core_operations: unknown[] } }) => operation.args.p_core_operations.length > 0 });
      await sample(25.04, 5);
      const pending = await world.waitFor(device, (value: MapObservation) => value.durable.operations.some(row => row.operationType === 'record_arrival') && value.presentation.hosts.some(host => host.label?.endsWith('1/2')), 'automatic arrival projects count before ACK');
      expect(pending.durable.operations.find((row: { operationType: string }) => row.operationType === 'record_arrival')?.payload).toMatchObject({ actorId: LEADER, source: 'automatic', navigationSessionId: session.id, arrivedAt: new Date(world.now).toISOString() });
      expect(world.backend.tables.destination_arrivals).toEqual([]);
      expect(pending.presentation.hosts.filter((host: Host) => host.testId?.startsWith('gather-arrival-'))).toEqual([]);
      expect(field(pending, `gather-nav-${DESTINATION}`)?.label).toBe('結束導航');
      expect(field(pending, `gather-complete-${DESTINATION}`)?.label).toBe('完成行程');
      await world.release('sync_group');
      await world.waitFor(device, (value: MapObservation) => value.durable.operations.length === 0 && world.backend.tables.destination_arrivals.length === 1, 'automatic arrival accepted');
      const arrival = { ...world.backend.tables.destination_arrivals[0] };
      expect(arrival).toMatchObject({ user_id: LEADER, navigation_session_id: session.id, source: 'automatic' });
      expect(world.backend.itinerary[0].closed_at).toBeNull();
      await sample(25.04, 5);
      await sample(25.05, 5);
      await sample(25.04, 5);
      expect(world.backend.tables.destination_arrivals).toEqual([arrival]);
      expect((await device.observe()).presentation.hosts.filter((host: Host) => host.testId?.startsWith('gather-arrival-'))).toEqual([]);
    } finally { await world.close(); }
  });

  it('MAP-ARRIVAL-01 MAP-ARRIVAL-04 MAP-GATHER-04 MAP-GATHER-05 automatic arrivals and all-arrived completion preserve session audit', async () => {
    const world = new World();
    try {
      world.backend.itinerary.push({ ...world.backend.itinerary[0], id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', title: 'Next open stop', position: 1, latitude: 25.05 });
      const device = await map(world);
      await startTrip(world, device);
      await world.settle();
      const session = [...world.backend.sessions.values()][0];
      await world.advance(1000);
      await device.input({ kind: 'gps', latitude: 25.04, longitude: 121.53, accuracy: 5, timestamp: world.now });
      const arrived = await world.waitFor(device, (value: MapObservation) => value.presentation.hosts.some(host => host.label?.endsWith('1/2')) && world.backend.tables.destination_arrivals.length === 1, 'automatic personal arrival reflected');
      expect(world.backend.tables.destination_arrivals[0]).toMatchObject({ user_id: LEADER, navigation_session_id: session.id, arrived_at: new Date(world.now).toISOString(), source: 'automatic' });
      expect(field(arrived, `gather-nav-${DESTINATION}`)?.label).toBe('結束導航');
      expect(field(arrived, `gather-complete-${DESTINATION}`)?.label).toBe('完成行程');
      expect(arrived.presentation.hosts.filter((host: Host) => host.testId?.startsWith('gather-arrival-'))).toEqual([]);
      expect(world.backend.itinerary[0].closed_at).toBeNull();
      const peer = await map(world, PEER, 'peer');
      expect(has(await peer.observe(), `gather-complete-${DESTINATION}`)).toBe(false);
      expect((await peer.observe()).presentation.hosts.filter((host: Host) => host.testId?.startsWith('gather-arrival-'))).toEqual([]);
      await world.advance(1000);
      await peer.input({ kind: 'gps', latitude: 25.04, longitude: 121.53, accuracy: 5, timestamp: world.now });
      await world.waitFor(peer, () => world.backend.tables.destination_arrivals.some((row: { user_id: string }) => row.user_id === PEER), 'last roster member automatic arrival accepted');
      expect(world.backend.tables.destination_arrivals.find((row: { user_id: string }) => row.user_id === PEER)).toMatchObject({ navigation_session_id: session.id, source: 'automatic' });
      await world.advance(2500);
      await world.waitFor(device, (value: MapObservation) => !!value.durable.snapshot.destinations.find(row => row.id === DESTINATION)?.closedAt, 'all-arrived completion local history');
      expect(world.backend.itinerary[0]).toMatchObject({ closed_by_session_id: session.id });
      expect(session.status).toBe('completed');
      const nextStopPrompt = await world.waitFor(device, (value: MapObservation) => value.external.alertDetails.length > 0, 'next stop departure-time prompt');
      expect(nextStopPrompt.external.alertDetails).toEqual([{ title: '幾點從「Meeting point」出發往「Next open stop」？', message: undefined, buttons: ['+30 分', '+60 分', '不設定'] }]);
      await device.input({ kind: 'alert', index: 2 });
      expect(world.backend.itinerary[1].meet_at ?? null).toBeNull();
      expect(has(await device.observe(), `gather-card-${DESTINATION}`)).toBe(true);
      await world.advance(3200);
      expect(has(await device.observe(), `gather-card-${DESTINATION}`)).toBe(true);
      await world.advance(440);
      expect(has(await device.observe(), `gather-card-${DESTINATION}`)).toBe(false);
      await expand(world, device);
      await run(device, 'map.tab', { index: 1 });
      await run(device, 'map.arrival.manage');
      await device.input({ kind: 'animation', finished: true });
      await run(device, 'map.arrival.correct', { destinationId: DESTINATION, userId: PEER });
      await device.input({ kind: 'alert', index: 0 });
      expect(world.backend.tables.destination_arrivals.some((row: { user_id: string }) => row.user_id === PEER)).toBe(true);
      await run(device, 'map.arrival.correct', { destinationId: DESTINATION, userId: PEER });
      await device.input({ kind: 'alert', index: 1 });
      await world.settle();
      expect(world.backend.tables.destination_arrivals.some((row: { user_id: string }) => row.user_id === PEER)).toBe(false);
      await run(device, 'map.arrival.correct', { destinationId: DESTINATION, userId: PEER });
      await device.input({ kind: 'alert', index: 1 });
      await world.settle();
      expect(world.backend.tables.destination_arrivals.find((row: { user_id: string }) => row.user_id === PEER)).toMatchObject({ arrived_at: null, navigation_session_id: session.id });
      const corrections = world.backend.trace.filter((call: { name: string }) => call.name === 'sync_group')
        .flatMap((call: { args: { p_core_operations: { operation_type: string; payload: unknown }[] } }) => call.args.p_core_operations)
        .filter((operation: { operation_type: string }) => operation.operation_type === 'leader_correct_arrival');
      expect(corrections).toHaveLength(2);
      expect(corrections[1].payload).toMatchObject({ actorId: LEADER, targetUserId: PEER, sessionId: session.id, arrivedAt: null, source: 'leader_correction' });
    } finally { await world.close(); }
  });

  it('MAP-HISTORY-01 MAP-HISTORY-02 actual history cancel retains a waypoint and confirmed deletion reloads the real list', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await run(device, 'map.service.history.record', { args: [GROUP_ID, 'Historic gate', { latitude: 25.04, longitude: 121.53 }] });
      const rows = await run(device, 'map.service.history.list', { args: [GROUP_ID] });
      const historyId = rows.find((row: { name: string }) => row.name === 'Historic gate').id;
      await expand(world, device);
      await run(device, 'map.tab', { index: 1 });
      await run(device, 'map.history.open');
      await device.input({ kind: 'animation', finished: true });
      await world.waitFor(device, (value: MapObservation) => has(value, `history-delete-${historyId}`), 'real history waypoint row');
      await run(device, 'map.history.delete', { historyId });
      await device.input({ kind: 'alert', index: 0 });
      expect(await run(device, 'map.service.history.list', { args: [GROUP_ID] })).toHaveLength(1);
      await run(device, 'map.history.delete', { historyId });
      await device.input({ kind: 'alert', index: 1 });
      await world.waitFor(device, (value: MapObservation) => !has(value, `history-delete-${historyId}`), 'deleted waypoint reload');
      expect(await run(device, 'map.service.history.list', { args: [GROUP_ID] })).toEqual([]);
    } finally { await world.close(); }
  });

  it('MAP-MEET-01 MAP-MEET-02 actual card clock preserves its three-argument remote update path for save and clear', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await run(device, 'map.meet.open', { destinationId: DESTINATION });
      await run(device, 'map.meet.shortcut', { minutes: 30 });
      await run(device, 'map.meet.threshold', { minutes: 5 });
      await run(device, 'map.meet.save');
      await world.settle();
      expect(world.backend.itinerary[0].meet_at).toBeTruthy();
      expect(world.backend.itinerary[0].meet_red_minutes).toBe(5);
      expect(world.backend.trace.some((call: { name: string; steps: unknown[][] }) => call.name === 'itinerary_items' && call.steps.some(step => step[0] === 'update'))).toBe(true);
      expect(world.backend.trace.filter((call: { name: string }) => call.name === 'sync_group')
        .flatMap((call: { args: { p_core_operations: unknown[] } }) => call.args.p_core_operations)).toEqual([]);
      await run(device, 'map.meet.open', { destinationId: DESTINATION });
      await run(device, 'map.meet.clear');
      await world.settle();
      expect(world.backend.itinerary[0].meet_at).toBeNull();
    } finally { await world.close(); }
  });
});
