import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '../../..');
const MOBILE = join(ROOT, 'apps/mobile');
const SUPABASE_CLI = 'supabase@3.3.0';
const PROJECT_REF = 'htqrucnjafhhvxdqslbv';
const TELEMETRY_GOALS = ['stability', 'core-sync', 'resume-smoothness', 'thermal'];
const JOURNEY_GOALS = ['location-freshness', 'background-radio'];
const GOALS = ['north-star', ...JOURNEY_GOALS, ...TELEMETRY_GOALS];

const unmeasured = (goal, reason) => ({ goal, status: 'unmeasured', reason });

function queryProduction(file) {
  const run = spawnSync(
    `npx --yes ${SUPABASE_CLI} db query --remote=${PROJECT_REF} --read-only --agent no --output-format json --file scripts/goals/${file}`,
    { cwd: ROOT, encoding: 'utf8', shell: true },
  );
  if (run.status !== 0) return { error: run.stdout.match(/"code":\s*"(\w+)"/)?.[1] ?? `exit ${run.status}` };
  return { rows: JSON.parse(run.stdout) };
}

function measureNorthStar() {
  const { rows, error } = queryProduction('north-star.sql');
  if (error) return [unmeasured('north-star', `navigation tables query failed: ${error}`)];
  const [{ value, n, users, full_gatherings, gatherings, window }] = rows;
  return [{ goal: 'north-star', status: 'measured', value, unit: 'teams', n, users,
    fullGatherings: full_gatherings, gatherings, window, testTeams: 'included' }];
}

function measureTelemetry() {
  const { rows, error } = queryProduction('performance-events.sql');
  if (error) return TELEMETRY_GOALS.map(goal => unmeasured(goal, `performance_events query failed: ${error}`));
  return rows.map(({ goal, value, n, users, window }) => n === 0
    ? unmeasured(goal, `no samples in ${window}`)
    : { goal, status: 'measured', value, unit: 'ratio', n, users, window });
}

function longestMovingGapSeconds(receivedAt, startMs, scenario) {
  const { backgroundMinutes, stationaryMinutes: [pauseStart, pauseEnd] } = scenario;
  const minutes = receivedAt.map(at => (at - startMs) / 60_000)
    .filter(minute => minute >= 0 && minute < backgroundMinutes)
    .sort((a, b) => a - b);
  const longest = (from, to) => {
    const marks = [from, ...minutes.filter(minute => minute > from && minute < to), to];
    return Math.max(...marks.slice(1).map((mark, index) => mark - marks[index]));
  };
  return Math.round(60 * Math.max(longest(0, pauseStart), longest(pauseEnd, backgroundMinutes)));
}

function measureJourney() {
  const scratch = mkdtempSync(join(tmpdir(), 'hither-goals-'));
  try {
    const output = join(scratch, 'journey.json');
    const evidence = join(scratch, 'evidence');
    const run = spawnSync(process.execPath, ['test/headless/bench-background-journey.cjs', output], {
      cwd: MOBILE, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, HITHER_HEADLESS_EVIDENCE: evidence },
    });
    if (run.status !== 0) {
      const reason = run.stderr.split('\n').find(line => /Error/.test(line))?.trim() ?? `exit ${run.status}`;
      return JOURNEY_GOALS.map(goal => unmeasured(goal, `bench-background-journey failed: ${reason}`));
    }
    const { scenario, backgroundHour } = JSON.parse(readFileSync(output, 'utf8'));
    const world = readdirSync(evidence).find(name => name.startsWith('world-'));
    const backend = JSON.parse(readFileSync(join(evidence, world, 'backend.json'), 'utf8'));
    const startMs = backend.now - scenario.resumeWindowMs - scenario.backgroundMinutes * 60_000;
    const receipts = new Map(backend.locationReceipts);
    const gaps = Object.values(scenario.devices).map(actorId => longestMovingGapSeconds(
      backend.locationEvents.filter(([, event]) => event.actorId === actorId)
        .map(([id]) => Date.parse(receipts.get(id).receivedAt)), startMs, scenario));
    const hours = Object.values(backgroundHour).map(device => device.all);
    const n = hours.length;
    const window = `simulated ${scenario.backgroundMinutes} min iOS background journey`;
    const errors = hours.reduce((total, hour) => total + hour.backendErrors, 0);
    return [
      { goal: 'location-freshness', status: 'measured', value: Math.max(...gaps), unit: 'seconds', n, errors, window },
      { goal: 'background-radio', status: 'measured', value: Math.max(...hours.map(hour => hour.perHour.radioWakeWindowsWithSocket)),
        unit: 'radio wake windows per hour', n, errors, window,
        backendCallsPerHour: Math.max(...hours.map(hour => hour.perHour.backendCalls)) },
    ];
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const requested = process.argv.slice(2);
const unknown = requested.filter(goal => !GOALS.includes(goal));
if (unknown.length) {
  console.error(`Unknown goal: ${unknown.join(', ')}. Use: ${GOALS.join(', ')}`);
  process.exit(2);
}
const wanted = requested.length ? requested : GOALS;
const needs = goals => goals.some(goal => wanted.includes(goal));
const goals = [
  ...(needs(['north-star']) ? measureNorthStar() : []),
  ...(needs(JOURNEY_GOALS) ? measureJourney() : []),
  ...(needs(TELEMETRY_GOALS) ? measureTelemetry() : []),
].filter(({ goal }) => wanted.includes(goal));
const commit = spawnSync('git', ['rev-parse', '--short=8', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
console.log(JSON.stringify({ measuredAt: new Date().toISOString(), commit, goals }, null, 2));
process.exitCode = goals.every(goal => goal.status === 'measured') ? 0 : 1;
