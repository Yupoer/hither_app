jest.mock('../state/groupSync', () => ({ syncGroup: async ({ groupId }: { groupId: string }) => {
 const { data, error } = await require('../api/supabase').supabase.rpc('sync_group', { p_group_id: groupId });
 if (error) throw error;
 return { recovery: require('../api/services/GroupService').mapGroupRecoverySnapshot(data && { ...data, daily_accommodations: data.daily_accommodations ?? [] }) };
} }));
import { configureDefaultAuthRecovery } from '../api/authRecovery';
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getItem: jest.fn(), setItem: jest.fn() },
}));

jest.mock('../api/supabase', () => ({
  supabase: {
    auth: { getSession: jest.fn(), getUser: jest.fn() },
    rpc: jest.fn(),
    from: jest.fn(),
  },
}));

const mockIsDemoGroup = jest.fn(() => false);
const mockGetDemoState = jest.fn();
const mockDemoSetJourneyStatus = jest.fn();
const mockDemoSetJourneyTarget = jest.fn();
const mockDemoSetSolo = jest.fn();
const mockDemoSelfSplit = jest.fn();
const mockDemoSelfMerge = jest.fn();
const mockDemoInviteToSubgroup = jest.fn();
jest.mock('../api/demo', () => ({
  isDemoGroup: mockIsDemoGroup,
  getDemoState: mockGetDemoState,
  demoSetJourneyStatus: mockDemoSetJourneyStatus,
  demoSetJourneyTarget: mockDemoSetJourneyTarget,
  demoSetSolo: mockDemoSetSolo,
  demoSelfSplit: mockDemoSelfSplit,
  demoSelfMerge: mockDemoSelfMerge,
  demoInviteToSubgroup: mockDemoInviteToSubgroup,
}));

const mockListDailyAccommodations = jest.fn();
const mockEnqueueTripDetails = jest.fn();
const mockEnqueueSolo = jest.fn();
jest.mock('../state/coreDataSync', () => ({ enqueueSolo: (...args: unknown[]) => mockEnqueueSolo(...args), enqueueTripDetails: (...args: unknown[]) => mockEnqueueTripDetails(...args) }));
jest.mock('../api/services/DailyAccommodationService', () => ({
  listDailyAccommodations: (...args: unknown[]) => mockListDailyAccommodations(...args),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../api/supabase';
import {
  createGroup,
  endGroup,
  getCachedMyJoinedGroups,
  getGroupRecoverySnapshot,
  getGroupState,
  getMyJoinedGroups,
  invalidateMyJoinedGroupsCache,
  joinedGroupAvatarsKey,
  joinGroup,
  kickGroupMember,
  leaveGroups,
  subscribeMyJoinedGroups,
  mapGroup,
  mapMember,
  mapSubgroup,
  mapSubgroupInvite,
  reportStraggler,
  selfMerge,
  selfSplit,
  setJourneyStatus,
  setJourneyTarget,
  setSolo,
  setStragglerConfig,
  setManualCompletion,
  updateGroupAvatar,
  updateGroupIdentity,
  updateGroupTripDetails,
} from '../api/services/GroupService';

const mockedSupabase = supabase as unknown as {
  auth: { getSession: jest.Mock; getUser: jest.Mock };
  rpc: jest.Mock;
  from: jest.Mock;
};
const storage = AsyncStorage as jest.Mocked<typeof AsyncStorage>;

const row = (overrides: Record<string, unknown> = {}) => ({
  id: 'g-1', name: 'Trip', invite_code: 'ABC123', avatar: '🐑', avatar_color: '#E8543F',
  created_by: 'user-1', created_at: '2026-09-19T00:00:00Z', journey_status: 'paused',
  active_destination_id: null, journey_started_at: null, straggler_alerts: true,
  straggler_threshold_m: 500, trip_days: 3, departure_date: '2026-10-01', accommodation_auto_add: true,
  ...overrides,
}) as any;

const query = (result: unknown) => {
  const builder: any = {};
  for (const method of ['select', 'eq', 'in', 'order', 'update', 'delete']) builder[method] = jest.fn(() => builder);
  builder.maybeSingle = jest.fn(() => builder);
  builder.single = jest.fn(() => builder);
  builder.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return builder;
};

const setTables = (tables: Record<string, unknown>) => {
  mockedSupabase.from.mockImplementation((table: string) => query(tables[table] ?? { data: [], error: null }));
};

beforeEach(() => {
  jest.clearAllMocks();
  mockIsDemoGroup.mockReturnValue(false);
  mockListDailyAccommodations.mockResolvedValue([]);
  mockGetDemoState.mockReturnValue({ group: row(), members: [], destinations: [], subgroups: [] });
  storage.getItem.mockResolvedValue(null);
  storage.setItem.mockResolvedValue(undefined);
  mockedSupabase.auth.getSession.mockResolvedValue({
    data: { session: { access_token: 'token', user: { id: 'user-1' } } }, error: null,
  });
  configureDefaultAuthRecovery({
    getSession: () => mockedSupabase.auth.getSession(),
    refreshSession: () => mockedSupabase.auth.getSession(),
  });
  mockedSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  mockedSupabase.rpc.mockResolvedValue({ data: null, error: null });
  setTables({});
  invalidateMyJoinedGroupsCache();
});

describe('GroupService pure mappers and group lifecycle', () => {
  it('uses reliable persisted cadence metadata in recovery and direct group reads without changing capturedAt', async () => {
    const now = Date.parse('2026-10-04T00:00:00Z');
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    const capturedAt = new Date(now - 150_000).toISOString();
    const membership = { user_id: 'user-1', role: 'leader' };
    const fix = { user_id: 'user-1', latitude: 25, longitude: 121, captured_at: capturedAt,
      updated_at: new Date(now).toISOString(), tracking_mode: 'passiveBackground',
      source: 'background_task', navigation_session_id: null };
    try {
      mockedSupabase.rpc.mockResolvedValueOnce({ data: { group: row(), memberships: [membership],
        locations: [fix], profiles: [], itinerary: [], subgroups: [] }, error: null });
      const snapshot = await getGroupRecoverySnapshot('g-1');
      expect(snapshot.state.members[0]).toMatchObject({ capturedAt, lastUpdated: capturedAt,
        locationAvailability: 'available', locationTrackingMode: 'passiveBackground',
        locationSource: 'background_task', locationNavigationSessionId: null });
      setTables({ groups: { data: row(), error: null }, memberships: { data: [membership], error: null },
        member_locations: { data: [fix], error: null } });
      const state = await getGroupState('g-1');
      expect(state.members[0]).toMatchObject({ capturedAt, locationAvailability: 'available' });
      const index = mockedSupabase.from.mock.calls.findIndex(([table]) => table === 'member_locations');
      expect(mockedSupabase.from.mock.results[index].value.select).toHaveBeenCalledWith(
        expect.stringContaining('horizontal_accuracy, tracking_mode, source, navigation_session_id'));
      expect(mapMember(membership as any, undefined, { ...fix, tracking_mode: 'navigationMax',
        navigation_session_id: 'session-1' }).locationAvailability).toBe('stale');
      expect(mapMember(membership as any, undefined, { ...fix, source: 'refresh_request' }).locationAvailability).toBe('stale');
      clock.mockReturnValue(now + 1_200_000);
      expect(mapMember(membership as any, undefined, fix).locationAvailability).toBe('stale');
    } finally { clock.mockRestore(); }
  });

  it('maps persisted and default group/member/subgroup fields', () => {
    expect(mapGroup(row({ avatar: 'unknown', avatar_color: 'bad', created_by: null, created_at: null }))).toMatchObject({
      id: 'g-1', createdBy: '', journeyStatus: 'paused', stragglerAlerts: true,
    });
    expect(mapMember(
      { user_id: 'u-1', role: 'leader', status: null, solo: null, subgroup_id: null },
      { id: 'u-1', nickname: 'Ada', avatar: '🦊', avatar_color: '#E8543F' },
      { user_id: 'u-1', latitude: 25, longitude: 121, updated_at: 'now' },
    )).toMatchObject({ userId: 'u-1', name: 'Ada', status: 'active', coordinates: { latitude: 25, longitude: 121 } });
    expect(mapMember({ user_id: 'u-2', role: 'follower' }, undefined, { user_id: 'u-2', latitude: null, longitude: null, updated_at: null })).toMatchObject({ name: '', solo: false });
    expect(mapSubgroup({ id: 'sg', name: 'Team', mode: 'collab', leader_id: null, parent_subgroup_id: 'root' })).toEqual({ id: 'sg', name: 'Team', mode: 'collab', leaderId: undefined, parentId: 'root' });
    expect(mapSubgroupInvite({ id: 'i', group_id: 'g-1', subgroup_id: 'sg', inviter_id: 'a', invitee_id: 'b', status: 'pending', created_at: null })).toMatchObject({ groupId: 'g-1', subgroupId: 'sg', createdAt: undefined });
    expect(joinedGroupAvatarsKey('user-1')).toBe('@hither/joined-group-avatars:user-1');
  });

  it('creates groups, updates validated avatars, and maps anonymous access errors', async () => {
    mockedSupabase.rpc.mockResolvedValueOnce({ data: row(), error: null });
    await expect(createGroup('  Trip  ')).resolves.toMatchObject({ id: 'g-1', name: 'Trip' });
    expect(mockedSupabase.rpc).toHaveBeenCalledWith('create_group', { p_name: 'Trip' });

    mockedSupabase.rpc.mockResolvedValueOnce({ data: row(), error: null });
    setTables({ groups: { data: row({ avatar: '🐺', avatar_color: '#4A90D9' }), error: null } });
    await expect(createGroup('Trip', '🐺', '#4A90D9')).resolves.toMatchObject({ avatar: '🐺', avatarColor: '#4A90D9' });
    const groupUpdate = (mockedSupabase.from.mock.results[0]?.value) as any;
    expect(groupUpdate.update).toHaveBeenCalledWith({ avatar: '🐺', avatar_color: '#4A90D9' });

    mockedSupabase.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0401', message: 'expired' } });
    await expect(createGroup('Trip')).rejects.toThrow('anonymous access expired');
    mockedSupabase.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0406', message: 'registration required member 6' } });
    await expect(createGroup('Trip')).rejects.toThrow('leader registration required');
    await expect(updateGroupAvatar('g-1', 'not-valid', 'bad')).resolves.toMatchObject({ id: 'g-1' });
  });

  it('saves a group rename and the home avatar palette together', async () => {
    setTables({ groups: { data: row({ name: 'Evening walk', avatar: '🦊', avatar_color: '#E0634A' }), error: null } });
    await expect(updateGroupIdentity('g-1', {
      name: ' Evening walk ', avatar: '🦊', avatarColor: '#E0634A',
    })).resolves.toMatchObject({ name: 'Evening walk', avatar: '🦊', avatarColor: '#E0634A' });
    expect(mockedSupabase.from).toHaveBeenCalledWith('groups');
    expect(mockedSupabase.from.mock.results[0].value.update).toHaveBeenCalledWith({
      name: 'Evening walk', avatar: '🦊', avatar_color: '#E0634A',
    });
    expect(mockedSupabase.from.mock.results[0].value.eq).toHaveBeenCalledWith('id', 'g-1');
  });

  it('ends only the selected group and fails if the server confirms no deletion', async () => {
    setTables({ groups: { data: { id: 'g-1' }, error: null } });
    await expect(endGroup('g-1')).resolves.toBeUndefined();
    expect(mockedSupabase.from).toHaveBeenCalledWith('groups');
    expect(mockedSupabase.from.mock.results[0].value.delete).toHaveBeenCalledTimes(1);
    expect(mockedSupabase.from.mock.results[0].value.eq).toHaveBeenCalledWith('id', 'g-1');
    setTables({ groups: { data: null, error: null } });
    await expect(endGroup('g-2')).rejects.toThrow('Team end was not confirmed');
  });

  it('joins groups and maps not-found, member-cap, and anonymous errors', async () => {
    mockedSupabase.rpc.mockResolvedValueOnce({ data: row(), error: null });
    await expect(joinGroup('ab12cd')).resolves.toMatchObject({ id: 'g-1' });
    expect(mockedSupabase.rpc).toHaveBeenCalledWith('join_group', { p_code: 'AB12CD' });

    mockedSupabase.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0002', message: 'missing' } });
    await expect(joinGroup('missing')).rejects.toThrow('invalid_invite_code');
    mockedSupabase.rpc.mockResolvedValueOnce({ data: null, error: { code: 'P0003', message: 'cap' } });
    await expect(joinGroup('cap')).rejects.toMatchObject({ code: 'member_limit' });
    mockedSupabase.rpc.mockResolvedValueOnce({ data: null, error: { message: 'anonymous access expired' } });
    await expect(joinGroup('expired')).rejects.toThrow('anonymous access expired');
  });
});

describe('GroupService snapshots and joined-group cache', () => {
  it('loads a complete group state and tolerates optional subgroup absence', async () => {
    setTables({
      groups: { data: row(), error: null },
      memberships: { data: [{ user_id: 'user-1', role: 'leader', status: 'active' }], error: null },
      itinerary_items: { data: [{ id: 'd-1', title: 'Next', position: 0, day: 1, address: null, latitude: 25, longitude: 121, closed_at: null }], error: null },
      member_locations: { data: [{ user_id: 'user-1', latitude: 25, longitude: 121, updated_at: 'now' }], error: null },
      public_profiles: { data: [{ id: 'user-1', nickname: 'Ada', avatar: '🦊', avatar_color: '#E8543F' }], error: null },
      subgroups: { data: [{ id: 'sg', name: 'Team', mode: 'collab', leader_id: 'user-1', parent_subgroup_id: null, created_at: '2026-11-13T00:00:00Z' }], error: null },
    });
    mockListDailyAccommodations.mockResolvedValue([{ id: 'stay', groupId: 'g-1', stayDate: '2026-10-01', title: 'Hotel', coordinates: { latitude: 25, longitude: 121 } }]);
    await expect(getGroupState('g-1')).resolves.toMatchObject({
      group: { id: 'g-1' }, members: [{ userId: 'user-1', name: 'Ada' }],
      destinations: [{ id: 'd-1' }], subgroups: [{ id: 'sg', createdAt: '2026-11-13T00:00:00Z' }], dailyAccommodations: [{ id: 'stay' }],
    });

    expect(mockedSupabase.from).toHaveBeenCalledWith('public_profiles');
    expect(mockedSupabase.from).not.toHaveBeenCalledWith('profiles');

    setTables({
      groups: { data: row(), error: null },
      memberships: { data: [], error: null },
      itinerary_items: { data: [], error: null },
      member_locations: { data: [], error: null },
      subgroups: { data: null, error: { message: 'optional unavailable' } },
    });
    await expect(getGroupState('g-1')).resolves.toMatchObject({ members: [], subgroups: [] });
  });


  it.each(['42501', 'PGRST205', 'transport'])('propagates public identity failure %s without a legacy profile read', async (code) => {
    const memberships = { data: [{ group_id: 'g-1', role: 'leader', user_id: 'user-1' }], error: null };
    setTables({ groups: { data: row(), error: null }, memberships,
      public_profiles: { data: null, error: { code, message: 'public identity unavailable' } } });
    await expect(getGroupState('g-1')).rejects.toMatchObject({ code });
    setTables({ groups: { data: [row()], error: null }, memberships,
      public_profiles: { data: null, error: { code, message: 'public identity unavailable' } } });
    await expect(getMyJoinedGroups({ includeProfiles: true })).rejects.toMatchObject({ code });
    expect(mockedSupabase.from).not.toHaveBeenCalledWith('profiles');
  });

  it('uses the demo snapshot path without remote group queries', async () => {
    mockIsDemoGroup.mockReturnValue(true);
    mockedSupabase.auth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    mockGetDemoState.mockReturnValue({ group: { id: 'demo' }, members: [], destinations: [], subgroups: [] });
    await expect(getGroupState('demo')).resolves.toMatchObject({ group: { id: 'demo' } });
    expect(mockedSupabase.from).not.toHaveBeenCalled();
  });

  it('maps recovery snapshots, versions, revision fallback, and validation errors', async () => {
    mockedSupabase.rpc.mockResolvedValueOnce({ data: {
      group: row(),
      memberships: [{ user_id: 'user-1', role: 'leader' }],
      profiles: [{ id: 'user-1', nickname: 'Ada' }],
      locations: [],
      itinerary: [],
      subgroups: [
        { id: 'sg-2', name: 'Later subgroup', mode: 'collab', created_at: '2026-09-19T06:05:00Z' },
        { id: 'sg-1', name: 'Earlier subgroup', mode: 'led', created_at: '2026-09-19T06:00:00Z' },
      ],
      entity_versions: [null, { entity_type: 'itinerary' }, { entity_type: 'itinerary', entity_id: 'd-1', entity_version: 7 }, { entity_type: 'itinerary', entity_id: 'd-2', entity_version: 'bad' }],
      generated_at: '2026-09-19T00:00:00Z',
    }, error: null });
    await expect(getGroupRecoverySnapshot('g-1')).resolves.toMatchObject({
      revision: '2026-09-19T00:00:00Z', entityVersions: { 'itinerary:d-1': 7 },
      state: {
        subgroups: [
          { id: 'sg-2', createdAt: '2026-09-19T06:05:00Z' },
          { id: 'sg-1', createdAt: '2026-09-19T06:00:00Z' },
        ],
      },
    });

    mockedSupabase.rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(getGroupRecoverySnapshot('g-1')).rejects.toThrow('group_recovery_snapshot_invalid');
    mockedSupabase.rpc.mockResolvedValueOnce({ data: {}, error: null });
    await expect(getGroupRecoverySnapshot('g-1')).rejects.toThrow('group_recovery_snapshot_missing_group');

    mockIsDemoGroup.mockReturnValue(true);
    await expect(getGroupRecoverySnapshot('demo')).resolves.toMatchObject({ revision: 'demo', entityVersions: {} });
  });

  it('handles signed-out, empty, profile-rich, and lite joined-group reads with disk cache', async () => {
    mockedSupabase.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
    await expect(getMyJoinedGroups()).rejects.toThrow();

    mockedSupabase.auth.getSession.mockResolvedValue({ data: { session: { access_token: 't', user: { id: 'user-1' } } }, error: null });
    setTables({ memberships: { data: [], error: null } });
    await expect(getMyJoinedGroups()).resolves.toEqual([]);
    expect(getCachedMyJoinedGroups('user-1')).toEqual([]);
    expect(getCachedMyJoinedGroups('other')).toBeNull();

    setTables({
      memberships: { data: [{ group_id: 'g-1', role: 'leader' }], error: null },
      groups: { data: [row()], error: null },
      public_profiles: { data: [{ id: 'user-1', avatar: '🦊', avatar_color: '#E8543F' }, { id: 'user-2', avatar: null, avatar_color: null }], error: null },
    });
    storage.getItem.mockResolvedValueOnce(JSON.stringify({}));
    // The second memberships query is selected by call order/table; the table
    // seam returns the same response for memberships, so make its rows useful
    // for both the own-membership and group-member query.
    setTables({
      memberships: { data: [{ group_id: 'g-1', role: 'leader', user_id: 'user-1' }, { group_id: 'g-1', role: 'leader', user_id: 'user-2' }], error: null },
      groups: { data: [row()], error: null },
      public_profiles: { data: [{ id: 'user-1', avatar: '🦊', avatar_color: '#E8543F' }, { id: 'user-2', avatar: null, avatar_color: null }], error: null },
    });
    const rich = await getMyJoinedGroups({ includeProfiles: true });
    expect(rich[0]).toMatchObject({ group: { id: 'g-1' }, memberCount: 2, role: 'leader' });
    expect(rich[0].memberProfiles).toHaveLength(2);
    await Promise.resolve();
    expect(storage.setItem).toHaveBeenCalledWith(expect.stringContaining('joined-group-avatars:user-1'), expect.any(String));

    invalidateMyJoinedGroupsCache();
    storage.getItem.mockResolvedValueOnce(JSON.stringify({ 'g-1': [{ userId: 'cached', avatar: '🐑', avatarColor: '#E8543F' }] }));
    const lite = await getMyJoinedGroups({ includeProfiles: false });
    expect(lite[0].memberProfiles).toEqual([{ userId: 'cached', avatar: '🐑', avatarColor: '#E8543F' }]);
  });

  it('handles empty group results and best-effort avatar cache failures', async () => {
    setTables({
      memberships: { data: [{ group_id: 'g-1', role: 'leader' }], error: null },
      groups: { data: [], error: null },
    });
    await expect(getMyJoinedGroups()).rejects.toThrow('Joined group metadata is unavailable');

    setTables({
      memberships: { data: [{ group_id: 'g-1', role: 'leader', user_id: 'user-1' }, { group_id: 'g-1', role: 'leader', user_id: 'user-2' }], error: null },
      groups: { data: [row()], error: null },
      public_profiles: { data: [{ id: 'user-2', avatar: '🐺', avatar_color: '#4A90D9' }], error: null },
    });
    storage.getItem.mockRejectedValueOnce(new Error('disk read'));
    storage.setItem.mockRejectedValueOnce(new Error('disk write'));
    await expect(getMyJoinedGroups()).resolves.toHaveLength(1);
    expect(getCachedMyJoinedGroups('user-1')).toHaveLength(1);
  });

  it('preserves the last successful list when membership or group reads fail', async () => {
    const memberships = { data: [{ group_id: 'g-1', role: 'leader', user_id: 'user-1' }], error: null };
    setTables({ memberships, groups: { data: [row()], error: null } });
    await getMyJoinedGroups({ includeProfiles: false });
    for (const table of ['memberships', 'groups']) {
      setTables({ memberships, groups: { data: [row()], error: null },
        [table]: { data: null, error: { message: 'Network request failed', code: 'transport' } } });
      await expect(getMyJoinedGroups()).rejects.toMatchObject({ code: 'transport' });
      expect(getCachedMyJoinedGroups('user-1')).toHaveLength(1);
    }
  });

  it('rejects a session that changed before the screen actor was updated', async () => {
    mockedSupabase.auth.getSession.mockResolvedValue({ data: { session: { access_token: 't', user: { id: 'user-b' } } }, error: null });
    await expect(getMyJoinedGroups({ expectedActorId: 'user-a' })).rejects.toMatchObject({ code: 'session_missing_or_expired' });
    expect(mockedSupabase.from).not.toHaveBeenCalled();
    expect(getCachedMyJoinedGroups('user-a')).toBeNull();
  });

  it('does not cache a response when the session changes during the read', async () => {
    const a = { data: { session: { access_token: 'a', user: { id: 'user-a' } } }, error: null };
    const b = { data: { session: { access_token: 'b', user: { id: 'user-b' } } }, error: null };
    mockedSupabase.auth.getSession.mockResolvedValue(b).mockResolvedValueOnce(a).mockResolvedValueOnce(a);
    setTables({ memberships: { data: [], error: null } });
    await expect(getMyJoinedGroups({ expectedActorId: 'user-a' })).rejects.toMatchObject({ code: 'session_missing_or_expired' });
    expect(getCachedMyJoinedGroups('user-a')).toBeNull();
  });
});

describe('GroupService mutations and demo branches', () => {
  it('leaves groups and keeps the local cache consistent', async () => {
    setTables({ memberships: { data: [{ group_id: 'g-1', role: 'leader' }], error: null }, groups: { data: [row()], error: null } });
    await getMyJoinedGroups({ includeProfiles: false });
    await expect(leaveGroups([])).resolves.toBeUndefined();
    setTables({ memberships: { data: [], error: null } });
    await expect(leaveGroups(['g-1'])).resolves.toBeUndefined();
    expect(getCachedMyJoinedGroups('user-1')).toEqual([]);

    invalidateMyJoinedGroupsCache();
    await expect(leaveGroups(['g-2'])).resolves.toBeUndefined();
    expect(getCachedMyJoinedGroups('user-1')).toBeNull();
  });

  it('never reports a leave as successful when memberships remain or verification fails', async () => {
    setTables({ memberships: { data: [{ group_id: 'g-1' }], error: null } });
    await expect(leaveGroups(['g-1'])).rejects.toThrow('Team leave was not confirmed');
    let call = 0;
    mockedSupabase.from.mockImplementation(() => query(++call === 1
      ? { data: null, error: null }
      : { data: null, error: { message: 'verification offline' } }));
    await expect(leaveGroups(['g-1'])).rejects.toMatchObject({ message: 'verification offline' });
  });

  it('publishes confirmed removals and fences a read started before leave', async () => {
    setTables({ memberships: { data: [{ group_id: 'g-1', role: 'leader', user_id: 'user-1' }], error: null }, groups: { data: [row()], error: null } });
    await getMyJoinedGroups({ includeProfiles: false });
    const listener = jest.fn();
    const stop = subscribeMyJoinedGroups(listener);
    let resolveMemberships!: (result: unknown) => void;
    mockedSupabase.from.mockImplementationOnce(() => {
      const pending = query({ data: [], error: null });
      pending.then = (resolve: (value: unknown) => unknown) => new Promise(r => { resolveMemberships = r; }).then(resolve);
      return pending;
    });
    const read = getMyJoinedGroups({ includeProfiles: false });
    for (let tick = 0; tick < 10 && !resolveMemberships; tick++) await Promise.resolve();
    expect(resolveMemberships).toBeDefined();
    setTables({ memberships: { data: [], error: null }, groups: { data: [row()], error: null } });
    await leaveGroups(['g-1']);
    resolveMemberships({ data: [{ group_id: 'g-1', role: 'leader' }], error: null });
    await expect(read).resolves.toEqual([]);
    expect(getCachedMyJoinedGroups('user-1')).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith('user-1', []);
    stop();
  });

  it('kicks members only through the atomic RPC and accepts only six-character response codes', async () => {
    mockIsDemoGroup.mockReturnValue(true);
    await expect(kickGroupMember('demo', 'u-2')).rejects.toThrow('kick_not_supported_in_demo');
    mockIsDemoGroup.mockReturnValue(false);
    mockedSupabase.rpc.mockResolvedValueOnce({ data: 'TEST42', error: null });
    await expect(kickGroupMember('g-1', 'u-2')).resolves.toBe('TEST42');
    mockedSupabase.rpc.mockResolvedValueOnce({ data: 'TEST42ABCDEFGHJKLMNP', error: null });
    await expect(kickGroupMember('g-1', 'u-2')).rejects.toThrow('kick_group_member_invalid_code');
    mockedSupabase.rpc.mockResolvedValueOnce({ data: 'bad', error: null });
    await expect(kickGroupMember('g-1', 'u-2')).rejects.toThrow('kick_group_member_invalid_code');
  });

  it('runs remote group settings mutations and their demo equivalents', async () => {
    await setJourneyStatus('g-1', 'going');
    await setJourneyTarget('g-1', 'd-1');
    await setStragglerConfig('g-1', false, 900);
    await setManualCompletion('g-1', true);
    expect(mockedSupabase.rpc).toHaveBeenLastCalledWith('set_manual_completion', { p_group_id: 'g-1', p_enabled: true });
    await reportStraggler('g-1', 'u-2', 901);
    await updateGroupTripDetails('g-1', 4, '2026-11-01');
    expect(mockEnqueueTripDetails).toHaveBeenCalledWith({ groupId: 'g-1', tripDays: 4, departureDate: '2026-11-01' });
    await setSolo('g-1', true);
    expect(mockEnqueueSolo).toHaveBeenCalledWith({ groupId: 'g-1', solo: true });
    mockedSupabase.rpc.mockResolvedValueOnce({ data: { id: 'sg', name: 'Team', mode: 'collab', leader_id: null, parent_subgroup_id: null }, error: null });
    await expect(selfSplit('g-1', 'Team')).resolves.toMatchObject({ id: 'sg' });
    await expect(selfMerge('g-1')).resolves.toBeUndefined();
    expect(mockedSupabase.rpc).toHaveBeenCalledWith('set_journey_target', { p_group_id: 'g-1', p_destination_id: 'd-1' });
    expect(mockedSupabase.rpc).toHaveBeenCalledWith('report_straggler', { p_group_id: 'g-1', p_member_id: 'u-2', p_distance_m: 901 });

    mockIsDemoGroup.mockReturnValue(true);
    await setJourneyStatus('demo', 'paused');
    await setJourneyTarget('demo', null);
    await setSolo('demo', false);
    await expect(selfSplit('demo', 'Demo team')).resolves.toEqual(undefined);
    await expect(selfMerge('demo')).resolves.toBeUndefined();
    await expect(reportStraggler('demo', 'u-2')).resolves.toBeUndefined();
    await expect(updateGroupTripDetails('demo', 1, '2026-01-01')).resolves.toBeUndefined();
    expect(mockDemoSetJourneyStatus).toHaveBeenCalledWith('paused');
    expect(mockDemoSetJourneyTarget).toHaveBeenCalledWith(null);
    expect(mockDemoSetSolo).toHaveBeenCalledWith(false);
    expect(mockDemoSelfSplit).toHaveBeenCalledWith('Demo team');
    expect(mockDemoSelfMerge).toHaveBeenCalled();
  });
});


describe('public subgroup identity reads', () => {
  const service = require('../api/services/SubgroupService') as typeof import('../api/services/SubgroupService');

  it('preserves invitation values and empty names when a public identity is absent', async () => {
    setTables({ subgroup_invites: { data: [{ id: 'invite-1', group_id: 'g-1', subgroup_id: 'sg-1', inviter_id: 'user-2', invitee_id: 'user-1', status: 'pending', created_at: null }], error: null },
      subgroups: { data: [{ id: 'sg-1', name: 'Lunch' }], error: null },
      public_profiles: { data: [{ id: 'user-2', nickname: 'Ada' }], error: null } });
    await expect(service.fetchMyInvites('user-1')).resolves.toEqual([expect.objectContaining({ id: 'invite-1', inviterName: 'Ada', subgroupName: 'Lunch' })]);
    setTables({ subgroup_invites: { data: [{ id: 'invite-2', invitee_id: 'missing' }], error: null } });
    await expect(service.fetchSentInvites('sg-1')).resolves.toEqual([{ id: 'invite-2', inviteeName: '' }]);
    await expect(service.fetchMyInvites('user-1')).resolves.toEqual([expect.objectContaining({ inviterName: '', subgroupName: '' })]);
    expect(mockedSupabase.from).toHaveBeenCalledWith('public_profiles');
    expect(mockedSupabase.from).not.toHaveBeenCalledWith('profiles');
  });

  it('skips empty identity batches and propagates denied public lookups', async () => {
    setTables({});
    await expect(service.fetchMyInvites('user-1')).resolves.toEqual([]);
    await expect(service.fetchSentInvites('sg-1')).resolves.toEqual([]);
    expect(mockedSupabase.from).not.toHaveBeenCalledWith('public_profiles');
    const denied = { code: '42501', message: 'public identity denied' };
    setTables({ subgroup_invites: { data: [{ id: 'invite', invitee_id: 'u-2', inviter_id: 'u-1', subgroup_id: 'sg-1' }], error: null },
      public_profiles: { data: null, error: denied } });
    await expect(service.fetchMyInvites('u-2')).rejects.toMatchObject(denied);
    await expect(service.fetchSentInvites('sg-1')).rejects.toMatchObject(denied);
    expect(mockedSupabase.from).not.toHaveBeenCalledWith('profiles');
  });

  it('preserves send accept decline RPCs and the local demo route', async () => {
    await service.inviteToSubgroup('sg-1', 'u-2');
    await service.acceptSubgroupInvite('invite');
    await service.declineSubgroupInvite('invite');
    expect(mockedSupabase.rpc.mock.calls).toEqual([
      ['invite_to_subgroup', { p_subgroup: 'sg-1', p_invitee: 'u-2' }],
      ['accept_subgroup_invite', { p_invite: 'invite' }],
      ['decline_subgroup_invite', { p_invite: 'invite' }],
    ]);
    await service.inviteToSubgroup('demo-sg-1', 'u-2');
    expect(mockDemoInviteToSubgroup).toHaveBeenCalledWith('demo-sg-1', 'u-2');
    expect(mockedSupabase.rpc).toHaveBeenCalledTimes(3);
  });
});
