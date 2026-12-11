// node .cursor/skills/verify-hither/scripts/live-realtime.cjs <evidenceParent> [actors=4]
// Live Supabase realtime proof with anonymous production-code clients. Each actor self-deletes at the end.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { fork } = require('node:child_process');
const { parseEnv } = require('node:util');
const assert = require('node:assert/strict');

const mobile = path.resolve(__dirname, '../../../../apps/mobile');
const fileEnv = parseEnv(fs.readFileSync(path.join(mobile, '.env'), 'utf8'));
const runId = `live-${crypto.randomUUID().slice(0, 8)}`;
const directory = path.join(process.argv[2], runId);
fs.mkdirSync(directory, { recursive: true });
const count = Number(process.argv[3] ?? 4);
const report = { runId, directory, startedAt: new Date().toISOString(), actors: [], groupId: null, checks: [], latencies: {}, db: {}, cleanup: [] };
const save = () => fs.writeFileSync(path.join(directory, 'report.json'), JSON.stringify(report, null, 2));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const check = (name, details = {}) => { report.checks.push({ name, ok: true, at: new Date().toISOString(), ...details }); save(); console.log(`PASS ${name}`, Object.keys(details).length ? JSON.stringify(details) : ''); };

const childEnv = {
  PATH: process.env.PATH, HOME: process.env.HOME, TZ: process.env.TZ ?? 'Asia/Taipei',
 
  EXPO_PUBLIC_SUPABASE_URL: fileEnv.EXPO_PUBLIC_SUPABASE_URL,
  EXPO_PUBLIC_SUPABASE_ANON_KEY: fileEnv.EXPO_PUBLIC_SUPABASE_ANON_KEY,
  HITHER_SMOKE_DIR: directory,
};
let seq = 0;
function worker(index) {
  const child = fork(path.join(mobile, 'scripts/location-smoke-worker.cjs'), [], { cwd: mobile, env: { ...childEnv, HITHER_SMOKE_ACTOR: String(index) }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const pending = new Map();
  child.stderr.on('data', d => { if (!String(d).includes('ExperimentalWarning') && !String(d).includes('trace-warnings')) fs.appendFileSync(path.join(directory, 'worker-errors.log'), `[${index}] ${d}`); });
  child.stdout.on('data', d => fs.appendFileSync(path.join(directory, 'worker.log'), `[${index}] ${d}`));
  child.on('message', ({ id, value, error }) => {
    fs.appendFileSync(path.join(directory, 'calls.jsonl'), JSON.stringify({ actor: index, id, at: Date.now(), error, value: value?.state ? '[state]' : value }) + '\n');
    const p = pending.get(id); if (!p) return;
    pending.delete(id); clearTimeout(p.timer);
    error ? p.reject(new Error(`actor ${index}: ${error}`)) : p.resolve(value);
  });
  child.on('exit', () => { for (const p of pending.values()) p.reject(new Error(`actor ${index} exited`)); pending.clear(); });
  return { index, child, call(action, args = {}) {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`actor ${index} ${action} timeout`)); }, 45_000);
      fs.appendFileSync(path.join(directory, 'calls.jsonl'), JSON.stringify({ actor: index, id, at: Date.now(), action, args }) + '\n');
      pending.set(id, { resolve, reject, timer }); child.send({ id, action, args });
    });
  } };
}

async function waitFor(actor, predicate, timeoutMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const snapshot = await actor.call('state');
    if (predicate(snapshot)) return { ms: Date.now() - start, snapshot };
    await sleep(50);
  }
  return { ms: null, snapshot: await actor.call('state') };
}
const stats = list => { const v = list.filter(x => x != null).sort((a, b) => a - b); return { n: v.length, missed: list.length - v.length, min: v[0], p50: v[Math.floor(v.length / 2)], max: v.at(-1) }; };

(async () => {
  console.log(`Evidence: ${directory}`); save();
  const actors = Array.from({ length: count }, (_, i) => worker(i));
  try {
    for (const a of actors) {
      const { userId } = await a.call('auth');
      report.actors.push({ index: a.index, userId }); save();
    }
    check('anonymous real Supabase sessions', { actors: report.actors.length });

    const group = await actors[0].call('create', { name: `QA realtime ${runId}` });
    report.groupId = group.id; save();
    for (const a of actors.slice(1)) await a.call('join', { code: group.inviteCode });
    await Promise.all(actors.map(a => a.call('open', { groupId: group.id })));
    const opened = await Promise.all(actors.map(a => a.call('state')));
    for (const { state, observed } of opened) {
      assert.equal(state.members.length, count);
      assert(observed.statuses.includes('SUBSCRIBED'), JSON.stringify(observed.statuses));
    }
    const ready = await Promise.all(actors.map(a => waitFor(a, s => s.observed.system.some(m => m.extension === 'postgres_changes' && m.status === 'ok'), 20_000)));
    report.postgresReadyMs = ready.map(r => r.ms); save();
    assert(ready.every(r => r.ms != null), 'every client got Subscribed to PostgreSQL');
    check('leader created, members joined by invite code, every client SUBSCRIBED to Realtime and postgres_changes', { members: count, postgresReadyMs: report.postgresReadyMs });

    const locationLatencies = []; const viaRealtime = [];
    for (let round = 0; round < 3; round++) {
      for (const mover of actors) {
        const lat = 25 + mover.index * 0.01 + round * 0.0001 + Math.random() * 0.00001;
        const before = await Promise.all(actors.map(a => a.call('state')));
        const capturedAt = Date.now();
        const sent = await mover.call('upload', { lat, capturedAt });
        assert.equal(sent.confirmed, true, 'upload acknowledged by server');
        const moverId = report.actors[mover.index].userId;
        const results = await Promise.all(actors.filter(a => a !== mover).map(async a => {
          const r = await waitFor(a, s => Date.parse(s.state.members.find(m => m.userId === moverId)?.capturedAt ?? 0) >= capturedAt);
          const prior = before[a.index].observed;
          const after = r.snapshot?.observed;
          return { observer: a.index, ms: r.ms, realtimeEvents: after ? after.locations - prior.locations : null, pulls: after ? after.reads - prior.reads : null, ...(r.ms == null ? { raw: after?.raw?.slice(-3), system: after?.system, statuses: after?.statuses, seen: r.snapshot?.state?.members?.find(m => m.userId === moverId), expected: { lat, capturedAt } } : {}) };
        }));
        for (const r of results) { locationLatencies.push(r.ms); viaRealtime.push(r.pulls === 0 && r.realtimeEvents > 0); }
        report.latencies[`location r${round} a${mover.index}`] = results; save();
      }
    }
    report.latencies.locationSummary = stats(locationLatencies); save();
    assert(locationLatencies.every(ms => ms != null), 'every observer saw every move');
    check('every location move reached every peer', { ...report.latencies.locationSummary, deliveredWithoutPull: viaRealtime.filter(Boolean).length, total: viaRealtime.length });

    let rows, mismatch, dbStart = Date.now();
    do {
      rows = await actors[1].call('table', { table: 'member_locations' });
      assert.equal(rows.error, null, rows.error);
      const views = await Promise.all(actors.map(a => a.call('state')));
      mismatch = [];
      for (const row of rows.data) for (const [i, { state }] of views.entries()) {
        const m = state.members.find(x => x.userId === row.user_id);
        if (!m || m.coordinates?.latitude !== row.latitude || m.coordinates?.longitude !== row.longitude) mismatch.push({ observer: i, user: row.user_id, db: [row.latitude, row.captured_at], client: [m?.coordinates?.latitude, m?.capturedAt] });
      }
      if (mismatch.length) await sleep(500);
    } while (mismatch.length && Date.now() - dbStart < 15_000);
    report.db.member_locations = rows.data; report.db.mismatch = mismatch; report.db.convergeMs = Date.now() - dbStart; save();
    assert.deepEqual(mismatch, [], 'every client view equals DB');
    check('member_locations rows in DB equal every client view', { rows: rows.data.length, convergeMs: report.db.convergeMs });

    const before = await Promise.all(actors.map(a => a.call('state')));
    const t0 = Date.now();
    const stopTitle = 'Dummy smoke stop';
    await actors[0].call('add');
    const itin = await Promise.all(actors.slice(1).map(async a => {
      const r = await waitFor(a, s => s.state.destinations.some(d => d.title === stopTitle));
      return { observer: a.index, ms: r.ms, sinceWrite: r.ms == null ? null : Date.now() - t0, itineraryEvents: r.snapshot ? r.snapshot.observed.itinerary - before[a.index].observed.itinerary : null };
    }));
    report.latencies.itinerary = itin; save();
    assert(itin.every(r => r.ms != null && r.itineraryEvents > 0), JSON.stringify(itin));
    const items = await actors[2].call('table', { table: 'itinerary_items', columns: 'id,title,group_id' });
    report.db.itinerary_items = items.data; save();
    assert(items.data.some(i => i.title === stopTitle), 'stop row exists in DB');
    check('itinerary add reached every peer via Realtime and exists in DB', stats(itin.map(r => r.ms)));

    for (const a of actors) for (const table of ['gather_point_requests', 'coordination_requests']) await a.call('listen', { table });
    for (const a of actors) await a.call('listen', { table: 'coordination_responses', filter: null });
    const awaitTable = async (observers, table, match, sinceMs) => Promise.all(observers.map(async a => {
      const r = await waitFor(a, s => (s.observed.tables?.[table] ?? []).some(ev => ev.at >= sinceMs && match(ev)));
      return { observer: a.index, ms: r.ms };
    }));
    report.messages = {};
    const text = `QA ping ${runId}`;
    let t = Date.now();
    await actors[1].call('command', { message: text });
    const recipients = actors.filter(a => a.index !== 1);
    const pushRows = await Promise.all(recipients.map(async a => {
      const start = Date.now();
      while (Date.now() - start < 15_000) {
        const r = await a.call('table', { table: 'core_notification_outbox', columns: 'target_user_id,delivery_status,payload,created_at' });
        const mine = (r.data ?? []).find(row => row.target_user_id === report.actors[a.index].userId && row.payload?.message === text);
        if (mine) return { observer: a.index, ms: Date.now() - t, status: mine.delivery_status };
        await sleep(200);
      }
      return { observer: a.index, ms: null };
    }));
    report.messages.command = { pushRows, realtimeCommandRows: recipients.map(() => null) }; save();
    assert(pushRows.every(r => r.ms != null && r.status === 'attempted'), JSON.stringify(pushRows));
    check('member quick message queued as push to every other member (DB outbox, push not device-verified)', stats(pushRows.map(r => r.ms)));

    t = Date.now();
    await actors[3].call('workflow', { kind: 'request' });
    report.messages.request = await awaitTable([actors[0]], 'gather_point_requests', ev => ev.type === 'INSERT', t);
    const pendingRequests = await actors[0].call('workflow', { kind: 'requests' });
    report.messages.requestRows = pendingRequests; save();
    assert(report.messages.request.every(r => r.ms != null), JSON.stringify(report.messages.request));
    check('member gathering request reached leader via Realtime', stats(report.messages.request.map(r => r.ms)));

    t = Date.now();
    const vote = await actors[0].call('workflow', { kind: 'voteCreate' });
    const voteId = vote?.id ?? vote?.request?.id;
    report.messages.vote = await awaitTable(actors.slice(1), 'coordination_requests', ev => ev.type === 'INSERT', t);
    save();
    assert(report.messages.vote.every(r => r.ms != null), JSON.stringify(report.messages.vote));
    check('leader vote reached every member via Realtime', stats(report.messages.vote.map(r => r.ms)));

    t = Date.now();
    for (const a of actors.slice(1)) await a.call('workflow', { kind: 'vote', id: voteId, option: 'keep' });
    report.messages.responses = await awaitTable([actors[0]], 'coordination_responses', () => true, t);
    const tally = await actors[0].call('workflow', { kind: 'votes', id: voteId });
    report.messages.tally = tally; save();
    assert(report.messages.responses.every(r => r.ms != null), JSON.stringify(report.messages.responses));
    assert.equal((Array.isArray(tally) ? tally : tally?.responses ?? []).length, count - 1, JSON.stringify(tally));
    check('member votes reached leader via Realtime and tally matches DB', { responses: count - 1, ms: report.messages.responses[0].ms });

    report.passed = true;
  } catch (error) {
    report.passed = false; report.error = error.stack ?? String(error); save();
    console.error('FAIL', error.message);
    process.exitCode = 1;
  } finally {
    for (const a of [...actors].reverse()) {
      try { report.cleanup.push({ index: a.index, ...(await a.call('cleanup')) }); }
      catch (e) { report.cleanup.push({ index: a.index, error: e.message }); process.exitCode = 1; }
      a.child.kill();
    }
    report.finishedAt = new Date().toISOString(); save();
    console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, cleaned: report.cleanup.filter(c => c.deleted).length, report: path.join(directory, 'report.json') }));
  }
})();
