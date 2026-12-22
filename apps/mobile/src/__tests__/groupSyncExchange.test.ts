const mockRpc = jest.fn();
const mockActor = jest.fn(async () => 'actor');
const mockMapRecovery = jest.fn((value: unknown) => value);
jest.mock('../api/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));
jest.mock('../api/services/_helpers', () => ({ requireUserId: () => mockActor(), orThrow: (error: unknown) => { if (error) throw error; } }));
jest.mock('../api/services/GroupService', () => ({ mapGroupRecoverySnapshot: (value: unknown) => mockMapRecovery(value) }));
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { exchangeGroup } from '../api/services/GroupSyncService';
import type { CoreOperation } from '../types/coreData';
import type { LocationBatchEvent } from '../api/services/LocationService';
const operation = (id: string, sequence: number): CoreOperation => ({ id, actorId: 'actor', groupId: 'group',
  entityType: 'itinerary', entityId: 'group', entityVersion: 0, operationType: 'edit_destination',
  payload: { destinationId: 'target', patch: {} }, sequence, dependencyIds: sequence > 1 ? ['a'] : [],
  createdAt: 1_000, updatedAt: 1_000, status: 'pending', attempts: 0, nextAttemptAt: 1_000, conflictResult: null });
const event: LocationBatchEvent = { id: 'gps', actorId: 'actor', groupId: 'group', capturedAt: 1_000,
  navigationSessionId: null, coords: { latitude: 25, longitude: 121, accuracy: 5 },
  source: 'foreground', trackingMode: 'foreground', sequence: 1 };
function reply(overrides: Record<string, unknown> = {}) {
  return { data: { coreResults: [], locationResult: { acceptedIds: [], rejected: [] },
    locationReceipts: [], pendingRefreshes: [], refreshAcknowledgements: [], refreshRequest: null,
    acknowledgedIds: [], snapshot: {}, ...overrides }, error: null };
}
beforeEach(() => { mockRpc.mockReset(); mockMapRecovery.mockClear(); mockActor.mockResolvedValue('actor'); });
it('retains a collected draft owner when authentication returns to a different batch actor', async () => {
  const foreign = { ...operation('a', 1), actorId: 'actor-b' };
  await expect(exchangeGroup({ groupId: 'group', actorId: 'actor', operations: [foreign], events: [], refresh: {} }))
    .rejects.toMatchObject({ code: '28000', message: 'account_changed' });
  expect(mockRpc).not.toHaveBeenCalled();
});
it('sends heterogeneous core operations and GPS in one request and retains omitted operation results', async () => {
  mockRpc.mockResolvedValue(reply({ coreResults: [{ operation_id: 'a', status: 'accepted', entity_version: 1 }],
    locationResult: { acceptedIds: ['gps'], rejected: [] },
    locationReceipts: [{ id: 'gps', groupId: 'group', capturedAt: 1_000, receivedAt: '2026-11-02T00:00:00.123456Z' }] }));
  const operations = [operation('a', 1), { ...operation('b', 2), operationType: 'set_trip_details' as const,
    payload: { tripDays: 2, departureDate: '2026-11-02' } }];
  const result = await exchangeGroup({ groupId: 'group', actorId: 'actor', operations, events: [event], refresh: {} });
  expect(mockRpc).toHaveBeenCalledTimes(1);
  expect(mockRpc.mock.calls[0][0]).toBe('sync_group');
  expect(mockRpc.mock.calls[0][1].p_core_operations.map((row: {operation_type:string}) => row.operation_type)).toEqual(['edit_destination','set_trip_details']);
  expect(mockRpc.mock.calls[0][1].p_location_events).toEqual([event]);
  expect(result.coreResults.has('b')).toBe(false);
  expect(result.locationResult.acceptedIds).toEqual(['gps']);
  expect(result.locationReceipts[0].receivedAt).toBe('2026-11-02T00:00:00.123456Z');
});
it('preserves background receipts, rejections, and refresh versions without interpreting the legacy snapshot', async () => {
  const receipt = { id: 'gps', groupId: 'group', capturedAt: 1_000, receivedAt: '2026-11-02T00:00:00.123456Z' };
  const staleEvent = { ...event, id: 'stale', capturedAt: 500 };
  const rejection = { id: staleEvent.id, reason: 'stale_sample' };
  const acknowledgement = { requestedAt: '2026-11-02T00:00:01.123456Z', eventId: receipt.id };
  const pendingAt = '2026-11-02T00:00:02.123456Z';
  mockRpc.mockResolvedValue(reply({
    locationResult: { acceptedIds: ['gps'], rejected: [rejection] },
    locationReceipts: [receipt],
    pendingRefreshes: [{ group_id: 'group', requested_by: 'leader', requested_at: pendingAt }],
    refreshAcknowledgements: [{ ...acknowledgement, accepted: false }],
  }));
  const refresh = { acknowledgements: [acknowledgement] };
  const result = await exchangeGroup({ groupId: 'group', actorId: 'actor', operations: [], events: [event, staleEvent],
    refresh, includeSnapshot: false });
  expect(result).toMatchObject({
    kind: 'receipts', locationReceipts: [receipt],
    locationResult: { acceptedIds: ['gps'], rejected: [rejection] },
    pendingRefreshes: [{ groupId: 'group', requestedBy: 'leader', requestedAt: pendingAt }],
    refreshAcknowledgements: [{ ...acknowledgement, accepted: false }],
  });
  expect(mockRpc).toHaveBeenCalledTimes(1);
  expect(mockRpc).toHaveBeenCalledWith('sync_group', expect.objectContaining({ p_refresh: { ...refresh, includeSnapshot: false } }));
  expect(mockMapRecovery).not.toHaveBeenCalled();
});
it('shrinks an oversized suffix without pretending its GPS was submitted or ACKed', async () => {
  mockRpc.mockResolvedValue(reply());
  const oversized = { ...event, source: 'x'.repeat(270_000) };
  const result = await exchangeGroup({ groupId: 'group', actorId: 'actor', operations: [operation('a',1)], events: [oversized], refresh: {} });
  expect(mockRpc.mock.calls[0][1].p_location_events).toEqual([]);
  expect(result.locationResult.notSubmittedIds).toEqual(['gps']);
  expect(result.locationResult.acceptedIds).toEqual([]);
  expect(result.coreResults.has('a')).toBe(false);
});

it('pins the original actor through a lazy transport account switch and exposes the server pause error', async () => {
  mockRpc.mockImplementation(async (_name: string, args: { p_actor_id: string }) => {
    mockActor.mockResolvedValue('actor-b');
    expect(args.p_actor_id).toBe('actor');
    return { data: null, error: { code: '28000', message: 'account_changed' } };
  });
  await expect(exchangeGroup({ groupId: 'group', actorId: 'actor', operations: [operation('a',1)], events: [], refresh: {requestPeers:true} }))
    .rejects.toMatchObject({ code: '28000', message: 'account_changed' });
  expect(mockRpc).toHaveBeenCalledTimes(1);
});

describe('background beat', () => {
  const beat = {
    liveActivity: { deviceId: 'device', destinationId: 'stop', currentDistanceM: 420, etaSeconds: 300, progressBucket: 6,
      accentHex: '#112233', updatedAt: '2026-12-19T00:00:00.000Z' },
    control: { scopeSubgroupId: null, knownSessionId: 'request' },
  };
  const session = { id: 'session', group_id: 'group', destination_id: 'stop', status: 'active', request_id: 'request',
    navigation_member_states: [{ user_id: 'actor' }] };
  const control = { actorId: 'actor', hasMembership: true, sharingEnabled: true, session, knownSession: session,
    target: { id: 'stop', title: 'Stop', latitude: 25, longitude: 121, position: 0, day: 1, subgroup_id: null },
    navigationMemberIds: ['actor', 'peer'], arrivedMemberIds: ['peer'], leaderId: 'peer',
    arrivalCorrections: [{ navigation_session_id: 'session', destination_id: 'stop', user_id: 'peer', arrived: true,
      arrived_at: null, corrected_at: '2026-12-19T00:00:00Z', corrected_by: 'actor' }] };
  const send = (exchange: typeof exchangeGroup, input: Partial<Parameters<typeof exchangeGroup>[0]> = {}) =>
    exchange({ groupId: 'group', actorId: 'actor', operations: [operation('a', 1)], events: [event], refresh: {},
      includeSnapshot: false, beat, ...input });
  const freshExchange = () => {
    let fresh: typeof exchangeGroup | undefined;
    jest.isolateModules(() => { fresh = require('../api/services/GroupSyncService').exchangeGroup; });
    return fresh!;
  };

  it('sends exactly the parameters the deployed function declares', async () => {
    mockRpc.mockResolvedValue(reply({ liveActivity: { updated: 1 }, control }));
    await send(exchangeGroup);
    const migrations = join(__dirname, '../../../../supabase/migrations');
    const source = readdirSync(migrations).sort().map(file => readFileSync(join(migrations, file), 'utf8'))
      .filter(sql => /create or replace function public\.background_beat\(/.test(sql)).at(-1)!;
    const signature = source.match(/create or replace function public\.background_beat\(([\s\S]*?)\)\s*returns/)![1];
    expect(mockRpc.mock.calls[0][0]).toBe('background_beat');
    expect(Object.keys(mockRpc.mock.calls[0][1]).sort()).toEqual([...signature.matchAll(/\bp_\w+/g)].map(([name]) => name).sort());
  });

  it('carries operations, GPS, progress and control in one request and maps the reply', async () => {
    mockRpc.mockResolvedValue(reply({ liveActivity: { updated: 1 }, control }));
    const result = await send(exchangeGroup);
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc.mock.calls[0][1]).toMatchObject({ p_location_events: [event], p_refresh: { includeSnapshot: false },
      p_live_activity: { device_id: 'device', destination_id: 'stop', current_distance_m: 420, eta_seconds: 300,
        last_progress_bucket: 6, accent_hex: '#112233', updated_at: '2026-12-19T00:00:00.000Z' },
      p_control: { scope_subgroup_id: null, known_session_id: 'request' } });
    expect(result.beat).toMatchObject({ liveActivityUpdated: true, control: { knownSessionId: 'request',
      knownSession: { id: 'session' }, context: { actorId: 'actor', hasMembership: true, sharingEnabled: true,
        session: { id: 'session' }, target: { id: 'stop', coordinates: { latitude: 25, longitude: 121 } },
        navigationMemberIds: ['actor', 'peer'], arrivedMemberIds: ['peer'], leaderId: 'peer',
        arrivalCorrections: [{ sessionId: 'session', userId: 'peer', arrived: true }] } } });
  });

  it('omits an unset scope so the server applies the membership default', async () => {
    mockRpc.mockResolvedValue(reply({ liveActivity: null, control: { ...control, session: null, target: null, knownSession: null } }));
    const result = await send(exchangeGroup, { beat: { control: { knownSessionId: null } } });
    expect(mockRpc.mock.calls[0][1]).toMatchObject({ p_live_activity: null, p_control: {} });
    expect(result.beat?.control).toMatchObject({ knownSession: null, context: { session: null, target: null } });
  });

  it('rejects a control reply for another account or with malformed members', async () => {
    mockRpc.mockResolvedValueOnce(reply({ liveActivity: { updated: 1 }, control: { ...control, actorId: 'other' } }));
    await expect(send(exchangeGroup)).rejects.toThrow('background_control_invalid');
    mockRpc.mockResolvedValueOnce(reply({ liveActivity: { updated: 1 }, control: { ...control, arrivedMemberIds: [1] } }));
    await expect(send(exchangeGroup)).rejects.toThrow('background_control_invalid');
    mockRpc.mockResolvedValueOnce(reply({ liveActivity: { updated: 'yes' }, control }));
    await expect(send(exchangeGroup)).rejects.toThrow('background_beat_invalid_reply');
  });

  it('uses the plain exchange once the server reports no beat function, and keeps other failures on the beat', async () => {
    const exchange = freshExchange();
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: '57014' } });
    await expect(send(exchange)).rejects.toMatchObject({ code: '57014' });
    mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } }).mockResolvedValue(reply());
    await expect(send(exchange)).resolves.toMatchObject({ beat: null });
    await expect(send(exchange)).resolves.toMatchObject({ beat: null });
    expect(mockRpc.mock.calls.map(([name]) => name)).toEqual(['background_beat', 'background_beat', 'sync_group', 'sync_group']);
    expect(mockRpc.mock.calls[2][1]).not.toHaveProperty('p_control');
  });
});
