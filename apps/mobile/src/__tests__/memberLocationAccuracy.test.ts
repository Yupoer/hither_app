jest.mock('../api/supabase', () => ({ supabase: {} }));

import { mapMember } from '../api/services/GroupService';
import { applyMemberLocationPatches, locationPatchFromRealtimePayload, type MemberLocationPatch } from '../utils/groupStatePatches';
import type { GroupState } from '../types';

const membership = { user_id: 'u1', role: 'follower', status: 'active', solo: false, subgroup_id: null };
const fix = { user_id: 'u1', latitude: 25, longitude: 121, updated_at: '2026-12-12T03:00:00.000Z', captured_at: '2026-12-12T02:59:50.000Z' };

describe('member location accuracy', () => {
  it('keeps the reported horizontal accuracy on loaded members', () => {
    expect(mapMember(membership as never, undefined, { ...fix, horizontal_accuracy: 42 }).accuracyM).toBe(42);
    expect(mapMember(membership as never, undefined, { ...fix, horizontal_accuracy: null })).not.toHaveProperty('accuracyM');
  });

  it('carries accuracy through realtime patches and drops it when a new sample has none', () => {
    const patch = locationPatchFromRealtimePayload({ eventType: 'UPDATE', new: { ...fix, horizontal_accuracy: 12 } }) as MemberLocationPatch;
    expect(patch.accuracyM).toBe(12);
    const earlier = { ...fix, updated_at: '2026-12-12T02:58:00.000Z', captured_at: '2026-12-12T02:57:50.000Z' };
    const state = { members: [mapMember(membership as never, undefined, earlier)] } as unknown as GroupState;
    const patched = applyMemberLocationPatches(state, [patch]);
    expect(patched?.members[0].accuracyM).toBe(12);
    const later = locationPatchFromRealtimePayload({ eventType: 'UPDATE', new: { ...fix, latitude: 25.001, updated_at: '2026-12-12T03:01:00.000Z' } }) as MemberLocationPatch;
    expect(applyMemberLocationPatches(patched as GroupState, [later])?.members[0].accuracyM).toBeUndefined();
  });
});
