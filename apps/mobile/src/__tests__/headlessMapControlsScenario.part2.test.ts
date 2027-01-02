process.env.EXPO_PUBLIC_PAID_CONTENT_ENABLED = 'true';
process.env.EXPO_PUBLIC_STORE_ENABLED = 'true';

import type { CoreGroupSnapshot } from '../types/coreData';

const { World } = require('../../test/headless/world.cjs');
const { LEADER, PEER, GROUP_ID, DESTINATION } = require('../../test/headless/backend.cjs');
const { creditReward } = require('../../test/headless/backend-store.cjs');

type Device = Awaited<ReturnType<InstanceType<typeof World>['device']>>;
type Observation = { presentation: { hosts: { testId?: string; text?: string; value?: unknown; checked?: boolean; disabled?: boolean }[];
  preferences: Record<string, unknown>; session: any; route: { route: string }; receipts: any[];
  mapMembers: CoreGroupSnapshot['members'] | null }; native: any; external: { alerts: number; watches: number; backgroundTasks: { name: string; options: unknown }[] }; durable: any };
const field = (value: Observation, id: string) => value.presentation.hosts.find(host => host.testId === id);
const has = (value: Observation, id: string) => Boolean(field(value, id));
const press = (device: Device, testId: string) => device.host.call({ kind: 'press', testId });

describe('legacy Android Map controls', () => {
  const platform: string = 'android';
  jest.setTimeout(120000);
  async function map(world: InstanceType<typeof World>, userId = LEADER, capabilities = {}) {
    const device = await world.device({ id: `map-controls-${userId}`, userId, platform, capabilities, screen: { name: 'Map', params: { groupId: GROUP_ID } } });
    await world.waitFor(device, (value: Observation) => has(value, `gather-card-${DESTINATION}`), 'actual Map destination');
    await device.perform('map.card.toggle', { destinationId: DESTINATION });
    return device;
  }
  async function expand(world: InstanceType<typeof World>, device: Device) {
    for (const phase of ['onBegin', 'onUpdate', 'onEnd']) await device.host.call({ kind: 'gesture', testId: 'map-bottom-sheet', phase,
      value: phase === 'onBegin' ? {} : { translationY: -250, velocityY: 0 }, success: true });
    await world.settle();
  }
  async function pane(world: InstanceType<typeof World>, device: Device, index: number) {
    await expand(world, device);
    await device.perform('map.tab', { index });
    await world.settle();
  }
  async function settings(world: InstanceType<typeof World>, device: Device) {
    await device.perform('map.settings.open');
    await device.input({ kind: 'animation', finished: true });
    await world.waitFor(device, (value: Observation) => has(value, 'settings-go-home'), 'Map settings parent');
  }
  const confirmation = (world: InstanceType<typeof World>, device: Device) =>
    world.waitFor(device, (value: Observation) => value.external.alerts > 0, 'stealth confirmation');
  async function presence(world: InstanceType<typeof World>, device: Device, value: string) {
    await device.perform('map.presence.select', { value });
    await device.input({ kind: 'alert', index: ['follow', 'solo', 'stealth'].indexOf(value) });
    await world.settle();
  }

  it('MAP-MEMBER-01 actual presence persists solo and notification macros while stealth cancellation preserves consent', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await expand(world, device);
      await presence(world, device, 'solo');
      expect(world.backend.memberships.find((row: any) => row.user_id === LEADER).solo).toBe(true);
      await presence(world, device, 'follow');
      expect(world.backend.memberships.find((row: any) => row.user_id === LEADER).solo).toBe(false);
      await presence(world, device, 'stealth');
      await confirmation(world, device);
      await device.input({ kind: 'alert', index: 0 });
      expect((await device.observe()).presentation.preferences.sharingEnabled).toBe(true);
      await presence(world, device, 'stealth');
      await confirmation(world, device);
      await device.input({ kind: 'alert', index: 1 });
      await world.waitFor(device, (value: Observation) => value.presentation.preferences.sharingEnabled === false, 'accepted stealth privacy');
      expect(world.backend.tables.notification_preferences[0]).toMatchObject({ user_id: LEADER, journey: false, arrival: false });
      await presence(world, device, 'follow');
      expect((await device.observe()).presentation.preferences.sharingEnabled).toBe(false);
    } finally { await world.close(); }
  });

  it('MAP-MEMBER-02 actual split warning precedes membership change and merge restores the main scope', async () => {
    const world = new World();
    try {
      const device = await map(world, PEER);
      await expand(world, device);
      await device.perform('map.subgroup.split');
      await world.settle();
      expect(world.backend.tables.subgroups).toEqual([]);
      await device.input({ kind: 'alert', index: 1 });
      await world.waitFor(device, (value: Observation) => has(value, 'map-subgroup-merge'), 'actual split projection');
      expect(world.backend.tables.subgroups).toHaveLength(1);
      expect(world.backend.memberships.find((row: any) => row.user_id === PEER).subgroup_id).toBe(world.backend.tables.subgroups[0].id);
      await device.perform('map.subgroup.merge');
      await world.waitFor(device, (value: Observation) => has(value, 'map-subgroup-split'), 'actual merge projection');
      expect(world.backend.memberships.find((row: any) => row.user_id === PEER).subgroup_id).toBeNull();
      expect(world.backend.tables.subgroups).toEqual([]);
    } finally { await world.close(); }
  });

  it('MAP-MEMBER-03 actual leader kick confirmation cancels safely then removes only the selected peer', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await expand(world, device);
      expect(has(await device.observe(), `map-kick-${LEADER}`)).toBe(false);
      await device.perform('map.member.kick', { userId: PEER });
      await device.input({ kind: 'alert', index: 0 });
      expect(world.backend.memberships).toHaveLength(2);
      await device.perform('map.member.kick', { userId: PEER });
      await device.input({ kind: 'alert', index: 1 });
      await world.waitFor(device, (value: Observation) => !has(value, `map-kick-${PEER}`), 'kicked member removed');
      expect(world.backend.memberships.map((row: any) => row.user_id)).toEqual([LEADER]);
    } finally { await world.close(); }
  });

  it('MAP-MEMBER-02 actual pending invitation decline removes only that invitation and accept joins its scope', async () => {
    const world = new World();
    const subgroupId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    world.backend.tables.subgroups.push({ id: subgroupId, group_id: GROUP_ID, name: 'Leader subgroup', mode: 'led', leader_id: LEADER, parent_subgroup_id: null });
    world.backend.memberships.find((row: any) => row.user_id === LEADER).subgroup_id = subgroupId;
    for (const id of ['decline-invite', 'accept-invite']) world.backend.tables.subgroup_invites.push({ id, group_id: GROUP_ID, subgroup_id: subgroupId,
      inviter_id: LEADER, invitee_id: PEER, status: 'pending', created_at: new Date(world.now).toISOString() });
    try {
      const device = await map(world, PEER);
      await expand(world, device);
      await world.waitFor(device, (value: Observation) => has(value, 'subgroup-invite-decline-decline-invite'), 'actual pending invitations');
      await device.perform('map.subgroup.invite.decline', { inviteId: 'decline-invite' });
      await world.waitFor(device, (value: Observation) => !has(value, 'subgroup-invite-decline-decline-invite'), 'declined invitation removed');
      expect(world.backend.tables.subgroup_invites[0].status).toBe('declined');
      expect(world.backend.memberships.find((row: any) => row.user_id === PEER).subgroup_id).toBeNull();
      await device.perform('map.subgroup.invite.accept', { inviteId: 'accept-invite' });
      await world.settle();
      expect(world.backend.tables.subgroup_invites[1].status).toBe('pending');
      await device.input({ kind: 'alert', index: 1 });
      await world.waitFor(device, (value: Observation) => has(value, 'map-subgroup-merge'), 'accepted invitation projection');
      expect(world.backend.tables.subgroup_invites[1].status).toBe('accepted');
      expect(world.backend.memberships.find((row: any) => row.user_id === PEER).subgroup_id).toBe(subgroupId);
    } finally { await world.close(); }
  });

  it('MAP-GROUP-01 actual invitation copies and shares the current group code without changing membership', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await expand(world, device);
      await device.perform('map.group.invite');
      await device.perform('map.group.copy-code');
      await device.perform('map.group.share-code');
      await device.input({ kind: 'animation', finished: true });
      const value = await device.observe();
      expect(value.presentation.receipts).toEqual(expect.arrayContaining([
        expect.objectContaining({ host: 'Clipboard', method: 'setStringAsync', value: 'TEST42' }),
        expect.objectContaining({ host: 'Share', method: 'share', value: { message: expect.stringContaining('TEST42') } }),
      ]));
      expect(world.backend.memberships).toHaveLength(2);
      await world.advance(1500);
    } finally { await world.close(); }
  });

  it('MAP-SETTINGS-01 actual Map group avatar save refreshes persisted group and followers have no editor', async () => {
    const world = new World();
    const originalAvatar = '🐑';
    world.backend.groups.get(GROUP_ID).avatar = originalAvatar;
    try {
      const device = await map(world);
      await settings(world, device);
      await device.perform('settings.groupAvatar');
      await device.input({ kind: 'animation', finished: true });
      const emoji = (await device.observe()).presentation.hosts.find((host: any) => host.testId?.startsWith('settings-group-avatar-')
        && host.testId !== 'settings-group-avatar-save' && host.testId !== `settings-group-avatar-${originalAvatar}`).testId.slice('settings-group-avatar-'.length);
      expect(emoji).not.toBe(originalAvatar);
      await press(device, `settings-group-avatar-${emoji}`);
      await device.perform('map.settings.group-avatar.save');
      await world.waitFor(device, () => world.backend.groups.get(GROUP_ID).avatar === emoji, 'actual saved group avatar');
      await world.waitFor(device, (value: Observation) => value.durable.snapshot.group.avatar === emoji, 'refreshed group avatar projection');
    } finally { await world.close(); }
    const followerWorld = new World();
    try {
      const follower = await map(followerWorld, PEER);
      await expand(followerWorld, follower);
      expect((await follower.observe()).presentation.hosts.some((host: any) => host.testId?.startsWith('map-kick-'))).toBe(false);
      await settings(followerWorld, follower);
      expect(has(await follower.observe(), 'settings-page-groupAvatar')).toBe(false);
    } finally { await followerWorld.close(); }
  });

  it('MAP-GROUP-02 actual Map home preserves membership and leave cancellation precedes committed departure', async () => {
    const world = new World();
    try {
      const device = await map(world, PEER);
      await settings(world, device);
      await device.perform('map.group.leave');
      await device.input({ kind: 'alert', index: 0 });
      expect(world.backend.memberships).toHaveLength(2);
      await device.perform('map.group.home');
      await world.waitFor(device, (value: Observation) => value.presentation.route.route === 'RoleSelect', 'Map home navigation');
      expect(world.backend.memberships).toHaveLength(2);
      await device.host.mount({ name: 'Map', params: { groupId: GROUP_ID } });
      await world.waitFor(device, (value: Observation) => has(value, 'map-settings'), 'Map reentry');
      await settings(world, device);
      await device.perform('map.group.leave');
      await device.input({ kind: 'alert', index: 1 });
      await world.waitFor(device, (value: Observation) => value.presentation.route.route === 'RoleSelect', 'confirmed Map leave');
      expect(world.backend.memberships.map((row: any) => row.user_id)).toEqual([LEADER]);
    } finally { await world.close(); }
  });

  it('MAP-GROUP-02 actual Map signout cancellation retains identity and confirmation returns to role entry', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await settings(world, device);
      await device.perform('map.group.signout');
      await device.input({ kind: 'alert', index: 0 });
      expect((await device.observe()).presentation.session.user.id).toBe(LEADER);
      await device.perform('map.group.signout');
      await device.input({ kind: 'alert', index: 1 });
      await world.waitFor(device, (value: Observation) => value.presentation.route.route === 'RoleSelect' && value.presentation.session.user === null, 'actual Map signout');
      expect(world.backend.authUsers.has(LEADER)).toBe(true);
    } finally { await world.close(); }
  });

  it('MAP-TOOLS-01 actual tools entitlement gate keeps Live Activity disabled and passive mode survives restart', async () => {
    const world = new World();
    try {
      const device = await map(world);
      await pane(world, device, 2);
      await device.perform('map.live-activity.toggle', { enabled: true });
      expect((await device.observe()).presentation.preferences.liveActivityEnabled).toBe(false);
      await device.input({ kind: 'animation', finished: true });
      expect(has(await device.observe(), 'paywall-premium-presentation-purchase')).toBe(true);
      await device.host.call({ kind: 'press', label: '取消' });
      await device.input({ kind: 'animation', finished: true });
      await device.perform('map.passive.enter');
      await world.waitFor(device, (value: Observation) => value.presentation.preferences.passiveCompanionMode === true && has(value, 'passive-switch-back'), 'real passive panel');
      expect((await device.observe()).presentation.preferences.sharingEnabled).toBe(true);
      await device.restart();
      await world.waitFor(device, (value: Observation) => has(value, 'passive-switch-back'), 'durable passive mode');
      await device.perform('map.passive.exit');
      await device.input({ kind: 'animation', finished: true });
      await world.waitFor(device, (value: Observation) => value.presentation.preferences.passiveCompanionMode === false && has(value, 'group-map-native'), 'actual passive exit');
    } finally { await world.close(); }
  });

  it('MAP-OPS-01 actual member notice is read-only and stays read after restart', async () => {
    const world = new World();
    world.backend.tables.commands.push({ id: 'help-signal', group_id: GROUP_ID, sender_id: PEER, type: 'need_help', message: 'Help', created_at: new Date(world.now).toISOString() });
    try {
      const device = await map(world);
      await pane(world, device, 1);
      await world.waitFor(device, (value: Observation) => has(value, 'sheet-pane-badge-members'), 'Members tab badge visible on Gathering');
      expect(has(await device.observe(), 'map-open-ops')).toBe(false);
      await device.perform('map.tab', { index: 0 });
      await device.perform('map.member.inbox', { userId: PEER });
      const inbox = await world.waitFor(device, (value: Observation) => value.presentation.hosts.some(host => host.testId?.startsWith('member-inbox-notice-')), 'read-only member notice');
      expect(inbox.presentation.hosts.some((host: { testId?: string }) => host.testId?.startsWith('map-exception-'))).toBe(false);
      expect(has(inbox, 'sheet-pane-badge-members')).toBe(false);
      await device.restart();
      await world.waitFor(device, (value: Observation) => has(value, `gather-card-${DESTINATION}`), 'Map restart');
      await pane(world, device, 0);
      await world.settle();
      expect(has(await device.observe(), `member-inbox-open-${PEER}`)).toBe(false);
      await world.advance(1000);
      const follower = await world.device({ id: 'member-help', userId: PEER, platform, screen: { name: 'Map', params: { groupId: GROUP_ID } } });
      await world.waitFor(follower, (value: Observation) => has(value, `gather-card-${DESTINATION}`), 'member Map');
      await pane(world, follower, 2);
      await press(follower, 'quick-command-need_help');
      await world.waitFor(device, (value: Observation) => has(value, `member-inbox-open-${PEER}`), 'later help arrives unread');
      expect(world.backend.groups.get(GROUP_ID).journey_status).toBe('paused');
    } finally { await world.close(); }
  });

  it('MAP-SETTINGS-02 actual reset cancellation preserves tours and confirmation persists replay without navigating', async () => {
    const world = new World();
    world.backend.profiles.get(LEADER).preferences = { groupFeatureTourCompleted: true, addPlaceTourCompleted: true, routeReorderTourCompleted: true };
    try {
      const device = await map(world);
      await settings(world, device);
      expect(has(await device.observe(), 'settings-archive')).toBe(false);
      await device.perform('map.settings.reset');
      await device.input({ kind: 'alert', index: 0 });
      expect(world.backend.profiles.get(LEADER).preferences.routeReorderTourCompleted).toBe(true);
      expect(await device.perform('onboarding.readOnboardingReplayIntent')).toBe(false);
      await device.perform('map.settings.reset');
      await device.input({ kind: 'alert', index: 1 });
      await world.waitFor(device, () => world.backend.profiles.get(LEADER).preferences.routeReorderTourCompleted === false, 'actual tour reset');
      expect(world.backend.profiles.get(LEADER).preferences).toMatchObject({ groupFeatureTourCompleted: false, addPlaceTourCompleted: false, routeReorderTourCompleted: false });
      expect(await device.perform('onboarding.readOnboardingReplayIntent')).toBe(true);
      expect((await device.observe()).presentation.route.route).toBe('Map');
    } finally { await world.close(); }
  });

  it('MAP-TOUR-01 actual route tour previous next and completion persist account state and suppress replay', async () => {
    const world = new World();
    world.backend.profiles.get(LEADER).preferences = { groupFeatureTourCompleted: true, addPlaceTourCompleted: true };
    try {
      const device = await map(world);
      await pane(world, device, 1);
      await device.perform('map.route.open');
      await device.input({ kind: 'animation', finished: true });
      await world.advance(1500);
      await world.waitFor(device, (value: Observation) => has(value, 'tour-next') && !field(value, 'tour-next')?.disabled, 'actual measured route tour');
      expect(has(await device.observe(), 'tour-prev')).toBe(false);
      await press(device, 'tour-next');
      await world.advance(1500);
      await device.input({ kind: 'animation', finished: true });
      await world.waitFor(device, (value: Observation) => has(value, 'tour-prev') && !field(value, 'tour-next')?.disabled, 'route tour second step');
      await press(device, 'tour-prev');
      await world.advance(1500);
      await world.waitFor(device, (value: Observation) => !has(value, 'tour-prev') && !field(value, 'tour-next')?.disabled, 'route tour previous step');
      for (let step = 0; step < 6; step++) {
        await press(device, 'tour-next');
        await world.advance(1500);
        await world.settle();
      }
      await world.waitFor(device, () => world.backend.profiles.get(LEADER).preferences.routeReorderTourCompleted === true, 'actual route tour completion');
      expect(has(await device.observe(), 'tour-next')).toBe(false);
      await device.restart();
      await world.waitFor(device, (value: Observation) => has(value, `gather-card-${DESTINATION}`), 'Map tour restart');
      await pane(world, device, 1);
      await device.perform('map.route.open');
      await device.input({ kind: 'animation', finished: true });
      await world.advance(32);
      expect(has(await device.observe(), 'tour-next')).toBe(false);
    } finally { await world.close(); }
  });
});
