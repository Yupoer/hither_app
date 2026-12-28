import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript';

const mobileSrcDir = resolve(__dirname, '..');
const sendPushDir = resolve(__dirname, '../../../../supabase/functions/send-push');

function collectProductionSourceFiles(dir: string): { path: string; source: string }[] {
  const results: { path: string; source: string }[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === '__tests__' || entry === 'node_modules') continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...collectProductionSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      results.push({
        path: relative(mobileSrcDir, full).replace(/\\/g, '/'),
        source: readFileSync(full, 'utf8'),
      });
    }
  }
  return results;
}

function findScheduleLocalNotificationViolations(
  files: { path: string; source: string }[],
): { callers: string[]; violations: string[] } {
  const callers: string[] = [];
  const violations: string[] = [];

  for (const file of files) {
    if (file.path === 'native/notifications.ts') continue;
    const callRegex = /scheduleLocalNotificationAt\s*\(/g;
    const matches = [...file.source.matchAll(callRegex)];
    if (matches.length === 0) continue;

    callers.push(file.path);

    if (!file.source.includes('isRemotePushRegistered')) {
      violations.push(`${file.path}: missing isRemotePushRegistered gate`);
    }
    if (!/!\s*remotePushRegistered|!\s*isRemotePushRegistered\s*\(\)/.test(file.source)) {
      violations.push(`${file.path}: scheduleLocalNotificationAt is not guarded against active remote push`);
    }

    for (const match of matches) {
      const start = match.index ?? 0;
      const windowSlice = file.source.slice(start, start + 600);
      if (!/\beventId\b/.test(windowSlice)) {
        violations.push(`${file.path}: scheduleLocalNotificationAt call missing aligned eventId in payload`);
      }
    }
  }

  return { callers, violations };
}

function findApnsCollapseViolations(apnsSource: string, indexSource: string): string[] {
  const violations: string[] = [];
  if (!/collapseId\?:\s*string/.test(apnsSource)) {
    violations.push('apns.ts: AlertPayload missing optional collapseId');
  }
  if (!apnsSource.includes('"apns-collapse-id"')) {
    violations.push('apns.ts: buildAlertRequest missing apns-collapse-id header');
  }
  if (!indexSource.includes('collapseIdFromPayload')) {
    violations.push('send-push/index.ts: missing collapseIdFromPayload import/usage');
  }
  if (!/sendApns\([\s\S]*?collapseId/.test(indexSource)) {
    violations.push('send-push/index.ts: sendApns call missing collapseId');
  }
  return violations;
}

function findDeviceTokenDedupeViolations(
  indexSource: string,
  notificationServiceSource: string,
): string[] {
  const violations: string[] = [];
  if (!/from\("push_tokens"\)[\s\S]*?\.select\("[^"]*device_id[^"]*updated_at[^"]*"\)/.test(indexSource)) {
    violations.push('send-push/index.ts: loadTokenRows must select device_id and updated_at');
  }
  if (!indexSource.includes('dedupeDeviceTokenRows')) {
    violations.push('send-push/index.ts: loadTokenRows missing dedupeDeviceTokenRows per (user_id, device_id)');
  }
  if (!/from\('push_tokens'\)[\s\S]*?\.delete\(\)[\s\S]*?\.eq\('device_id',\s*deviceId\)[\s\S]*?\.neq\('token',\s*token\)/.test(notificationServiceSource)) {
    violations.push('NotificationService.ts: savePushToken missing stale rotated token cleanup for (user_id, device_id)');
  }
  return violations;
}

describe('F1 dual-schedule & duplicate push static contract guard', () => {
  const productionFiles = collectProductionSourceFiles(mobileSrcDir);
  const apnsSource = readFileSync(join(sendPushDir, 'apns.ts'), 'utf8');
  const indexSource = readFileSync(join(sendPushDir, 'index.ts'), 'utf8');
  const notificationServiceSource = readFileSync(
    join(mobileSrcDir, 'api/services/NotificationService.ts'),
    'utf8',
  );

  it('enforces isRemotePushRegistered gate and aligned eventId on every scheduleLocalNotificationAt caller', () => {
    const { callers, violations } = findScheduleLocalNotificationViolations(productionFiles);
    expect(callers).toContain('screens/MapScreen/hooks/useMeetTimeEditor.ts');
    expect(violations).toEqual([]);
  });

  it('rejects un-gated or eventId-less scheduleLocalNotificationAt callers', () => {
    const ungated = findScheduleLocalNotificationViolations([
      {
        path: 'screens/BadCaller.ts',
        source: `
          export function bad() {
            void notifications.scheduleLocalNotificationAt({ title: 'T', body: 'B', data: { kind: 'meetTimeWarn' } }, new Date());
          }
        `,
      },
    ]);
    expect(ungated.violations).toEqual([
      'screens/BadCaller.ts: missing isRemotePushRegistered gate',
      'screens/BadCaller.ts: scheduleLocalNotificationAt is not guarded against active remote push',
      'screens/BadCaller.ts: scheduleLocalNotificationAt call missing aligned eventId in payload',
    ]);

    const missingEventId = findScheduleLocalNotificationViolations([
      {
        path: 'screens/HalfFixedCaller.ts',
        source: `
          import { isRemotePushRegistered } from '../state/usePushRegistration';
          export function halfFixed() {
            if (!isRemotePushRegistered()) {
              void notifications.scheduleLocalNotificationAt({ title: 'T', data: { kind: 'meetTimeWarn' } }, new Date());
            }
          }
        `,
      },
    ]);
    expect(missingEventId.violations).toEqual([
      'screens/HalfFixedCaller.ts: scheduleLocalNotificationAt call missing aligned eventId in payload',
    ]);
  });

  it('enforces APNs apns-collapse-id header and catches its removal', () => {
    expect(findApnsCollapseViolations(apnsSource, indexSource)).toEqual([]);

    const brokenApns = apnsSource.replace('"apns-collapse-id"', '"x-removed"');
    expect(findApnsCollapseViolations(brokenApns, indexSource)).toContain(
      'apns.ts: buildAlertRequest missing apns-collapse-id header',
    );
  });

  it('enforces per-(user_id, device_id) token dedupe on server and client and catches removal', () => {
    expect(findDeviceTokenDedupeViolations(indexSource, notificationServiceSource)).toEqual([]);

    const brokenIndex = indexSource.replaceAll('dedupeDeviceTokenRows', 'passthroughRows');
    expect(findDeviceTokenDedupeViolations(brokenIndex, notificationServiceSource)).toContain(
      'send-push/index.ts: loadTokenRows missing dedupeDeviceTokenRows per (user_id, device_id)',
    );

    const brokenClient = notificationServiceSource.replace(".neq('token', token)", '');
    expect(findDeviceTokenDedupeViolations(indexSource, brokenClient)).toContain(
      'NotificationService.ts: savePushToken missing stale rotated token cleanup for (user_id, device_id)',
    );
  });
});

type QueryResult = { data: unknown; error: Error | null };
type QueryResolver = (query: Query) => QueryResult | PromiseLike<QueryResult>;
type Handler = (request: Request) => Promise<Response>;

class Query implements PromiseLike<QueryResult> {
  columns = '';
  operation = 'select';
  updateValues: Record<string, unknown> | null = null;
  filters: { op: string; column: string; value: unknown }[] = [];

  constructor(
    readonly table: string,
    private readonly execute: QueryResolver,
    readonly rpcArgs: Record<string, unknown> = {},
  ) {}

  select(columns: string) { this.columns = columns; return this; }
  eq(column: string, value: unknown) { this.filters.push({ op: 'eq', column, value }); return this; }
  in(column: string, value: unknown) { this.filters.push({ op: 'in', column, value }); return this; }
  gt(column: string, value: unknown) { this.filters.push({ op: 'gt', column, value }); return this; }
  not(column: string, op: string, value: unknown) { this.filters.push({ op: `not.${op}`, column, value }); return this; }
  order() { return this; }
  limit() { return this; }
  maybeSingle() { return this; }
  update(values: Record<string, unknown>) { this.operation = 'update'; this.updateValues = values; return this; }
  delete() { this.operation = 'delete'; return this; }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2> {
    return Promise.resolve().then(() => this.execute(this)).then(onfulfilled, onrejected);
  }
}

function loadSendPush(
  resolveQuery: QueryResolver,
  deadStartTokens = new Set<string>(),
) {
  const queries: Query[] = [];
  const sends: { kind: string; token: string; payload: Record<string, unknown> }[] = [];
  let handler: Handler = async () => { throw new Error('handler not registered'); };
  const environment: Record<string, string> = {
    SUPABASE_URL: 'https://fixture.supabase.test',
    SUPABASE_SERVICE_ROLE_KEY: 'fixture-admin-key',
    PUSH_WEBHOOK_SECRET: 'fixture-secret',
    APNS_KEY: 'fixture-key',
    APNS_KEY_ID: 'fixture-key-id',
    APNS_TEAM_ID: 'fixture-team',
    APNS_BUNDLE_ID: 'app.hither.mobile',
  };
  const client = {
    from: (table: string) => new Query(table, (q) => { queries.push(q); return resolveQuery(q); }),
    rpc: (name: string, args: Record<string, unknown>) => new Query(name, (q) => { queries.push(q); return resolveQuery(q); }, args),
  };
  const loaded = new Map<string, Record<string, unknown>>();
  const messages = jest.requireActual<Record<string, unknown>>('../../../../supabase/functions/send-push/messages.ts');

  function load(filename: string): Record<string, unknown> {
    const cached = loaded.get(filename);
    if (cached) return cached;
    const exports: Record<string, unknown> = {};
    loaded.set(filename, exports);
    const compiled = transpileModule(readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
      fileName: filename,
    }).outputText;
    runInNewContext(compiled, {
      exports,
      Request,
      Response,
      TextEncoder,
      Error,
      console: { error: jest.fn(), warn: jest.fn() },
      Deno: {
        env: { get: (key: string) => environment[key] },
        serve: (cb: Handler) => { handler = cb; },
      },
      require: (specifier: string) => {
        if (specifier === 'https://esm.sh/@supabase/supabase-js@2') return { createClient: () => client };
        if (specifier === './messages.ts') return messages;
        if (!specifier.startsWith('./')) throw new Error(`unexpected import ${specifier}`);
        return load(resolve(dirname(filename), specifier));
      },
    }, { filename });
    if (filename === join(sendPushDir, 'apns.ts')) {
      Object.assign(exports, {
        providerToken: jest.fn(async () => 'jwt-token'),
        sendApns: async (_cfg: unknown, _jwt: string, token: string, payload: Record<string, unknown>) => {
          sends.push({ kind: 'alert', token, payload });
          return { token, status: 200, dead: false };
        },
        sendLiveActivityStartApns: async (_cfg: unknown, _jwt: string, token: string, payload: Record<string, unknown>) => {
          sends.push({ kind: 'start', token, payload });
          const dead = deadStartTokens.has(token);
          return { token, status: dead ? 410 : 200, dead };
        },
        sendLiveActivityApns: async (_cfg: unknown, _jwt: string, token: string, payload: Record<string, unknown>) => {
          sends.push({ kind: 'update', token, payload });
          return { token, status: 200, dead: false };
        },
        sendBackgroundLocationRefresh: async (_cfg: unknown, _jwt: string, token: string, payload: Record<string, unknown>) => {
          sends.push({ kind: 'refresh', token, payload });
          return { token, status: 200, dead: false };
        },
      });
    }
    return exports;
  }

  const indexExports = load(join(sendPushDir, 'index.ts'));
  const apnsExports = load(join(sendPushDir, 'apns.ts'));
  return {
    indexExports,
    apnsExports,
    queries,
    sends,
    send: (payload: Record<string, unknown>) =>
      handler(new Request('https://fixture.test/send-push', {
        method: 'POST',
        headers: { 'x-hither-webhook-secret': 'fixture-secret' },
        body: JSON.stringify(payload),
      })),
  };
}

describe('send-push F1 dedupe + apns-collapse-id + D2 meet_warning push-to-start', () => {
  it('dedupes stale rotated device tokens per (user_id, device_id), sets collapseId, and sends D2 meet_warning push-to-start', async () => {
    const futureMeetAt = new Date(Date.now() + 5 * 60_000).toISOString();
    const app = loadSendPush((query) => {
      if (query.operation === 'update' && query.table === 'device_live_activity_tokens') {
        return { data: null, error: null };
      }
      switch (query.table) {
        case 'memberships':
          return {
            data: [
              { user_id: 'u-leader', role: 'leader', subgroup_id: null, solo: false, status: 'active' },
              { user_id: 'u-member', role: 'follower', subgroup_id: null, solo: false, status: 'active' },
              { user_id: 'u-active-la', role: 'follower', subgroup_id: null, solo: false, status: 'active' },
            ],
            error: null,
          };
        case 'profiles':
          return query.columns === 'nickname'
            ? { data: { nickname: 'Alex' }, error: null }
            : {
              data: [
                { id: 'u-leader', avatar: '🦊', avatar_color: '#5FB36B' },
                { id: 'u-member', avatar: '🐑', avatar_color: '#4C6FFF' },
                { id: 'u-active-la', avatar: '🐻', avatar_color: '#F59E0B' },
              ],
              error: null,
            };
        case 'notification_preferences':
          return { data: [], error: null };
        case 'current_push_member_ids':
          return {
            data: (query.rpcArgs.p_user_ids as string[]).map((user_id) => ({ user_id })),
            error: null,
          };
        case 'push_tokens':
          return {
            data: [
              { user_id: 'u-leader', device_id: 'dev-1', token: 'old-rotated-token', platform: 'ios', updated_at: '2026-07-01T10:00:00Z' },
              { user_id: 'u-leader', device_id: 'dev-1', token: 'fresh-device-token', platform: 'ios', updated_at: '2026-07-02T10:00:00Z' },
              { user_id: 'u-leader', device_id: 'dev-2', token: 'ipad-token', platform: 'ios', updated_at: '2026-07-01T10:00:00Z' },
              { user_id: 'u-member', device_id: 'dev-m1', token: 'member-token', platform: 'ios', updated_at: '2026-07-02T10:00:00Z' },
            ],
            error: null,
          };
        case 'device_live_activity_tokens':
          return {
            data: [
              { user_id: 'u-leader', device_id: 'dev-1', push_to_start_token: 'pts-leader', accent_hex: '#FF6B4A' },
              { user_id: 'u-member', device_id: 'dev-m1', push_to_start_token: 'pts-dead', accent_hex: null },
              { user_id: 'u-active-la', device_id: 'dev-a1', push_to_start_token: 'pts-already-active', accent_hex: '#123456' },
            ],
            error: null,
          };
        case 'live_activity_sessions':
          return { data: [{ user_id: 'u-active-la' }], error: null };
        case 'groups':
          return { data: { name: '新竹一日遊' }, error: null };
        default:
          throw new Error(`unexpected query ${query.operation} on ${query.table}`);
      }
    }, new Set(['pts-dead']));

    const response = await app.send({
      category: 'meet_warning',
      group_id: 'g-1',
      sender_id: 'u-leader',
      destination_id: 'dest-puding',
      title: '埔頂路',
      meet_at: futureMeetAt,
      minutes: 5,
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      sent: 3,
      liveActivitySent: 1,
      liveActivityTotal: 2,
      pruned: 1,
    });

    const alertSends = app.sends.filter((s) => s.kind === 'alert');
    expect(alertSends.map((s) => s.token).sort()).toEqual([
      'fresh-device-token',
      'ipad-token',
      'member-token',
    ]);
    for (const send of alertSends) {
      expect(send.payload.collapseId).toBe(`mw:dest-puding:${Date.parse(futureMeetAt)}`);
    }

    const startSends = app.sends.filter((s) => s.kind === 'start');
    expect(startSends.map((s) => s.token)).toEqual(['pts-leader', 'pts-dead']);
    expect(startSends[0].payload).toEqual({
      timestamp: expect.any(Number),
      attributesType: 'HitherGroupAttributes',
      attributes: { groupName: '新竹一日遊' },
      contentState: {
        destinationId: 'dest-puding',
        status: 'meet_countdown',
        phase: 'meetCountdown',
        gatheringTitle: '埔頂路',
        meetTimeMs: Date.parse(futureMeetAt),
        progress: 0,
        distanceMeters: 0,
        gatheredCount: 0,
        memberCount: 3,
        accentHex: '#FF6B4A',
        memberEmojis: ['🦊', '🐑', '🐻'],
        memberColors: ['#5FB36B', '#4C6FFF', '#F59E0B'],
        memberArrived: [false, false, false],
      },
    });

    const pruneQuery = app.queries.find(
      (q) => q.table === 'device_live_activity_tokens' && q.operation === 'update',
    );
    expect(pruneQuery?.updateValues).toEqual({
      push_to_start_token: null,
      live_activities_enabled: false,
    });
    expect(pruneQuery?.filters).toContainEqual({
      op: 'in',
      column: 'push_to_start_token',
      value: ['pts-dead'],
    });
  });

  it('buildAlertRequest attaches apns-collapse-id <= 64 ASCII chars only when non-empty', () => {
    const { apnsExports } = loadSendPush(() => ({ data: [], error: null }));
    const buildAlertRequest = apnsExports.buildAlertRequest as (
      cfg: Record<string, string>,
      jwt: string,
      token: string,
      payload: Record<string, unknown>,
    ) => { init: { headers: Record<string, string> } };
    const cfg = { key: 'k', keyId: 'kid', teamId: 'tid', bundleId: 'app.hither.mobile', env: 'production' };

    const withCollapse = buildAlertRequest(cfg, 'jwt', 'tok', {
      title: 'T',
      body: 'B',
      collapseId: `mw:${'a'.repeat(80)}`,
    });
    expect(withCollapse.init.headers['apns-collapse-id']).toHaveLength(64);

    const withoutCollapse = buildAlertRequest(cfg, 'jwt', 'tok', {
      title: 'T',
      body: 'B',
    });
    expect(withoutCollapse.init.headers['apns-collapse-id']).toBeUndefined();
  });
});
