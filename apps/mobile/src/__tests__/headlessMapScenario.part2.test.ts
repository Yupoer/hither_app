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

});
