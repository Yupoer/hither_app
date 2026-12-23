#!/usr/bin/env node
// Background -> foreground resume benchmark on a Release iOS simulator app (host numbers: use for A/B only).
//   node scripts/sim-verify/resume-bench.mjs --app <Release-iphonesimulator Hither.app> --udid <sim> --label master
//     [--cycles 10] [--bg-seconds 8] [--settle-seconds 4] [--out file.json] [--record DIR] [--no-build] [--location]
// Bundles scripts/sim-verify/resume-entry.tsx into a copy of --app, cycles the app through Settings and back, and records per
// cycle the probe line from the app plus host-side phys_footprint and live MKMapView / AIRMap instance counts.
// --location keeps the app awake with background location while the simulated device drives past the stop, so member, self and
// route inputs change in the background and backgroundCpuMs measures real work.
// --record also writes a visual-verify contact sheet + report.json of every return (needs the visual-verify skill).
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : fallback; };
const flag = name => argv.includes(`--${name}`);
const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BUNDLE_ID = 'app.hither.mobile';
const UDID = opt('udid');
const baseApp = opt('app');
const label = opt('label', 'run');
const cycles = Number(opt('cycles', 10));
const bgSeconds = Number(opt('bg-seconds', 8));
const settleSeconds = Number(opt('settle-seconds', 4));
const recordDir = opt('record');
const workDir = path.join(os.tmpdir(), 'resume-bench', label);
const out = path.resolve(opt('out', path.join(workDir, 'result.json')));
const MAP_CLASSES = ['AIRMap', 'VKMapView', 'RNMapsMapView', 'UIVisualEffectView'];
if (!UDID || !baseApp) {
  console.error('usage: resume-bench.mjs --app <Hither.app> --udid <simulator udid> [--label name]');
  process.exit(2);
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const log = (...parts) => console.error(`[resume-bench ${label}]`, ...parts);
function run(cmd, args, { allowFail = false, cwd } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, maxBuffer: 256 * 1024 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (error && !allowFail) reject(Object.assign(error, { stdout, stderr }));
      else resolve({ stdout, stderr, code: error?.code ?? 0 });
    });
  });
}
const simctl = (...args) => run('xcrun', ['simctl', ...args]);

async function buildApp() {
  const app = path.join(workDir, 'Hither.app');
  if (flag('no-build') && fs.existsSync(app)) return app;
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });
  await run('cp', ['-R', baseApp, app]);
  const js = path.join(workDir, 'resume.js');
  log('export:embed');
  await run(path.join(appRoot, 'node_modules/.bin/expo'), ['export:embed', '--platform', 'ios', '--dev', 'false',
    '--entry-file', 'scripts/sim-verify/resume-entry.tsx', '--bundle-output', js, '--assets-dest', app], { cwd: appRoot });
  await run(path.join(appRoot, 'node_modules/hermes-compiler/hermesc/osx-bin/hermesc'),
    ['-w', '-emit-binary', '-O', '-out', path.join(app, 'main.jsbundle'), js]);
  await run('plutil', ['-replace', 'EXUpdatesEnabled', '-bool', 'NO', path.join(app, 'Expo.plist')]);
  await run('codesign', ['--force', '--deep', '--sign', '-', app]);
  return app;
}

async function install(app) {
  await run('xcrun', ['simctl', 'boot', UDID], { allowFail: true });
  await simctl('bootstatus', UDID, '-b');
  await run('xcrun', ['simctl', 'terminate', UDID, BUNDLE_ID], { allowFail: true });
  await run('xcrun', ['simctl', 'uninstall', UDID, BUNDLE_ID], { allowFail: true });
  await simctl('install', UDID, app);
  await run('xcrun', ['simctl', 'privacy', UDID, 'grant', 'location-always', BUNDLE_ID], { allowFail: true });
  if (flag('location')) await simctl('location', UDID, 'start', '--speed=8', '--interval=1', '25.0600,121.5290', '25.0600,121.5320', '25.0625,121.5320',
    '25.0625,121.5290', '25.0600,121.5290', '25.0600,121.5320', '25.0625,121.5320', '25.0625,121.5290');
  else await run('xcrun', ['simctl', 'location', UDID, 'set', '25.0614,121.5536'], { allowFail: true });
}

const lines = [];
const waiters = new Set();
function startLogStream() {
  const proc = spawn('xcrun', ['simctl', 'spawn', UDID, 'log', 'stream', '--style', 'compact', '--predicate',
    'eventMessage CONTAINS "[resume]" OR eventMessage CONTAINS "[simv]"'], { stdio: ['ignore', 'pipe', 'ignore'] });
  let buffer = '';
  proc.stdout.on('data', chunk => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      const match = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d+)\S*\s.*?(\[(?:resume|simv)\] .*?)['"]?\s*$/.exec(line);
      if (!match) continue;
      const entry = { ts: new Date(match[1].replace(' ', 'T')).getTime(), text: match[2] };
      if (lines.some(seen => seen.ts === entry.ts && seen.text === entry.text)) continue;
      lines.push(entry);
      for (const waiter of [...waiters]) waiter(entry);
    }
  });
  return proc;
}
function waitForLine(predicate, timeoutMs, what) {
  const hit = lines.find(predicate);
  if (hit) return Promise.resolve(hit);
  return new Promise((resolve, reject) => {
    const waiter = entry => {
      if (!predicate(entry)) return;
      clearTimeout(timer);
      waiters.delete(waiter);
      resolve(entry);
    };
    const timer = setTimeout(() => { waiters.delete(waiter); reject(new Error(`timeout waiting for ${what}`)); }, timeoutMs);
    waiters.add(waiter);
  });
}

async function appPid() {
  const { stdout } = await simctl('spawn', UDID, 'launchctl', 'list');
  const row = stdout.split('\n').find(line => line.includes(`UIKitApplication:${BUNDLE_ID}[`));
  const pid = Number(row?.trim().split(/\s+/)[0]);
  return Number.isFinite(pid) && pid > 0 ? pid : null;
}

async function cpuMs(pid) {
  const { stdout } = await run('ps', ['-o', 'cputime=', '-p', String(pid)]);
  const [minutes, seconds] = stdout.trim().split(':').slice(-2).map(Number);
  return Math.round((minutes * 60 + seconds) * 1_000);
}

async function memory(pid) {
  const footprint = await run('footprint', ['-p', String(pid)], { allowFail: true });
  const match = /phys_footprint:\s+([\d.]+)\s*([KMG]B)/.exec(footprint.stdout);
  const scale = { KB: 1 / 1024, MB: 1, GB: 1024 };
  const physFootprintMb = match ? Number((Number(match[1]) * scale[match[2]]).toFixed(1)) : null;
  const heap = await run('heap', [String(pid)], { allowFail: true });
  const instances = {};
  for (const name of MAP_CLASSES) {
    const row = new RegExp(`^\\s*(\\d+)\\s+\\d+\\s+[\\d.]+\\s+${name}\\s+ObjC\\s`, 'm').exec(heap.stdout);
    instances[name] = row ? Number(row[1]) : 0;
  }
  return { physFootprintMb, instances, heapOk: heap.code === 0 };
}

const median = values => {
  const sorted = values.filter(value => typeof value === 'number').sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
function spread(values) {
  const numbers = values.filter(value => typeof value === 'number');
  if (!numbers.length) return null;
  return { median: median(numbers), min: Math.min(...numbers), max: Math.max(...numbers), n: numbers.length };
}

async function startRecorder(file) {
  const proc = spawn('xcrun', ['simctl', 'io', UDID, 'recordVideo', '--codec=h264', '--force', file], { stdio: ['ignore', 'ignore', 'pipe'] });
  const exited = new Promise(resolve => proc.on('exit', resolve));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('recordVideo did not start')), 15_000);
    proc.stderr.on('data', data => { if (String(data).includes('Recording started')) { clearTimeout(timer); resolve(); } });
  });
  return { stop: async () => { proc.kill('SIGINT'); await exited; } };
}

async function buildSheet(raw, foregroundAt) {
  const skill = process.env.VISUAL_VERIFY_DIR ?? path.join(os.homedir(), '.claude/skills/visual-verify');
  const media = await import(path.join(skill, 'scripts/lib/media.mjs'));
  const sync = lines.find(entry => entry.text === '[simv] resume sync');
  const done = lines.find(entry => entry.text === '[simv] resume done');
  const flash = await media.findFlash(raw);
  if (!sync || !flash) return { ok: false, assertions: [{ name: 'marker:sync', pass: false, detail: sync ? 'flash not found' : 'no sync marker' }] };
  const crop = await media.flashCrop(raw, flash.first + 0.02);
  const toRaw = ms => flash.first + (ms - sync.ts) / 1000;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'resume-sheet-'));
  const result = await media.buildScenario({
    scenario: `resume-${label}`, raw, outMp4: path.join(recordDir, `resume-${label}.mp4`),
    sheetPath: path.join(recordDir, `resume-${label}.sheet.png`), tmpDir: tmp,
    sheetTool: await media.ensureSheetTool(path.join(os.tmpdir(), 'resume-bench-bin')), crop,
    trim: { startS: flash.last + 0.12, endS: toRaw(done?.ts ?? foregroundAt.at(-1) + 3_000) + 0.5 },
    events: foregroundAt.map((at, index) => ({ name: `fg${index + 1}`, tRaw: toRaw(at), durationMs: 1_500, probes: [0, 100, 200, 300, 500, 1000] })),
  });
  return result;
}

async function main() {
  const app = await buildApp();
  await install(app);
  const stream = startLogStream();
  await sleep(1_500);
  const recorder = recordDir ? (fs.mkdirSync(recordDir, { recursive: true }), await startRecorder(path.join(workDir, 'raw.mp4'))) : null;
  const rows = [];
  const foregroundAt = [];
  let steady = null;
  try {
    await simctl('launch', '--terminate-running-process', UDID, BUNDLE_ID, '-HitherResumeCycles', String(cycles),
      ...(flag('location') ? ['-HitherResumeLocation', 'YES'] : []));
    const ready = await waitForLine(entry => entry.text.startsWith('[resume] ready'), 60_000, 'ready');
    steady = JSON.parse(ready.text.slice('[resume] ready '.length) || 'null');
    const pid = await appPid();
    const launched = pid ? await memory(pid) : null;
    log(`ready pid=${pid} footprint=${launched?.physFootprintMb}MB heap=${launched?.heapOk}`);
    for (let cycle = 1; cycle <= cycles; cycle++) {
      await sleep(settleSeconds * 1_000);
      const foreground = pid ? await memory(pid) : null;
      await simctl('launch', UDID, 'com.apple.Preferences');
      await sleep(2_000);
      const cpuBefore = pid ? await cpuMs(pid) : null;
      await sleep(bgSeconds * 1_000);
      const backgroundCpuMs = pid ? await cpuMs(pid) - cpuBefore : null;
      const background = pid ? await memory(pid) : null;
      foregroundAt.push(Date.now());
      await simctl('launch', UDID, BUNDLE_ID);
      const probe = await waitForLine(entry => entry.text.startsWith('[resume] cycle ') && JSON.parse(entry.text.slice(15)).cycle === cycle,
        15_000, `cycle ${cycle}`);
      const samePid = (await appPid()) === pid;
      rows.push({ cycle, samePid, foregroundBefore: foreground, background, backgroundCpuMs, ...JSON.parse(probe.text.slice(15)) });
      const row = rows.at(-1);
      log(`cycle ${cycle}: rebuilt=${row.mapRebuilt} readyMs=${row.mapReadyMs} uiFps=${row.native?.uiFps} p95=${row.native?.frameTimeP95Ms}`
        + ` mainDelay=${row.native?.mainThreadDelayMs} cpu=${row.native?.cpuTimeMs} jsMaxGap=${row.js.maxGapMs}`
        + ` bgCpu=${backgroundCpuMs} fixes=${row.locationFixes} bgFootprint=${background?.physFootprintMb} bgMaps=${JSON.stringify(background?.instances)}`);
    }
    if (recorder) await waitForLine(entry => entry.text === '[simv] resume done', 15_000, 'done').catch(error => log(String(error)));
  } finally {
    await recorder?.stop();
    stream.kill('SIGTERM');
  }
  const pick = fn => rows.map(fn);
  const summary = {
    mapRebuilds: rows.filter(row => row.mapRebuilt).length,
    mapReadyMs: spread(pick(row => row.mapReadyMs)),
    uiFps: spread(pick(row => row.native?.uiFps)),
    frameTimeP95Ms: spread(pick(row => row.native?.frameTimeP95Ms)),
    missedFrameRatio: spread(pick(row => row.native?.missedFrameRatio)),
    mainThreadDelayMs: spread(pick(row => row.native?.mainThreadDelayMs)),
    processCpuMsFirstSecond: spread(pick(row => row.native?.cpuTimeMs)),
    jsFirstFrameMs: spread(pick(row => row.js.firstFrameMs)),
    jsMaxGapMs: spread(pick(row => row.js.maxGapMs)),
    jsLongFrames: spread(pick(row => row.js.longFrames)),
    backgroundCpuMs: spread(pick(row => row.backgroundCpuMs)),
    backgroundFootprintMb: spread(pick(row => row.background?.physFootprintMb)),
    foregroundFootprintMb: spread(pick(row => row.foregroundBefore?.physFootprintMb)),
    backgroundMapInstances: Object.fromEntries(MAP_CLASSES.map(name => [name, spread(pick(row => row.background?.instances[name]))])),
    pidStable: rows.every(row => row.samePid),
  };
  let sha = 'unknown';
  try { sha = (await run('git', ['rev-parse', '--short=8', 'HEAD'], { cwd: appRoot })).stdout.trim(); } catch { /* not a checkout */ }
  const sheet = recorder ? await buildSheet(path.join(workDir, 'raw.mp4'), foregroundAt) : null;
  const result = { label, sha, dirty: (await run('git', ['status', '--porcelain', 'src'], { cwd: appRoot })).stdout.trim() !== '',
    host: 'iOS simulator: CPU, GPU and memory are host numbers, use for A/B only', udid: UDID, cycles, bgSeconds, settleSeconds, steady, summary, rows,
    sheet: sheet && { ok: sheet.ok, sheet: sheet.sheet, video: sheet.video?.path, steps: sheet.steps, assertions: sheet.assertions } };
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  if (recordDir) fs.writeFileSync(path.join(recordDir, 'report.json'), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ label, sha, steady, summary }, null, 2));
}

main().catch(error => { console.error(error); process.exit(1); });
