export {};

const { World } = require('../../test/headless/world.cjs');
const { LEADER, GROUP_ID } = require('../../test/headless/backend.cjs');

type Reply = { id: string; ok: boolean; message: string };
type Observation = {
  presentation: { hosts: { testId?: string }[] };
  native: { receipts: { method: string; value: Reply }[] };
};
const shows = (testId: string) => (value: Observation) => value.presentation.hosts.some(host => host.testId === testId);
const replies = (value: Observation) => value.native.receipts
  .filter(receipt => receipt.method === 'appIntents.complete').map(receipt => receipt.value);

jest.setTimeout(120000);

it('refuses Siri requests before sign-in and before a team is open', async () => {
  const world = new World();
  try {
    for (const [id, userId, screen, message] of [
      ['siri-signed-out', null, 'entry-welcome', '請先在 Hithera 登入或開始使用，再試一次。'],
      ['siri-no-team', LEADER, `team-card-${GROUP_ID}`, '目前沒有打開的隊伍。請先在 Hithera 打開隊伍，再試一次。'],
    ]) {
      const device = await world.device({ id, userId, platform: 'ios', mode: 'app' });
      await world.waitFor(device, shows(screen as string), `${id} entry`);
      await device.perform('preferences.setLanguage', { args: ['zh'] });
      await device.input({ kind: 'appIntent', invocation: { id, name: 'start_journey', parameters: {} } });
      expect(replies(await device.observe())).toEqual([{ id, ok: false, message }]);
    }
  } finally { await world.close(); }
});

it('saves the gathering point and time Siri was given to the open team', async () => {
  const world = new World();
  const meetAt = new Date(world.now);
  meetAt.setHours(23, 30, 0, 0);
  world.backend.profiles.get(LEADER).preferences = { groupFeatureTourCompleted: true };
  try {
    const device = await world.device({ id: 'siri-leader', userId: LEADER, platform: 'ios', mode: 'app' });
    await world.waitFor(device, shows(`team-card-${GROUP_ID}`), 'team entry');
    await device.perform('teams.enter', { groupId: GROUP_ID });
    await world.waitFor(device, shows('home-profile'), 'Map');
    await device.input({ kind: 'appIntent', invocation: { id: 'set', name: 'set_gathering_point', parameters: {
      place: { name: 'Taipei Zoo', address: 'Taipei', coordinates: { latitude: 24.9983, longitude: 121.581 } },
      meetAtMs: meetAt.getTime(),
    } } });
    const done: Observation = await world.waitFor(device, (value: Observation) => replies(value).length > 0, 'Siri reply');
    expect(replies(done)).toEqual([expect.objectContaining({ id: 'set', ok: true })]);
    await world.settle();
    expect(world.backend.itinerary).toContainEqual(expect.objectContaining({ title: 'Taipei Zoo', meet_at: meetAt.toISOString() }));
  } finally { await world.close(); }
});
