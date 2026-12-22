const assert = require('node:assert/strict');
const { Buffer } = require('node:buffer');
const { keys, member, ok, fail } = require('./backend-domain.cjs');
const store = require('./backend-store.cjs');

function timestampMicros(value) {
  const milliseconds = Date.parse(value);
  assert(Number.isFinite(milliseconds), 'Refresh timestamp contract');
  const fraction = /\.(\d+)(?:Z|[+-]\d\d:\d\d)$/.exec(value)?.[1] ?? '';
  return BigInt(milliseconds) * 1000n + BigInt(fraction.slice(3, 6).padEnd(3, '0'));
}

function execute(b, { args: a, userId }) {
  keys(a, 'p_group_id p_actor_id p_core_operations p_location_events p_refresh');
  if (!userId) return fail('not authenticated', '28000');
  if (a.p_actor_id !== userId) return fail('account_changed', '28000');
  if (!member(b, a.p_group_id, userId)) return fail('not_member');
  assert(Array.isArray(a.p_core_operations) && a.p_core_operations.length <= 20, 'Core envelope contract');
  assert(Array.isArray(a.p_location_events) && a.p_location_events.length <= 50, 'Location envelope contract');
  assert(a.p_refresh && typeof a.p_refresh === 'object' && !Array.isArray(a.p_refresh), 'Refresh envelope contract');
  assert(Buffer.byteLength(JSON.stringify(a)) <= 262144, 'Group sync envelope byte limit');
  for (const key of Object.keys(a.p_refresh)) assert(['requestPeers', 'requestedAt', 'acknowledgements', 'includeSnapshot'].includes(key), `Unknown refresh field ${key}`);
  const acknowledgements = a.p_refresh.acknowledgements ?? [];
  assert(Array.isArray(acknowledgements) && acknowledgements.length <= 50, 'Refresh acknowledgement limit');
  for (const event of a.p_location_events) {
    if (event.actorId !== userId || event.groupId !== a.p_group_id) return fail('location actor/group mismatch');
  }
  const invoke = (name, args) => store.execute(b, { kind: 'rpc', name, args, userId });
  const coreResults = [];
  let stopped = false;
  let previousSequence = 0;
  for (const operation of a.p_core_operations) {
    keys(operation, 'operation_id entity_type entity_id entity_version operation_type payload sequence dependency_ids created_at');
    assert(Number.isSafeInteger(operation.sequence) && operation.sequence > previousSequence, 'Core prefix must preserve sequence');
    previousSequence = operation.sequence;
    if (stopped) {
      coreResults.push({ operation_id: operation.operation_id, status: 'not_submitted' });
      continue;
    }
    const result = require('./backend-core.cjs').apply(b, { userId, args: {
      p_operation_id: operation.operation_id, p_group_id: a.p_group_id, p_actor_id: a.p_actor_id,
      p_entity_type: operation.entity_type, p_entity_id: operation.entity_id, p_entity_version: operation.entity_version,
      p_operation_type: operation.operation_type, p_payload: operation.payload, p_sequence: operation.sequence,
      p_dependency_ids: operation.dependency_ids, p_created_at: operation.created_at,
    } });
    const value = result.error ? { operation_id: operation.operation_id, status: 'retry', code: result.error.code, message: result.error.message } : result.data;
    coreResults.push(value);
    stopped = !['accepted', 'duplicate'].includes(value.status);
  }
  const locationResult = require('./backend-location.cjs').ingest(b, { args: { p_events: a.p_location_events }, userId });
  const refreshAcknowledgements = acknowledgements.map(ack => {
    keys(ack, 'requestedAt eventId');
    const event = b.locationEvents.get(ack.eventId);
    const receipt = b.locationReceipts.get(ack.eventId);
    const requestedAt = timestampMicros(ack.requestedAt);
    const eligible = event && receipt && event.actorId === userId && event.groupId === a.p_group_id
      && BigInt(event.capturedAt * 1000) >= requestedAt && timestampMicros(receipt.receivedAt) >= requestedAt
      && event.capturedAt <= Date.parse(receipt.receivedAt) + 120000;
    return { ...ack, accepted: eligible ? invoke('ack_my_location_refresh', { p_group_id: a.p_group_id, p_requested_at: ack.requestedAt }).data : false };
  });
  const refreshRequest = a.p_refresh.requestPeers ? invoke('request_group_location_refresh', { p_group_id: a.p_group_id }).data : null;
  const pendingRefreshes = invoke('list_my_pending_location_refreshes', {}).data.filter(row => row.group_id === a.p_group_id);
  const acknowledgedIds = a.p_refresh.requestedAt ? invoke('get_group_location_refresh_acknowledgements', { p_group_id: a.p_group_id, p_requested_at: a.p_refresh.requestedAt }).data : [];
  const receiptIds = new Set([...locationResult.acceptedIds, ...acknowledgements.map(ack => ack.eventId)]);
  const locationReceipts = [...receiptIds].filter(id => b.locationEvents.get(id)?.actorId === userId
    && b.locationEvents.get(id)?.groupId === a.p_group_id).map(id => b.locationReceipts.get(id));
  return ok({ coreResults, locationResult, locationReceipts,
    snapshot: a.p_refresh.includeSnapshot === false ? null
      : { ...b.snapshot(a.p_group_id), daily_accommodations: b.tables.daily_accommodations.filter(row => row.group_id === a.p_group_id) },
    refreshRequest, pendingRefreshes, acknowledgedIds, refreshAcknowledgements });
}

/** background_beat: the sync exchange plus the caller's progress row, arriving ACK and control read. */
function executeBeat(b, { args: a, userId }) {
  keys(a, 'p_group_id p_actor_id p_core_operations p_location_events p_refresh p_live_activity p_ack p_control');
  if (!userId) return fail('not authenticated', '28000');
  if (a.p_actor_id !== userId) return fail('account_changed', '28000');
  for (const value of [a.p_live_activity, a.p_ack, a.p_control]) {
    assert(value === null || (typeof value === 'object' && !Array.isArray(value)), 'Beat envelope contract');
  }
  assert(Buffer.byteLength(JSON.stringify(a)) <= 262144, 'Beat envelope byte limit');
  const sync = execute(b, { userId, args: { p_group_id: a.p_group_id, p_actor_id: a.p_actor_id, p_core_operations: a.p_core_operations,
    p_location_events: a.p_location_events, p_refresh: a.p_refresh } });
  if (sync.error) return sync;
  const reply = sync.data;
  let liveActivity = null;
  if (a.p_live_activity) {
    const live = a.p_live_activity;
    keys(live, `device_id destination_id current_distance_m eta_seconds last_progress_bucket${live.accent_hex ? ' accent_hex' : ''} updated_at`);
    const rows = b.tables.live_activity_sessions.filter(row => row.user_id === userId && row.group_id === a.p_group_id
      && row.device_id === live.device_id && row.destination_id === live.destination_id);
    for (const row of rows) {
      Object.assign(row, { current_distance_m: live.current_distance_m, eta_seconds: live.eta_seconds,
        last_progress_bucket: live.last_progress_bucket, ...(live.accent_hex ? { accent_hex: live.accent_hex } : {}), updated_at: live.updated_at });
      b.publish('live_activity_sessions', row, 'UPDATE');
    }
    liveActivity = { updated: rows.length };
  }
  let ack = null;
  if (a.p_ack) {
    keys(a.p_ack, 'session_id status detail');
    assert.equal(a.p_ack.status, 'arriving', 'Beat ACK contract');
    const result = require('./backend-domain.cjs').execute(b, { kind: 'rpc', name: 'ack_navigation_session', steps: [], userId,
      args: { p_session_id: a.p_ack.session_id, p_status: 'arriving', p_detail: a.p_ack.detail } });
    ack = { sessionId: a.p_ack.session_id, accepted: !result.error, ...(result.error ? { code: result.error.code } : {}) };
  }
  return ok({ ...reply, liveActivity, ack, control: a.p_control ? control(b, a.p_group_id, userId, a.p_control) : null });
}

function control(b, groupId, userId, request) {
  for (const key of Object.keys(request)) assert(['scope_subgroup_id', 'known_session_id'].includes(key), `Unknown control field ${key}`);
  const sessionRow = session => ({ ...structuredClone(session), navigation_member_states: b.tables.navigation_member_states
    .filter(row => row.navigation_session_id === session.id).map(row => ({ user_id: row.user_id })) });
  const roster = b.memberships.filter(m => m.group_id === groupId);
  const me = roster.find(m => m.user_id === userId);
  const sharingEnabled = b.tables.member_privacy_settings.find(row => row.user_id === userId)?.sharing_enabled !== false;
  const explicit = Object.hasOwn(request, 'scope_subgroup_id');
  const knownScope = explicit ? request.scope_subgroup_id : null;
  const scope = explicit ? request.scope_subgroup_id : me?.subgroup_id ?? null;
  const sessions = [...b.sessions.values()].filter(s => s.group_id === groupId);
  const known = request.known_session_id ? sessions.filter(s => (s.scope_subgroup_id ?? null) === knownScope
    && (s.id === request.known_session_id || s.request_id === request.known_session_id))
    .sort((x, y) => Number(y.id === request.known_session_id) - Number(x.id === request.known_session_id))[0] : undefined;
  const result = { actorId: userId, hasMembership: Boolean(me), sharingEnabled, session: null, target: null,
    knownSession: known ? sessionRow(known) : null };
  if (!me || me.solo || !sharingEnabled) return result;
  const session = sessions.filter(s => s.status === 'active' && (s.scope_subgroup_id ?? null) === scope && Date.parse(s.expires_at) > b.now)
    .sort((x, y) => Date.parse(y.started_at) - Date.parse(x.started_at))[0];
  if (!session) return result;
  const row = sessionRow(session);
  const item = b.itinerary.find(i => i.group_id === groupId && i.id === session.destination_id);
  if (!item || item.day == null || item.closed_at || (item.subgroup_id ?? null) !== (me.subgroup_id ?? null)) return { ...result, session: row };
  const stateIds = row.navigation_member_states.map(state => state.user_id);
  const scoped = roster.filter(m => !m.solo && (m.subgroup_id ?? null) === scope && stateIds.includes(m.user_id))
    .map(m => m.user_id).sort();
  return { ...result, session: row,
    target: { id: item.id, title: item.title, latitude: item.latitude, longitude: item.longitude, position: item.position, day: item.day,
      subgroup_id: item.subgroup_id ?? null },
    navigationMemberIds: scoped,
    arrivedMemberIds: b.tables.destination_arrivals.filter(arrival => arrival.group_id === groupId && arrival.destination_id === session.destination_id
      && arrival.navigation_session_id === session.id).map(arrival => arrival.user_id).sort(),
    leaderId: scope == null ? roster.filter(m => m.role === 'leader' && scoped.includes(m.user_id)).map(m => m.user_id).sort()[0] ?? null
      : b.tables.subgroups.find(g => g.group_id === groupId && g.id === scope)?.leader_id ?? null,
    arrivalCorrections: [...b.sessionHistory.values()].filter(h => h.group_id === groupId && h.corrected_at && h.destination_id)
      .map(h => ({ navigation_session_id: h.navigation_session_id, destination_id: h.destination_id, user_id: h.user_id, arrived: h.arrived,
        arrived_at: h.arrived_at, corrected_at: h.corrected_at, corrected_by: h.corrected_by })) };
}

module.exports = { execute, executeBeat };
