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
const RADIO_WINDOW_MS = 30_000;
const REALTIME_EMPTY_DISCONNECT_MS = 50_000;
const METERS_PER_DEGREE_LATITUDE = 111_320;
const destination = { latitude: 25.04, longitude: 121.53 };
const starts = { leader: { latitude: 24.951, longitude: 121.531 }, member: { latitude: 24.95, longitude: 121.53 } };

const has = (observation, testId) => observation.presentation.hosts.some(host => host.testId === testId);
const increment = (counts, key) => { counts[key] = (counts[key] ?? 0) + 1; };
const sorted = counts => Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
const sum = counts => Object.values(counts).reduce((total, value) => total + value, 0);
const windowsOf = (times, originMs) => new Set(times.map(at => Math.floor((at - originMs) / RADIO_WINDOW_MS))).size;
function socketWindows(counts, fromMs, toMs) {
  const windows = new Set();
  const cover = (startMs, endMs) => {
    for (let at = startMs; at < Math.min(endMs, toMs); at += RADIO_WINDOW_MS) windows.add(Math.floor((at - fromMs) / RADIO_WINDOW_MS));
    if (endMs > startMs && endMs <= toMs) windows.add(Math.floor((endMs - 1 - fromMs) / RADIO_WINDOW_MS));
  };
  const prior = counts.filter(entry => entry.at < fromMs).at(-1);
  let openSince = prior?.open > 0 ? fromMs : null;
  if (prior?.open === 0) cover(fromMs, prior.at + REALTIME_EMPTY_DISCONNECT_MS);
  for (const { at, open } of counts.filter(entry => entry.at >= fromMs && entry.at < toMs)) {
    if (open > 0 && openSince === null) openSince = at;
    if (open === 0 && openSince !== null) { cover(openSince, at + REALTIME_EMPTY_DISCONNECT_MS); openSince = null; }
  }
  if (openSince !== null) cover(openSince, toMs);
  return windows;
}
const channelLabel = name => name.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<id>').replace(/:\d+$/, '');

function callKind(operation) {
  if (operation.kind === 'table') {
    const write = operation.steps.some(([method]) => ['insert', 'update', 'upsert', 'delete'].includes(method));
    return `table.${write ? 'write' : 'read'}:${operation.name}`;
  }
  if (operation.kind === 'rpc' && operation.name === 'sync_group') {
    return operation.args.p_location_events?.length ? 'rpc:sync_group(location)' : 'rpc:sync_group(no location)';
  }
  return `${operation.kind}:${operation.name}`;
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
    const result = execute(device, operation, requestedAt);
    calls.push({ deviceId: device.spec.id, kind: callKind(operation), at: requestedAt, operation, failed: Boolean(result?.error) });
    return result;
  };
  const devices = {};
  let summary;
  try {
    Object.assign(world.backend.itinerary[0], destination);
    for (const [id, userId] of [['leader', LEADER], ['member', PEER]]) {
      const device = await world.device({ id, userId, platform: 'ios', capabilities: { nativeLocation: true },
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

    const mark = async () => {
      const observations = {};
      for (const [id, device] of Object.entries(devices)) observations[id] = await device.observe();
      return { calls: calls.length, realtime: world.realtimeTrace.length, now: world.now, observations };
    };
    const bucket = (from, to) => Object.fromEntries(Object.keys(devices).map(id => {
      const deviceCalls = calls.slice(from.calls, to.calls).filter(call => call.deviceId === id);
      const backend = {};
      for (const call of deviceCalls) increment(backend, call.kind);
      const realtime = {};
      for (const entry of world.realtimeTrace.slice(from.realtime, to.realtime)) {
        if (entry.deviceId === id) increment(realtime, `${entry.event.table}.${entry.event.eventType}`);
      }
      const native = {};
      for (const receipt of to.observations[id].native.receipts.slice(from.observations[id].native.receipts.length)) increment(native, receiptKind(receipt));
      const maps = {};
      for (const receipt of to.observations[id].maps.receipts.slice(from.observations[id].maps.receipts.length)) increment(maps, receiptKind(receipt));
      const uploads = deviceCalls.filter(call => call.kind === 'rpc:sync_group(location)');
      const [before, after] = [from.observations[id].external, to.observations[id].external];
      const received = after.io.realtimeMessages.slice(before.io.realtimeMessages.length);
      const receivedByChannel = {};
      for (const message of received) increment(receivedByChannel, `${channelLabel(message.channel)} ${message.table}`);
      const outboundAt = deviceCalls.map(call => call.at);
      const heartbeat = socketWindows(after.io.realtimeChannelCounts, from.now, to.now);
      const traffic = [...outboundAt, ...received.map(message => message.at)].map(at => Math.floor((at - from.now) / RADIO_WINDOW_MS));
      return [id, {
        backendTotal: sum(backend), backendErrors: deviceCalls.filter(call => call.failed).length, backend: sorted(backend),
        wakeWindows: windowsOf(outboundAt, from.now),
        realtimeSocketWindows: heartbeat.size,
        radioWindows: new Set([...traffic, ...heartbeat]).size,
        realtimeReceived: received.length,
        realtimeReceivedByChannel: sorted(receivedByChannel),
        openChannelsAtEnd: after.openChannels.map(channel => `${channelLabel(channel.name)} (${channel.tables.join(', ')})`).sort(),
        realtimeDelivered: sorted(realtime),
        liveActivity: sorted(Object.fromEntries(Object.entries(native).filter(([key]) => key.startsWith('live.')))),
        nativeOther: sorted(Object.fromEntries(Object.entries(native).filter(([key]) => !key.startsWith('live.')))),
        maps: sorted(maps),
        realtimeSubscribes: after.io.realtimeSubscribes - before.io.realtimeSubscribes,
        realtimeRemovals: after.io.realtimeRemovals - before.io.realtimeRemovals,
        asyncStorageWrites: after.io.storageWrites.async - before.io.storageWrites.async,
        secureStoreWrites: after.io.storageWrites.secure - before.io.storageWrites.secure,
        sqliteWriteStatements: after.io.sqliteWrites - before.io.sqliteWrites,
        locationEventsUploaded: uploads.reduce((total, call) => total + call.operation.args.p_location_events.length, 0),
      }];
    }));

    const start = await mark();
    const timeline = { leader: [], member: [] };
    for (let tick = 0; tick < BACKGROUND_MINUTES * MINUTE / sampleIntervalMs; tick++) {
      const before = calls.length;
      const minute = tick * sampleIntervalMs / MINUTE;
      const stationary = minute > STATIONARY_MINUTES[0] && minute <= STATIONARY_MINUTES[1];
      for (const [id, device] of Object.entries(devices)) {
        const coords = walkedPosition(starts[id], minute);
        await device.input({ kind: 'nativeLocation', sample: { timestamp: world.now,
          coords: { ...coords, accuracy: 10, altitude: null, altitudeAccuracy: null, heading: null, speed: stationary ? 0 : 1.4 }, stationary } });
      }
      await world.settle();
      await world.advance(sampleIntervalMs);
      for (const id of Object.keys(devices)) {
        timeline[id][Math.floor(minute)] = (timeline[id][Math.floor(minute)] ?? 0) + calls.slice(before).filter(call => call.deviceId === id).length;
      }
    }
    const end = await mark();
    await devices.member.input({ kind: 'appState', value: 'active' });
    await world.settle();
    await world.advance(RESUME_WINDOW_MS);
    const resumed = await mark();
    const background = bucket(start, end);
    const accepted = [...world.backend.locationEvents.values()].filter(event => event.source === 'background_task'
      && event.capturedAt >= start.now && event.capturedAt < end.now);
    summary = {
      formatVersion: 2,
      command: `node test/headless/bench-background-journey.cjs ${output} ${sampleIntervalMs / 1000}`,
      scenario: { platform: 'ios', screen: 'Map', devices: { leader: LEADER, member: PEER },
        backgroundMinutes: BACKGROUND_MINUTES, sampleIntervalMs, walkMetersPerMinute: WALK_METERS_PER_MINUTE,
        stationaryMinutes: STATIONARY_MINUTES, starts, destination, resumeWindowMs: RESUME_WINDOW_MS, radioWindowMs: RADIO_WINDOW_MS,
        realtimeSocketModel: { heartbeatMs: 25_000, emptyDisconnectMs: REALTIME_EMPTY_DISCONNECT_MS }, trackingMode: 'teamNavigation',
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
