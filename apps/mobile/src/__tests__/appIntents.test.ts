import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { translate } from '../i18n';
import { quickCommandGridItems, type Destination } from '../types';
import { answerAppIntent, type AppIntentTeam, type JourneyStart } from '../utils/appIntents';

const park = { name: '大安森林公園', address: '台北市大安區', coordinates: { latitude: 25.03, longitude: 121.535 } };
const station = { id: 'stop-1', title: '公館站', coordinates: { latitude: 25.0147, longitude: 121.5344 } } as Destination;
const museum = { id: 'stop-2', title: '博物館', coordinates: { latitude: 25.1, longitude: 121.55 } } as Destination;
const tonight = new Date();
tonight.setHours(23, 30, 0, 0);

function makeTeam(overrides: Partial<AppIntentTeam> = {}): jest.Mocked<AppIntentTeam> {
  return {
    language: 'zh',
    isLeader: true,
    canEditItinerary: true,
    phase: 'ready',
    stop: station,
    openStops: [station, museum],
    atDestinationLimit: false,
    tripDay: 1,
    departureDate: null,
    t: (key, params) => translate('zh', key, params),
    addPlace: jest.fn(async () => 'new-stop'),
    suggestPlace: jest.fn(async () => true),
    setMeetTime: jest.fn(async () => undefined),
    startJourney: jest.fn(async (): Promise<JourneyStart> => ({ saved: Promise.resolve(true) })),
    requestStart: jest.fn(async () => undefined),
    endJourney: jest.fn(async () => true),
    sendCommand: jest.fn(async () => undefined),
    ...overrides,
  } as jest.Mocked<AppIntentTeam>;
}
const member = { isLeader: false, canEditItinerary: false };
const ask = (team: AppIntentTeam, name: string, parameters: Record<string, unknown> = {}) =>
  answerAppIntent({ id: 'invocation', name, parameters }, team);

describe('gathering points from Siri', () => {
  it('sets the next gathering point together with its time', async () => {
    const team = makeTeam();
    const reply = await ask(team, 'set_gathering_point', { place: park, meetAtMs: tonight.getTime() });
    expect(team.addPlace).toHaveBeenCalledWith(expect.objectContaining(park), 'next');
    expect(team.setMeetTime).toHaveBeenCalledWith('new-stop', tonight);
    expect(reply).toEqual({ ok: true, message: expect.stringMatching(/大安森林公園.*23:30/) });
  });

  it('adds a gathering point last and leaves its time alone', async () => {
    const team = makeTeam();
    expect((await ask(team, 'add_gathering_point', { place: park })).ok).toBe(true);
    expect(team.addPlace).toHaveBeenCalledWith(expect.objectContaining(park), 'last');
    expect(team.setMeetTime).not.toHaveBeenCalled();
  });

  it('says the place was added when only the time failed', async () => {
    const team = makeTeam({ setMeetTime: jest.fn().mockRejectedValue(new Error('offline')) });
    expect(await ask(team, 'set_gathering_point', { place: park, meetAtMs: tonight.getTime() }))
      .toEqual({ ok: false, message: '已加入「大安森林公園」，但集合時間沒有存成功。' });
  });

  it('turns a member request into a suggestion to the leader', async () => {
    const team = makeTeam(member);
    expect(await ask(team, 'set_gathering_point', { place: park, meetAtMs: tonight.getTime() }))
      .toEqual({ ok: true, message: '已把「大安森林公園」建議給隊長。集合時間要由隊長設定。' });
    expect(team.addPlace).not.toHaveBeenCalled();
    expect(team.setMeetTime).not.toHaveBeenCalled();
  });

  it('writes nothing at the gathering point limit', async () => {
    const team = makeTeam({ atDestinationLimit: true });
    expect(await ask(team, 'add_gathering_point', { place: park })).toEqual({ ok: false, message: '集合點數量已達上限。' });
    expect(team.addPlace).not.toHaveBeenCalled();
  });

  it('moves a past date to today when setting the gathering time', async () => {
    const team = makeTeam();
    await ask(team, 'set_gathering_time', { meetAtMs: tonight.getTime() - 3 * 86_400_000 });
    expect(team.setMeetTime).toHaveBeenCalledWith('stop-1', tonight);
  });

  it('keeps the spoken time on the trip day of the stop', async () => {
    const startDate = new Date(tonight.getTime() + 86_400_000);
    const departureDate = [startDate.getFullYear(), startDate.getMonth() + 1, startDate.getDate()]
      .map(part => String(part).padStart(2, '0')).join('-');
    const onDay = (day: number) => {
      const date = new Date(startDate);
      date.setDate(date.getDate() + day - 1);
      return date;
    };
    const team = makeTeam({ departureDate, tripDay: 3, stop: { ...station, day: 2 } });
    await ask(team, 'set_gathering_time', { meetAtMs: tonight.getTime() });
    await ask(team, 'add_gathering_point', { place: park, meetAtMs: tonight.getTime() });
    expect(team.setMeetTime.mock.calls).toEqual([['stop-1', onDay(2)], ['new-stop', onDay(3)]]);
  });

  it.each([
    ['a member', member, '只有隊長可以這麼做。'],
    ['a team without gathering points', { stop: null }, '目前沒有集合點，請先設定集合點。'],
  ])('refuses the gathering time for %s', async (_who, overrides, message) => {
    const team = makeTeam(overrides);
    expect(await ask(team, 'set_gathering_time', { meetAtMs: tonight.getTime() })).toEqual({ ok: false, message });
    expect(team.setMeetTime).not.toHaveBeenCalled();
  });
});

describe('journeys from Siri', () => {
  it('starts the next stop, or the itinerary stop at the requested coordinates', async () => {
    const team = makeTeam();
    expect(await ask(team, 'start_journey')).toEqual({ ok: true, message: '開始前往「公館站」。' });
    await ask(team, 'start_journey', { to: museum.coordinates });
    expect(team.startJourney.mock.calls).toEqual([[station], [museum]]);
  });

  it('asks the leader when a member starts', async () => {
    const team = makeTeam(member);
    expect((await ask(team, 'start_journey')).message).toBe('已請隊長開始前往「公館站」。');
    expect(team.requestStart).toHaveBeenCalledWith(station);
    expect(team.startJourney).not.toHaveBeenCalled();
  });

  it.each([
    ['going', {}, '行程已經開始了。'],
    ['arrived', {}, '大家都到了，請先在 App 完成這一站。'],
    ['ready', { to: park.coordinates }, '這個地點不在行程裡，請先設為集合點。'],
  ] as const)('does not start in phase %s with %j', async (phase, parameters, message) => {
    const team = makeTeam({ phase });
    expect(await ask(team, 'start_journey', parameters)).toEqual({ ok: false, message });
    expect(team.startJourney).not.toHaveBeenCalled();
  });

  it.each<[JourneyStart, string]>([
    ['confirm_switch', '另一段行程正在進行，請在 App 確認是否切換。'],
    [{ saved: Promise.resolve(false) }, '無法確認行程是否已開始，請在 App 查看。'],
  ])('never reports a start that the app did not confirm', async (start, message) => {
    const team = makeTeam({ startJourney: jest.fn(async () => start) });
    expect(await ask(team, 'start_journey')).toEqual({ ok: false, message });
  });

  it('ends only an active journey, and only for the leader', async () => {
    const going = makeTeam({ phase: 'going' });
    expect(await ask(going, 'stop_journey')).toEqual({ ok: true, message: '已結束行程。' });
    const idle = makeTeam();
    expect((await ask(idle, 'stop_journey')).message).toBe('目前沒有進行中的行程。');
    const follower = makeTeam({ ...member, phase: 'going' });
    expect((await ask(follower, 'stop_journey')).message).toBe('只有隊長可以這麼做。');
    expect(idle.endJourney).not.toHaveBeenCalled();
    expect(follower.endJourney).not.toHaveBeenCalled();
  });
});

describe('quick commands from Siri', () => {
  it('sends the same label as the button in the app', async () => {
    const team = makeTeam();
    expect((await ask(team, 'send_quick_command', { command: 'gather' })).ok).toBe(true);
    expect(team.sendCommand).toHaveBeenCalledWith('gather', translate('zh', 'command.gather'));
  });

  it.each([
    [member, 'gather', '這個快捷指令只有隊長可以傳。'],
    [{}, 'need_help', '這個快捷指令是給隊員用的。'],
  ])('refuses a command of the other role', async (overrides, command, message) => {
    const team = makeTeam(overrides);
    expect(await ask(team, 'send_quick_command', { command })).toEqual({ ok: false, message });
    expect(team.sendCommand).not.toHaveBeenCalled();
  });

  it('answers with the app error text when sending fails', async () => {
    const team = makeTeam({ sendCommand: jest.fn().mockRejectedValue(new Error('Network request failed')) });
    const reply = await ask(team, 'send_quick_command', { command: 'gather' });
    expect(reply.ok).toBe(false);
    expect(reply.message).not.toContain('Network request failed');
  });
});

it.each([
  ['unknown_action', {}],
  ['set_gathering_point', { place: { name: '沒有座標' } }],
  ['set_gathering_time', {}],
  ['send_quick_command', {}],
])('rejects %s with %j', async (name, parameters) => {
  expect(await ask(makeTeam(), name, parameters)).toEqual({ ok: false, message: '這個版本的 Hithera 不支援這個操作。' });
});

describe('Swift and TypeScript agreement', () => {
  const ios = (file: string) => readFileSync(resolve(__dirname, '../../ios/Hither', file), 'utf8');
  const keys = (file: string) => [...ios(file).matchAll(/^"(.+?)" = ".+";$/gm)].map(match => match[1]);

  it('offers exactly the fixed quick commands of the app', () => {
    const cases = [...ios('HitherQuickCommand.swift').matchAll(/^ {2}case (\w+)(?: = "(\w+)")?$/gm)].map(match => match[2] ?? match[1]);
    const fixed = [true, false].flatMap(quickCommandGridItems).flatMap(item => (item.kind === 'fixed' ? [item.type] : []));
    expect(cases.sort()).toEqual([...new Set(fixed)].sort());
  });

  it('sends only invocation names that the app understands', async () => {
    const names = ['HitherIntents.swift', 'HitherNavigationSchemas.swift']
      .flatMap(file => [...ios(file).matchAll(/runInHithera\("(\w+)"/g)].map(match => match[1]));
    expect(new Set(names).size).toBe(6);
    const parameters = { place: park, meetAtMs: tonight.getTime(), command: 'gather' };
    for (const name of names) {
      expect((await ask(makeTeam(), name, parameters)).message).not.toBe(translate('zh', 'appIntent.unsupported'));
    }
  });

  it.each(['Localizable.strings', 'AppShortcuts.strings'])('translates every entry of %s', (file) => {
    expect(keys(`zh-Hant.lproj/${file}`)).toEqual(keys(`en.lproj/${file}`));
    expect(keys(`en.lproj/${file}`).length).toBeGreaterThan(0);
  });

  it('translates every Siri phrase', () => {
    const phrases = [...ios('HitherAppShortcuts.swift').matchAll(/"([^"\n]*\\\(\.applicationName\)[^"\n]*)"/g)]
      .map(match => match[1].replace('\\(.applicationName)', '${applicationName}').replace('\\(\\.$command)', '${command}'));
    expect(phrases.length).toBeGreaterThan(0);
    expect(keys('en.lproj/AppShortcuts.strings')).toEqual(expect.arrayContaining(phrases));
  });
});
