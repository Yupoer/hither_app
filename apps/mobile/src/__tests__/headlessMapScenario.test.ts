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

  it('shows the scoped gathering roster before anyone starts navigation', async () => {
    const world = new World();
    try {
      const device = await map(world);
      const observation = await device.observe();
      const count = field(observation, `gather-card-members-${DESTINATION}`);
      const memberCount = world.backend.memberships.filter((row: { group_id: string }) => row.group_id === GROUP_ID).length;
      expect(memberCount).toBeGreaterThan(0);
      expect(count?.label).toMatch(new RegExp(` ${memberCount}$`));
      expect(count?.disabled).toBe(true);
      expect(observation.durable.operations.filter((operation: { operationType: string }) => operation.operationType === 'leader_gathering_start')).toEqual([]);
    } finally { await world.close(); }
  });

  it('Q05 runs real coordinate validation, normalized submission and reopen initialization', async () => {
    const world = new World();
    try {
      const device = await world.device({ id: 'coordinates', userId: LEADER, platform,
        screen: { name: 'CoordinateDestinationSheet', props: { visible: true } } });
      await world.waitFor(device, (value: MapObservation) => has(value, 'coordinate-submit'), 'real coordinate form');
      await run(device, 'map.coordinates.submit');
      expect((await device.observe()).presentation.receipts.filter((receipt: { method: string }) => receipt.method === 'onSubmit')).toEqual([]);
      await run(device, 'map.coordinates.title', { value: '  Library  ' });
      await run(device, 'map.coordinates.latitude', { value: '91' });
      await run(device, 'map.coordinates.longitude', { value: '121.55' });
      await run(device, 'map.coordinates.submit');
      expect((await device.observe()).presentation.receipts.filter((receipt: { method: string }) => receipt.method === 'onSubmit')).toEqual([]);
      await run(device, 'map.coordinates.latitude', { value: '25.03' });
      await run(device, 'map.coordinates.submit');
      const submitted = (await device.observe()).presentation.receipts.filter((receipt: { method: string }) => receipt.method === 'onSubmit');
      expect(submitted).toHaveLength(1);
      expect(submitted[0].args[0]).toEqual({ title: 'Library', coordinates: { latitude: 25.03, longitude: 121.55 } });
      expect((await device.observe()).presentation.receipts.filter((receipt: { method: string }) => receipt.method === 'onClose')).toHaveLength(1);
      await device.host.mount({ name: 'CoordinateDestinationSheet', props: { visible: false } });
      await device.host.mount({ name: 'CoordinateDestinationSheet', props: { visible: true, initialCoordinates: { latitude: 24.1, longitude: 120.2 } } });
      const reopened = await device.observe();
      expect(field(reopened, 'coordinate-name')?.value).toBe('');
      expect(field(reopened, 'coordinate-latitude')?.value).toBe('24.1');
      expect(field(reopened, 'coordinate-longitude')?.value).toBe('120.2');
      await run(device, 'map.coordinates.cancel');
      expect((await device.observe()).presentation.receipts.filter((receipt: { method: string }) => receipt.method === 'onSubmit')).toHaveLength(1);
    } finally { await world.close(); }
  });

  it('MAP-DEST-02 MAP-DEST-03 MAP-DEST-04 cancel writes nothing and real confirmation durably adds one trimmed pool stop before ACK', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await drop(device, 'Canceled');
      await run(device, 'map.place.center');
      await run(device, 'map.place.cancel');
      expect((await device.observe()).durable.snapshot.destinations).toHaveLength(1);
      expect(world.backend.trace.filter((call: { name: string }) => call.name === 'sync_group')
        .flatMap((call: { args: { p_core_operations: unknown[] } }) => call.args.p_core_operations)).toEqual([]);
      world.hold('sync_group', { matches: (operation: { args: { p_core_operations: unknown[] } }) => operation.args.p_core_operations.length > 0 });
      await drop(device, '  Local pool stop  ');
      await run(device, 'map.place.pool');
      const local = await world.waitFor(device, (value: MapObservation) => value.durable.operations.some(row => row.operationType === 'add_destination') && value.durable.snapshot.destinations.some(row => row.title === 'Local pool stop'), 'real Map durable add');
      expect(local.durable.snapshot.destinations.find((row: { title: string }) => row.title === 'Local pool stop')).toMatchObject({ day: null });
      expect(has(local, 'confirm-place-name')).toBe(false);
      expect(world.backend.itinerary).toHaveLength(1);
      await world.release('sync_group');
      expect(world.backend.itinerary.filter((row: { title: string }) => row.title === 'Local pool stop')).toHaveLength(1);
      expect((await device.observe()).durable.operations).toEqual([]);
      const addedId = world.backend.itinerary.find((row: { title: string }) => row.title === 'Local pool stop').id;
      await route(world, device);
      expect(await run(device, 'map.route.swipe.open', { destinationId: addedId })).toMatchObject({ invoked: true });
      await run(device, 'map.route.delete', { destinationId: addedId });
      await device.input({ kind: 'alert', index: 0 });
      expect(world.backend.itinerary.some((row: { id: string }) => row.id === addedId)).toBe(true);
      await run(device, 'map.route.swipe.open', { destinationId: addedId });
      await run(device, 'map.route.delete', { destinationId: addedId });
      await device.input({ kind: 'alert', index: 1 });
      await world.waitFor(device, (value: MapObservation) => !value.durable.snapshot.destinations.some(row => row.id === addedId), 'confirmed single-row deletion');
      expect(world.backend.itinerary).toHaveLength(1);
    } finally { await world.close(); }
  });

  it('MAP-DEST-05 a follower confirm persists a suggestion and never directly adds an itinerary point', async () => {
    const world = new World();
    try {
      const device = await map(world, PEER);
      await drop(device, 'Member suggestion');
      await run(device, 'map.place.pool');
      await world.settle();
      expect(world.backend.itinerary).toHaveLength(1);
      expect(world.backend.tables.gather_point_requests).toHaveLength(1);
      expect(world.backend.tables.gather_point_requests[0]).toMatchObject({ requester_id: PEER, status: 'pending' });
      expect(world.backend.tables.gather_point_requests[0].items[0].title).toBe('Member suggestion');
    } finally { await world.close(); }
  });

  it('MAP-ROUTE-02 MAP-ROUTE-03 the actual move-to-day control builds and persists reorder while leaving closed history untouched', async () => {
    const world = new World();
    try {
      world.backend.groups.get(GROUP_ID).trip_days = 2;
      world.backend.itinerary.push({ id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', group_id: GROUP_ID, title: 'History', latitude: 25.01, longitude: 121.51,
        position: 8, day: 1, kind: 'destination', closed_at: new Date(world.now - 60000).toISOString() });
      const device = await map(world);
      await route(world, device);
      await run(device, 'map.route.move.open', { destinationId: DESTINATION });
      await run(device, 'map.route.move.day', { day: 2 });
      await world.settle();
      expect((await device.observe()).durable.snapshot.destinations.find((row: { id: string }) => row.id === DESTINATION).day).toBe(2);
      expect(world.backend.itinerary.find((row: { id: string }) => row.id === DESTINATION).day).toBe(2);
      expect(world.backend.itinerary.find((row: { title: string }) => row.title === 'History')).toMatchObject({ position: 8, day: 1 });
    } finally { await world.close(); }
  });

  it('MAP-STAY-02 MAP-ROUTE-05 actual stay selection removes its source stop only when the route draft flushes', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await route(world, device);
      await run(device, 'map.route.stay.set', { day: 1 });
      await run(device, 'map.route.stay.cancel', { day: 1 });
      expect(has(await device.observe(), `route-select-stay-${DESTINATION}`)).toBe(false);
      await run(device, 'map.route.stay.set', { day: 1 });
      await run(device, 'map.route.stay.select', { destinationId: DESTINATION });
      await run(device, 'map.route.stay.set', { day: 1 });
      expect(world.backend.itinerary.some((row: { id: string }) => row.id === DESTINATION)).toBe(true);
      expect(world.backend.tables.daily_accommodations).toEqual([]);
      await done(world, device);
      const saved = await device.observe();
      expect(saved.durable.snapshot.destinations.some((row: { id: string }) => row.id === DESTINATION)).toBe(false);
      expect(saved.durable.snapshot.dailyAccommodations).toHaveLength(1);
      expect(saved.durable.snapshot.dailyAccommodations[0]).toMatchObject({ title: 'Meeting point', sourceDestinationId: null });
      expect(world.backend.tables.daily_accommodations[0].source_destination_id).toBeNull();
      expect(world.backend.itinerary.some((row: { id: string }) => row.id === DESTINATION)).toBe(false);
    } finally { await world.close(); }
  });

  it('MAP-ROUTE-01 actual subgroup editor captures its own lane and never reorders the main itinerary', async () => {
    const world = new World();
    const subgroupId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const mainId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
    try {
      world.backend.groups.get(GROUP_ID).trip_days = 2;
      world.backend.tables.subgroups.push({ id: subgroupId, group_id: GROUP_ID, name: 'Side route', leader_id: PEER, created_at: new Date(world.now).toISOString() });
      world.backend.memberships.find((row: { user_id: string }) => row.user_id === PEER).subgroup_id = subgroupId;
      world.backend.itinerary[0].subgroup_id = subgroupId;
      world.backend.itinerary.push({ ...world.backend.itinerary[0], id: mainId, subgroup_id: null, title: 'Main stop' });
      const device = await map(world, PEER);
      await expand(world, device);
      await run(device, 'map.tab', { index: 1 });
      expect(has(await device.observe(), 'map-edit-itinerary')).toBe(false);
      await run(device, 'map.route.open-subgroup');
      await device.input({ kind: 'animation', finished: true });
      await run(device, 'map.route.move.open', { destinationId: DESTINATION });
      await run(device, 'map.route.move.day', { day: 2 });
      await world.settle();
      expect(world.backend.itinerary.find((row: { id: string }) => row.id === DESTINATION)).toMatchObject({ day: 2, subgroup_id: subgroupId });
      expect(world.backend.itinerary.find((row: { id: string }) => row.id === mainId)).toMatchObject({ day: 1, position: 0, subgroup_id: null });
      expect((await device.observe()).durable.snapshot.destinations.find((row: { id: string }) => row.id === mainId).day).toBe(1);
    } finally { await world.close(); }
  });

  it('MAP-DEST-10 F02 F04 the actual star normalizes identity and toggles the same owner favorite', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await drop(device, '  Library   entrance  ');
      await run(device, 'map.place.favorite');
      await world.settle();
      expect(world.backend.tables.account_favorite_places).toHaveLength(1);
      expect(world.backend.tables.account_favorite_places[0]).toMatchObject({ user_id: LEADER, title: 'Library entrance', title_norm: 'library entrance' });
      await run(device, 'map.place.favorite');
      await world.settle();
      expect(world.backend.tables.account_favorite_places).toEqual([]);
      expect(world.backend.itinerary).toHaveLength(1);
    } finally { await world.close(); }
  });

  it('MAP-DEST-01 MAP-DEST-14 actual search stages an editor confirmation and materializes a provider stop only on first-stop submit', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await device.input({ kind: 'mapsConfigure', patch: { searchResults: [{ id: 'station', providerPlaceId: 'mapkit:station', name: 'Provider station', coordinates: { latitude: 25.03, longitude: 121.55 } }] } });
      await run(device, 'map.search.open');
      await device.input({ kind: 'animation', finished: true });
      await run(device, 'map.search.query', { value: ' Station ' });
      await world.advance(450);
      const resultKey = JSON.stringify(['station', 25.03, 121.55]);
      await world.waitFor(device, (value: MapObservation) => has(value, `place-search-result-${resultKey}`), 'Map-owned search result');
      await run(device, 'map.search.pick', { resultKey });
      await world.advance(0);
      await device.input({ kind: 'animation', finished: true });
      expect(field(await device.observe(), 'confirm-place-name')?.value).toBe('Provider station');
      expect(world.backend.itinerary).toHaveLength(1);
      await run(device, 'map.place.first-stop');
      await world.settle();
      expect(world.backend.itinerary.find((row: { title: string }) => row.title === 'Provider station')).toMatchObject({ provider_place_id: 'mapkit:station', day: 1 });
      expect(world.backend.itinerary.find((row: { title: string }) => row.title === 'Provider station').position).toBeLessThan(world.backend.itinerary.find((row: { id: string }) => row.id === DESTINATION).position);
      expect(has(await device.observe(), 'confirm-place-name')).toBe(false);
    } finally { await world.close(); }
  });

  it('MAP-DEST-11 MAP-DEST-12 MAP-STAY-03 MAP-ROUTE-06 actual favorite and quick hotel remain drafts until Done and retry restores failed favorite deletion', async () => {
    const world = new World();
    try {
      world.backend.tables.daily_accommodations.push({ id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', group_id: GROUP_ID,
        stay_date: '2026-10-22', title: 'Night stay', latitude: 25.03, longitude: 121.55, source_destination_id: null });
      const device = await map(world);
      await drop(device, 'Favorite stop');
      await run(device, 'map.place.favorite');
      await world.settle();
      const favoriteId = world.backend.tables.account_favorite_places[0].id;
      await run(device, 'map.place.cancel');
      await route(world, device);
      await run(device, 'map.route.favorites');
      device.online = false;
      await run(device, 'map.route.favorite.delete', { favoriteId });
      await world.waitFor(device, (value: MapObservation) => has(value, `route-favorite-${favoriteId}`), 'failed favorite deletion restored');
      expect(world.backend.tables.account_favorite_places).toHaveLength(1);
      device.online = true;
      await run(device, 'map.route.favorite.pick', { favoriteId });
      await device.input({ kind: 'animation', finished: true });
      await run(device, 'map.route.stay.quick-add', { day: 1 });
      expect(world.backend.itinerary).toHaveLength(1);
      await done(world, device);
      expect(world.backend.itinerary.filter((row: { title: string }) => row.title === 'Favorite stop')).toEqual([expect.objectContaining({ day: null })]);
      expect(world.backend.itinerary.filter((row: { kind: string }) => row.kind === 'accommodation')).toEqual([expect.objectContaining({ title: 'Night stay', day: 1, stay_anchor: false, latitude: 25.03, longitude: 121.55 })]);
      await route(world, device);
      await run(device, 'map.route.stay.remove', { day: 1 });
      expect(world.backend.tables.daily_accommodations).toHaveLength(1);
      await done(world, device);
      expect(world.backend.tables.daily_accommodations).toEqual([]);
      expect(world.backend.itinerary.some((row: { kind: string }) => row.kind === 'accommodation')).toBe(true);
      expect((await device.observe()).durable.operations).toEqual([]);
    } finally { await world.close(); }
  });

  it('MAP-NAV-01 MAP-NAV-03 actual Start then End pauses the shared session without completing the itinerary stop', async () => {
    const world = new World();
    try {
      const device = await map(world);
      expect(field(await device.observe(), `gather-nav-${DESTINATION}`)?.label).toBe('開始');
      expect(has(await device.observe(), `gather-complete-${DESTINATION}`)).toBe(false);
      await startTrip(world, device);
      const active = await world.waitFor(device, (value: MapObservation) => [...world.backend.sessions.values()].some((session: { status: string }) => session.status === 'active') && has(value, `gather-complete-${DESTINATION}`), 'actual shared Start exposes End and Complete journey');
      expect(field(active, `gather-nav-${DESTINATION}`)?.label).toBe('結束導航');
      expect(field(active, `gather-complete-${DESTINATION}`)?.label).toBe('完成行程');
        expect(active.presentation.hosts.filter((host: Host) => host.testId === `gather-complete-${DESTINATION}`)).toHaveLength(1);
      expect(active.presentation.hosts.filter((host: Host) => host.testId?.startsWith('gather-arrival-'))).toEqual([]);
      expect(world.backend.itinerary[0].closed_at).toBeNull();
      expect(field(await device.observe(), `gather-nav-${DESTINATION}`)?.disabled).toBe(false);
      await run(device, 'map.journey.command', { destinationId: DESTINATION });
      await world.waitFor(device, () => [...world.backend.sessions.values()].every((session: { status: string }) => session.status !== 'active'), 'actual shared End');
      expect([...world.backend.sessions.values()]).toEqual([expect.objectContaining({ status: 'cancelled' })]);
      expect((await device.observe()).durable.snapshot.destinations.find((row: { id: string }) => row.id === DESTINATION).closedAt).toBeFalsy();
      expect(world.backend.itinerary[0].closed_at).toBeNull();
      expect(has(await device.observe(), `gather-arrival-${DESTINATION}`)).toBe(false);
      expect(has(await device.observe(), `gather-complete-${DESTINATION}`)).toBe(false);
      expect(field(await device.observe(), `gather-nav-${DESTINATION}`)?.label).toBe('開始');
    } finally { await world.close(); }
  });

});
