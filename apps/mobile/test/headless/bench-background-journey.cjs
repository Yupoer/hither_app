const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { World } = require('./world.cjs');
const { GROUP_ID, LEADER, PEER, DESTINATION } = require('./backend.cjs');

const MINUTE = 60_000;
const BACKGROUND_MINUTES = 60;
const STATIONARY_MINUTES = [25, 35];
const WALK_METERS_PER_MINUTE = 84;
const RESUME_WINDOW_MS = 10_000;
const RESUME_STEP_MS = 200;
const RADIO_WINDOW_MS = 30_000;
const REALTIME_EMPTY_DISCONNECT_MS = 50_000;
const METERS_PER_DEGREE_LATITUDE = 111_320;
const destination = { latitude: 25.04, longitude: 121.53 };
const starts = { leader: { latitude: 24.951, longitude: 121.531 }, member: { latitude: 24.95, longitude: 121.53 } };

const HEARTBEAT_MS = 25_000;
const SILENT_PUSH_TASK = 'hither-background-location-refresh';
const MIGRATIONS = path.resolve(__dirname, '../../../../supabase/migrations');
const PUSH_KINDS = ['alert', 'silent', 'liveActivity'];

const has = (observation, testId) => observation.presentation.hosts.some(host => host.testId === testId);
const increment = (counts, key, by = 1) => { counts[key] = (counts[key] ?? 0) + by; };
const sorted = counts => Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
const inRanges = (ranges, at) => ranges.some(range => at >= range.from && at < range.to);
const durationOf = ranges => ranges.reduce((total, range) => total + range.to - range.from, 0);
const perHour = (value, durationMs) => Math.round(value * 3_600_000 / durationMs * 10) / 10;
const radioWindows = (times, originMs) => new Set(times.map(at => Math.floor((at - originMs) / RADIO_WINDOW_MS))).size;

/** The SDK socket stays connected while a channel is open and for its 50 s empty-channel disconnect delay. */
function socketIntervals(counts, toMs) {
  const intervals = [];
  let start = null;
  let closeAt = null;
  for (const { at, open } of counts) {
    if (closeAt !== null && at >= closeAt) { intervals.push({ from: start, to: closeAt }); start = null; closeAt = null; }
    if (open > 0) { start ??= at; closeAt = null; } else if (start !== null) closeAt = at + REALTIME_EMPTY_DISCONNECT_MS;
  }
  if (start !== null) intervals.push({ from: start, to: closeAt ?? toMs });
  return intervals;
}
function socketHeartbeats(counts, fromMs, toMs) {
  const beats = [];
  for (const { from, to } of socketIntervals(counts, toMs)) {
    for (let at = from + HEARTBEAT_MS; at < Math.min(to, toMs); at += HEARTBEAT_MS) if (at >= fromMs) beats.push(at);
  }
  return beats;
}
const channelLabel = name => name.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>').replace(/:\d+$/, '');

/**
 * Server push model (inferred from the checkout's send-push triggers; the fixture backend runs none).
 * Silent pushes are delivered to the device's real notification task; alert and Live Activity pushes are only counted.
 */
function createPushModel(world, deviceByUser) {
  const backgroundBeatServer = fs.readdirSync(MIGRATIONS).some(name => name.endsWith('_background_beat.sql'));
  const pushes = [];
  const pendingSilent = [];
  const liveRows = new Map();
  const b = world.backend;
  const scopeOf = (groupId, userId) => b.memberships.find(m => m.group_id === groupId && m.user_id === userId)?.subgroup_id ?? null;
  const scopeMembers = (groupId, scope) => b.memberships.filter(m => m.group_id === groupId && !m.solo && (m.subgroup_id ?? null) === scope);
  const send = (kind, userIds, groupId, reason) => {
    for (const userId of new Set(userIds)) {
      const deviceId = deviceByUser[userId];
      if (!deviceId) continue;
      pushes.push({ at: b.now, deviceId, kind, reason });
      if (kind === 'silent') pendingSilent.push({ deviceId, groupId, category: 'navigation_session' });
    }
  };
  const liveActivityRecipients = (groupId, userIds) => b.tables.live_activity_sessions
    .filter(row => row.group_id === groupId && row.push_token && userIds.includes(row.user_id)).map(row => row.user_id);
  const observe = event => {
    const row = event.new ?? {};
    if (event.table === 'live_activity_sessions' && event.eventType === 'UPDATE') {
      const before = liveRows.get(row.id);
      liveRows.set(row.id, structuredClone(row));
      const moved = !before || before.last_progress_bucket !== row.last_progress_bucket
        || Math.abs((row.current_distance_m ?? 0) - (before.current_distance_m ?? 0)) >= 50
        || Math.abs((row.eta_seconds ?? 0) - (before.eta_seconds ?? 0)) >= 60;
      if (moved && !backgroundBeatServer && row.push_token) send('liveActivity', [row.user_id], row.group_id, 'live_activity_progress');
      return;
    }
    if (event.eventType !== 'INSERT' && !(event.table === 'navigation_sessions' || event.table === 'navigation_session_history')) return;
    if (event.table === 'destination_arrivals') {
      const scope = scopeOf(row.group_id, row.user_id);
      const members = scopeMembers(row.group_id, scope);
      send('alert', [row.user_id, ...members.filter(m => m.role === 'leader' && m.user_id !== row.user_id).map(m => m.user_id)], row.group_id, 'arrival');
      send('liveActivity', liveActivityRecipients(row.group_id, members.map(m => m.user_id)), row.group_id, 'arrival');
      if (backgroundBeatServer) send('silent', members.filter(m => m.user_id !== row.user_id).map(m => m.user_id), row.group_id, 'arrival_control');
    } else if (event.table === 'navigation_sessions') {
      const sender = row.started_by;
      const members = scopeMembers(row.group_id, row.scope_subgroup_id ?? null);
      send('silent', members.filter(m => m.user_id !== sender).map(m => m.user_id), row.group_id, 'navigation_session');
      if (event.eventType === 'UPDATE') send('liveActivity', liveActivityRecipients(row.group_id, members.map(m => m.user_id)), row.group_id, 'navigation_session');
    } else if (event.table === 'navigation_session_history' && row.corrected_at && backgroundBeatServer) {
      const session = b.sessions.get(row.navigation_session_id);
      send('silent', scopeMembers(row.group_id, session?.scope_subgroup_id ?? null).map(m => m.user_id), row.group_id, 'arrival_correction');
    } else if (event.table === 'group_alerts') {
      const members = scopeMembers(row.group_id, scopeOf(row.group_id, row.sender_id));
      send('alert', members.map(m => m.user_id), row.group_id, row.kind);
      if (row.kind === 'straggler') send('liveActivity', liveActivityRecipients(row.group_id, members.map(m => m.user_id)), row.group_id, row.kind);
    } else if (event.table === 'subgroup_invites' && backgroundBeatServer) {
      send('alert', [row.invitee_id], row.group_id, 'subgroup_invite');
    } else if (event.table === 'commands' || event.table === 'itinerary_items') {
      const sender = row.sender_id ?? row.created_by;
      send('alert', scopeMembers(row.group_id, scopeOf(row.group_id, sender)).filter(m => m.user_id !== sender).map(m => m.user_id), row.group_id, event.table);
    }
  };
  const emit = b.emit;
  b.emit = event => { observe(event); emit(event); };
  for (const row of b.tables.live_activity_sessions) liveRows.set(row.id, structuredClone(row));
  return {
    backgroundBeatServer, pushes,
    snapshotLiveRows() { for (const row of b.tables.live_activity_sessions) liveRows.set(row.id, structuredClone(row)); },
    async deliver(devices, isBackground) {
      for (const push of pendingSilent.splice(0)) {
        if (!isBackground(push.deviceId)) continue;
        await devices[push.deviceId].input({ kind: 'task', name: SILENT_PUSH_TASK,
          value: { data: { category: push.category, groupId: push.groupId } } });
      }
    },
  };
}

function callKind(operation) {
  if (operation.kind === 'table') {
    const write = operation.steps.some(([method]) => ['insert', 'update', 'upsert', 'delete'].includes(method));
    return `table.${write ? 'write' : 'read'}:${operation.name}`;
  }
  if (operation.kind === 'rpc' && ['sync_group', 'background_beat'].includes(operation.name)) {
    return `rpc:${operation.name}(${operation.args.p_location_events?.length ? 'location' : 'no location'})`;
  }
  return `${operation.kind}:${operation.name}`;
}

/**
 * The App-level Live Activity owner upserts this device's row with its ActivityKit token; the Map screen
 * mounted here does not, so the row is seeded on the first progress write that targets it.
 */
function seedLiveActivityRow(b, operation) {
  const filter = column => operation.steps?.find(([method, key]) => method === 'eq' && key === column)?.[2];
  const target = operation.kind === 'table' && operation.name === 'live_activity_sessions' && operation.steps.some(([method]) => method === 'update')
    ? { userId: filter('user_id'), deviceId: filter('device_id'), groupId: filter('group_id'), destinationId: filter('destination_id') }
    : operation.kind === 'rpc' && operation.name === 'background_beat' && operation.args.p_live_activity
      ? { userId: operation.userId, deviceId: operation.args.p_live_activity.device_id, groupId: operation.args.p_group_id,
        destinationId: operation.args.p_live_activity.destination_id }
      : null;
  if (!target?.deviceId || b.tables.live_activity_sessions.some(row => row.user_id === target.userId && row.device_id === target.deviceId
    && row.group_id === target.groupId)) return;
  b.tables.live_activity_sessions.push({ id: `seeded-${target.userId}`, user_id: target.userId, device_id: target.deviceId,
    activity_id: `activity-${target.userId}`, group_id: target.groupId, destination_id: target.destinationId,
    push_token: `fixture-activity-${target.userId}`, initial_distance_m: 10_000, current_distance_m: 10_000, eta_seconds: null,
    travel_mode: 'walk', last_progress_bucket: 0, updated_at: new Date(b.now).toISOString() });
}

function receiptKind(receipt) {
  return receipt.method === 'maps.proxy' ? `maps.proxy:${receipt.value.action}` : receipt.method;
}

function walkedPosition(start, minute) {
  const [pauseStart, pauseEnd] = STATIONARY_MINUTES;
  const movingMinutes = Math.min(minute, pauseStart) + Math.max(0, minute - pauseEnd);
  return { latitude: start.latitude + movingMinutes * WALK_METERS_PER_MINUTE / METERS_PER_DEGREE_LATITUDE, longitude: start.longitude };
}

async function advanceUntil(world, device, predicate, description, limitMs = 30_000) {
  for (let elapsed = 0; ; elapsed += 1_000) {
    await world.settle();
    const observation = await device.observe();
    if (predicate(observation)) return observation;
    assert(elapsed < limitMs, `Did not observe ${description} within ${limitMs} ms`);
    await world.advance(1_000);
  }
}

function readBackgroundConfig(world, deviceId) {
  const values = JSON.parse(fs.readFileSync(path.join(world.directory, deviceId, 'async.json'), 'utf8'));
  return JSON.parse(values['@hither/background-journey'] ?? 'null');
}

async function runBackgroundJourneyBenchmark({ output, sampleIntervalMs = MINUTE }) {
  assert(MINUTE % sampleIntervalMs === 0, 'sample interval must divide one minute');
  const target = path.resolve(output);
  assert(!fs.existsSync(target), `Refusing existing output ${target}`);
  const world = new World();
  const calls = [];
  const execute = world.execute.bind(world);
  world.execute = (device, operation, requestedAt) => {
    seedLiveActivityRow(world.backend, operation);
    const result = execute(device, operation, requestedAt);
    calls.push({ deviceId: device.spec.id, kind: callKind(operation), at: requestedAt, operation, failed: Boolean(result?.error) });
    return result;
  };
  const devices = {};
  let summary;
  try {
    Object.assign(world.backend.itinerary[0], destination);
    for (const [id, userId] of [['leader', LEADER], ['member', PEER]]) {
      const device = await world.device({ id, userId, platform: 'ios', capabilities: { nativeLocation: true }, sessionNotifications: true,
        screen: { name: 'Map', params: { groupId: GROUP_ID } } });
      devices[id] = device;
      await world.waitFor(device, observation => has(observation, 'home-journey-action'), `${id} mounted Map destination`);
      await device.input({ kind: 'mapsConfigure', patch: { route: { distanceMeters: 10_000, expectedTravelTimeSeconds: 7_200,
        points: [starts[id], destination] } } });
      await device.gps(starts[id].latitude, starts[id].longitude, { accuracy: 5 });
      await world.settle();
    }
    assert.deepEqual(await devices.leader.host.call({ kind: 'press', testId: 'home-journey-action' }), { invoked: true });
    for (const [id, device] of Object.entries(devices)) {
      await advanceUntil(world, device, observation => observation.durable.snapshot.activeGathering.activeDestinationId === DESTINATION
        && observation.durable.snapshot.group.journeyStatus === 'going' && observation.native.location.prepared,
      `${id} sees the shared journey with a prepared iOS location session`);
    }
    for (const [id, device] of Object.entries(devices)) {
      await device.input({ kind: 'appState', value: 'background' });
      await world.waitFor(device, observation => observation.native.location.running, `${id} native background location owner`);
    }
    const configs = Object.fromEntries(Object.keys(devices).map(id => [id, readBackgroundConfig(world, id)]));
    for (const [id, config] of Object.entries(configs)) {
      assert.equal(config?.powerMode, 'journey', `${id} background power mode`);
      assert.equal(config.teamNavigationActive, true, `${id} team navigation active`);
      assert.equal(Boolean(config.highAccuracy), false, `${id} tracking mode is teamNavigation, not navigationMax`);
    }

    const pushModel = createPushModel(world, { [LEADER]: 'leader', [PEER]: 'member' });
    pushModel.snapshotLiveRows();
    const appStates = Object.fromEntries(Object.keys(devices).map(id => [id, 'background']));
    const mark = async () => {
      const observations = {};
      for (const [id, device] of Object.entries(devices)) observations[id] = await device.observe();
      return { calls: calls.length, realtime: world.realtimeTrace.length, now: world.now, observations };
    };
    const measure = (id, from, to, ranges) => {
      const durationMs = durationOf(ranges);
      const deviceCalls = calls.slice(from.calls, to.calls).filter(call => call.deviceId === id && inRanges(ranges, call.at));
      const backend = {};
      for (const call of deviceCalls) increment(backend, call.kind);
      const [before, after] = [from.observations[id].external, to.observations[id].external];
      const received = after.io.realtimeMessages.slice(before.io.realtimeMessages.length).filter(message => inRanges(ranges, message.at));
      const receivedByChannel = {};
      for (const message of received) increment(receivedByChannel, `${channelLabel(message.channel)} ${message.table}`);
      const pushes = pushModel.pushes.filter(push => push.deviceId === id && push.at >= from.now && push.at < to.now && inRanges(ranges, push.at));
      const pushCounts = Object.fromEntries(PUSH_KINDS.map(kind => [kind, pushes.filter(push => push.kind === kind).length]));
      const pushReasons = {};
      for (const push of pushes) increment(pushReasons, `${push.kind}:${push.reason}`);
      const heartbeats = socketHeartbeats(after.io.realtimeChannelCounts, from.now, to.now).filter(at => inRanges(ranges, at));
      const travelEtaRequests = after.io.travelEtaRequests.slice(before.io.travelEtaRequests.length).filter(at => inRanges(ranges, at));
      const traffic = [...deviceCalls.map(call => call.at), ...received.map(message => message.at), ...pushes.map(push => push.at), ...travelEtaRequests];
      const counts = {
        backendCalls: deviceCalls.length,
        exchanges: traffic.length,
        radioWakeWindowsWithoutSocket: radioWindows(traffic, from.now),
        radioWakeWindowsWithSocket: radioWindows([...traffic, ...heartbeats], from.now),
        socketHeartbeats: heartbeats.length,
        realtimeReceived: received.length,
        travelEtaRequests: travelEtaRequests.length,
        pushes: pushes.length,
        ...Object.fromEntries(PUSH_KINDS.map(kind => [`pushes.${kind}`, pushCounts[kind]])),
      };
      return {
        minutes: durationMs / MINUTE,
        perHour: Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, perHour(value, durationMs)])),
        counts,
        backendPerHour: sorted(Object.fromEntries(Object.entries(backend).map(([key, value]) => [key, perHour(value, durationMs)]))),
        backendErrors: deviceCalls.filter(call => call.failed).length,
        realtimeReceivedByChannel: sorted(receivedByChannel),
        pushReasons: sorted(pushReasons),
      };
    };
    const bucket = (from, to, phases = { all: [{ from: from.now, to: to.now }] }) => Object.fromEntries(Object.keys(devices).map(id => {
      const native = {};
      for (const receipt of to.observations[id].native.receipts.slice(from.observations[id].native.receipts.length)) increment(native, receiptKind(receipt));
      const maps = {};
      for (const receipt of to.observations[id].maps.receipts.slice(from.observations[id].maps.receipts.length)) increment(maps, receiptKind(receipt));
      const deviceCalls = calls.slice(from.calls, to.calls).filter(call => call.deviceId === id);
      const [before, after] = [from.observations[id].external, to.observations[id].external];
      const backend = {};
      for (const call of deviceCalls) increment(backend, call.kind);
      return [id, {
        ...Object.fromEntries(Object.entries(phases).map(([phase, ranges]) => [phase, measure(id, from, to, ranges)])),
        backend: sorted(backend),
        openChannelsAtEnd: after.openChannels.map(channel => `${channelLabel(channel.name)} (${channel.tables.join(', ')})`).sort(),
        liveActivity: sorted(Object.fromEntries(Object.entries(native).filter(([key]) => key.startsWith('live.')))),
        nativeOther: sorted(Object.fromEntries(Object.entries(native).filter(([key]) => !key.startsWith('live.')))),
        maps: sorted(maps),
        realtimeSubscribes: after.io.realtimeSubscribes - before.io.realtimeSubscribes,
        realtimeRemovals: after.io.realtimeRemovals - before.io.realtimeRemovals,
        asyncStorageWrites: after.io.storageWrites.async - before.io.storageWrites.async,
        secureStoreWrites: after.io.storageWrites.secure - before.io.storageWrites.secure,
        sqliteWriteStatements: after.io.sqliteWrites - before.io.sqliteWrites,
        locationEventsUploaded: deviceCalls.reduce((total, call) => total + (call.operation.args?.p_location_events?.length ?? 0), 0),
      }];
    }));

    const start = await mark();
    const phaseRanges = { moving: [], stationary: [] };
    const timeline = { leader: [], member: [] };
    for (let tick = 0; tick < BACKGROUND_MINUTES * MINUTE / sampleIntervalMs; tick++) {
      const before = calls.length;
      const minute = tick * sampleIntervalMs / MINUTE;
      const stationary = minute > STATIONARY_MINUTES[0] && minute <= STATIONARY_MINUTES[1];
      phaseRanges[stationary ? 'stationary' : 'moving'].push({ from: world.now, to: world.now + sampleIntervalMs });
      for (const [id, device] of Object.entries(devices)) {
        const coords = walkedPosition(starts[id], minute);
        await device.input({ kind: 'nativeLocation', sample: { timestamp: world.now,
          coords: { ...coords, accuracy: 10, altitude: null, altitudeAccuracy: null, heading: null, speed: stationary ? 0 : 1.4 }, stationary } });
      }
      await world.settle();
      await pushModel.deliver(devices, id => appStates[id] === 'background');
      await world.advance(sampleIntervalMs);
      await pushModel.deliver(devices, id => appStates[id] === 'background');
      for (const id of Object.keys(devices)) {
        timeline[id][Math.floor(minute)] = (timeline[id][Math.floor(minute)] ?? 0) + calls.slice(before).filter(call => call.deviceId === id).length;
      }
    }
    const end = await mark();
    appStates.member = 'active';
    await devices.member.input({ kind: 'appState', value: 'active' });
    await world.settle();
    for (let elapsed = 0; elapsed < RESUME_WINDOW_MS; elapsed += RESUME_STEP_MS) await world.advance(RESUME_STEP_MS);
    const resumed = await mark();
    const background = bucket(start, end, { all: [{ from: start.now, to: end.now }], ...phaseRanges });
    const accepted = [...world.backend.locationEvents.values()].filter(event => event.source === 'background_task'
      && event.capturedAt >= start.now && event.capturedAt < end.now);
    summary = {
      formatVersion: 3,
      command: `node test/headless/bench-background-journey.cjs ${output} ${sampleIntervalMs / 1000}`,
      scenario: { platform: 'ios', screen: 'Map', devices: { leader: LEADER, member: PEER },
        backgroundMinutes: BACKGROUND_MINUTES, sampleIntervalMs, walkMetersPerMinute: WALK_METERS_PER_MINUTE,
        stationaryMinutes: STATIONARY_MINUTES, starts, destination, resumeWindowMs: RESUME_WINDOW_MS, radioWindowMs: RADIO_WINDOW_MS,
        realtimeSocketModel: { heartbeatMs: HEARTBEAT_MS, emptyDisconnectMs: REALTIME_EMPTY_DISCONNECT_MS },
        pushModel: { backgroundBeatServer: pushModel.backgroundBeatServer, source: 'inferred from send-push triggers' },
        trackingMode: 'teamNavigation',
        backgroundConfig: Object.fromEntries(Object.entries(configs).map(([id, config]) => [id,
          { powerMode: config.powerMode, highAccuracy: Boolean(config.highAccuracy), teamNavigationActive: config.teamNavigationActive,
            requiresLeaderCompletion: config.requiresLeaderCompletion, travelMode: config.travelMode,
            nativeStartOptions: start.observations[id].native.receipts.findLast(receipt => receipt.method === 'nativeLocation.start')?.value }])),
        startDistanceM: Math.round((destination.latitude - starts.member.latitude) * METERS_PER_DEGREE_LATITUDE) },
      backgroundHour: background,
      backgroundTimeline: timeline,
      serverAcceptedBackgroundEvents: Object.fromEntries(Object.entries({ leader: LEADER, member: PEER }).map(([id, userId]) =>
        [id, accepted.filter(event => event.actorId === userId).length])),
      foregroundResume: { member: bucket(end, resumed).member },
    };
  } finally {
    await world.close();
  }
  fs.writeFileSync(target, `${JSON.stringify(summary, null, 2)}\n`, { flag: 'wx' });
  return summary;
}

module.exports = { runBackgroundJourneyBenchmark };
if (require.main === module) {
  const [output, sampleSeconds = '60'] = process.argv.slice(2);
  if (!output) {
    console.error('Usage: node test/headless/bench-background-journey.cjs <new-output.json> [sample-seconds=60]');
    process.exitCode = 2;
  } else {
    runBackgroundJourneyBenchmark({ output, sampleIntervalMs: Number(sampleSeconds) * 1000 }).then(summary => console.log(JSON.stringify(summary, null, 2)))
      .catch(error => { console.error(error); process.exitCode = 1; });
  }
}
