import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Runs the gates of .github/workflows/ci.yml on this machine. A full pass writes a receipt for the
// tree and publishes it as commit statuses, which the CI `scope` job accepts instead of re-running.

const root = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]$/, '');
const app = path.join(root, 'apps/mobile');
export const ATTESTATION_CONTEXT = 'ci-local-attestation';
const IMAGE = 'hither-ci-local';
const SUPABASE = 'supabase@2.109.1';
const SUPABASE_PROJECT = 'hither_ci_local';

/** Every `run:` step of every gate job, and where it runs locally. test-ci-meta keeps this equal to ci.yml. */
export const CI_STEPS = {
  'fast-gate': {
    'Workflow rules and CI metadata': 'host',
    'Fast gate (TypeScript 7, Oxlint type-aware, ESLint rules Oxlint lacks)': 'host',
    'Repository contract checks': 'host',
  },
  'workflow-tooling': { 'Verify workflow tooling': 'linux' },
  'node-tests': { 'Node tests shard ${{ matrix.shard }}/13': 'host' },
  'formal-meta': {
    'Check inline formal-sync scope': 'host',
    'Download pinned TLA tools': 'image',
    'Verify location sync model and real source replay': 'linux',
    'Test meta (L1 map + L2 anti-fake)': 'host',
    'Shard merge contract and expected test list': 'host',
    'Related node tests and changed functions ≥85%': 'host',
  },
  'mobile-checks': {
    'Component tests (jest-expo)': 'host',
    'Verify iOS runtime alignment': 'host',
    'Expo dependency check (version drift = Expo Go crashes)': 'host',
    'Expo doctor': 'host',
    'HTTPS recovery browser behavior': 'host',
  },
  backend: {
    'SQL function source of truth (replayed catalog patches, no new ones)': 'linux',
    'Strip migration BOM for local supabase CLI': 'linux',
    'Scheduled navigation pre-migration upgrade regression': 'linux',
    'All Supabase SQL regressions (PGlite pgTAP + native PostgreSQL dblink/concurrency)': 'database',
  },
};

export function ciRunSteps(workflow) {
  const jobs = {};
  for (const block of workflow.replace(/\r\n/g, '\n').split(/^jobs:\n/m)[1].split(/^(?=  [\w-]+:\n)/m)) {
    const job = block.match(/^  ([\w-]+):/)?.[1];
    if (!job) continue;
    jobs[job] = {};
    for (const step of block.split(/^(?=      - )/m).slice(1)) {
      const run = step.match(/^(?:      - |        )run: (\|\n(?:(?:          .*)?\n)*|.+)/m)?.[1];
      if (!run) continue;
      const name = step.match(/^      - name: (.+)$/m)?.[1] ?? run.trim();
      jobs[job][name] = run.startsWith('|') ? run.slice(2).replace(/^ {10}/gm, '') : run;
    }
  }
  return jobs;
}

const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
const git = (...args) => execFileSync('git', args, { cwd: root, env: cleanEnv, encoding: 'utf8' }).trim();

function receiptDirectory() {
  return path.resolve(root, git('rev-parse', '--git-common-dir'), 'hither-ci-local');
}

function dirtyFiles() {
  return git('status', '--porcelain', '--untracked-files=normal');
}

function acquireLock(directory) {
  const lock = path.join(directory, 'run.lock');
  try {
    fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const holder = Number(fs.readFileSync(lock, 'utf8'));
    let alive = true;
    try { process.kill(holder, 0); } catch (probe) { alive = probe.code === 'EPERM'; }
    if (alive) throw new Error(`another ci:local run (pid ${holder}) holds ${lock}; wait for it to finish`);
    fs.writeFileSync(lock, String(process.pid));
  }
  return () => fs.rmSync(lock, { force: true });
}

async function runSuite({ sha, base, logs }) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'hither-ci-local-'));
  const env = { ...cleanEnv, CI: 'true', RUNNER_TEMP: scratch.replaceAll('\\', '/') };
  const bash = process.platform === 'win32' ? path.resolve(git('--exec-path'), '../../../bin/bash.exe') : 'bash';
  const ci = ciRunSteps(fs.readFileSync(path.join(root, '.github/workflows/ci.yml'), 'utf8'));
  const block = (job, name) => {
    const script = ci[job]?.[name];
    if (!script) throw new Error(`ci.yml has no run step "${name}" in job ${job}`);
    return script;
  };
  const results = [];

  function execute(command, args, output, options = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, { cwd: root, env, ...options, stdio: ['ignore', output, output] });
      child.on('error', reject);
      child.on('close', status => (status === 0 ? resolve() : reject(new Error(`exit ${status}`))));
    });
  }

  async function step(label, body) {
    const log = path.join(logs, `${label.replace(/[^\w.-]+/g, '-')}.log`);
    // MSYS tools such as tee fail on an append-only Windows handle, so each step shares one write handle.
    const output = fs.openSync(log, 'w');
    const started = Date.now();
    let failure;
    try {
      await body(output);
    } catch (error) {
      failure = error;
    }
    fs.closeSync(output);
    if (failure) fs.appendFileSync(log, `\n${failure.stack ?? failure}\n`);
    const seconds = Math.round((Date.now() - started) / 100) / 10;
    results.push({ label, seconds, passed: !failure, log });
    console.log(`ci:local ${failure ? 'FAILED' : 'passed'} ${seconds}s  ${label}`);
    if (failure) throw failure;
  }

  const host = (job, name, extra = {}, cwd = app) => step(`${job} ${name}`, log =>
    execute(bash, ['-eo', 'pipefail', '-c', block(job, name)], log, { cwd, env: { ...env, ...extra } }));

  async function gateLane() {
    for (const name of Object.keys(CI_STEPS['fast-gate'])) await host('fast-gate', name, {}, root);
  }

  async function nodeLane() {
    const coverage = { NODE_TEST_MODE: 'full', COVERAGE_BASE: base, COVERAGE_THRESHOLD: '85' };
    await host('verify', 'Test meta (L1 map + L2 anti-fake)', { META_PARENT: '' });
    fs.rmSync(path.join(app, 'test-artifacts/shards'), { recursive: true, force: true });
    const name = 'Node tests shard ${{ matrix.shard }}/13';
    const outcomes = await Promise.allSettled([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map(shard => step(`node-tests shard ${shard}`, log => {
      const script = block('node-tests', name).replaceAll('${{ matrix.shard }}', String(shard));
      // One Jest worker per shard: each also forks headless actors, and more of them miss wall-clock deadlines in 16 GB.
      const isolated = script
        .replace('--jest-max-workers 2', '--jest-max-workers 1')
        .replace('--artifact-dir test-artifacts/shard', `--artifact-dir test-artifacts/shards/${shard}`);
      if (isolated === script) throw new Error('the CI shard command no longer names --artifact-dir test-artifacts/shard');
      return execute(bash, ['-eo', 'pipefail', '-c', isolated], log, { cwd: app, env: { ...env, ...coverage } });
    })));
    if (outcomes.some(outcome => outcome.status === 'rejected')) throw new Error('node shards failed');
    await host('verify', 'Node tests and changed functions ≥85%', coverage);
  }

  async function mobileLane() {
    await host('mobile-checks', 'Component tests (jest-expo)', { NODE_OPTIONS: '--experimental-vm-modules' });
    await host('mobile-checks', 'Verify iOS runtime alignment');
    await host('mobile-checks', 'Expo dependency check (version drift = Expo Go crashes)');
    await host('mobile-checks', 'Expo doctor');
    await host('mobile-checks', 'HTTPS recovery browser behavior', {}, root);
  }

  async function linuxLane() {
    const container = `${IMAGE}-${process.pid}`;
    const docker = (log, ...args) => execute('docker', args, log);
    const inside = (log, script, extra = []) => docker(log, 'exec', '-e', 'CI=true', '-e', 'RUNNER_TEMP=/cache',
      ...extra, '-w', '/work', container, 'bash', '-eo', 'pipefail', '-c', script);
    const bundle = path.join(scratch, 'source.bundle');
    try {
      await step('linux setup', async log => {
        await docker(log, 'build', '-q', '-t', IMAGE, path.join(root, 'tools/ci/local'));
        await execute('git', ['bundle', 'create', bundle, 'HEAD', 'refs/remotes/origin/master'], log);
        await docker(log, 'run', '-d', '--rm', '--name', container,
          '-v', `${bundle}:/source.bundle:ro`,
          '-v', `${path.join(app, 'node_modules/typescript')}:/deps/typescript:ro`,
          '-v', 'hither-ci-local-deno:/root/.cache/deno',
          '-v', 'hither-ci-local-cache:/cache',
          IMAGE, 'sleep', '3600');
        await docker(log, 'exec', container, 'bash', '-eo', 'pipefail', '-c', [
          'git clone -q /source.bundle /work',
          'cd /work',
          `git checkout -q ${sha}`,
          `git update-ref refs/remotes/origin/master ${base}`,
          'mkdir -p apps/mobile/node_modules',
          'ln -s /deps/typescript apps/mobile/node_modules/typescript',
        ].join('\n'));
      });
      for (const [job, names] of Object.entries(CI_STEPS)) {
        for (const [name, where] of Object.entries(names)) {
          if (where !== 'linux') continue;
          await step(`${job} ${name}`, log => inside(log, block(job, name),
            job === 'verify' ? ['-e', 'TLA2TOOLS_JAR=/opt/tla2tools.jar'] : []));
        }
      }
    } finally {
      spawnSync('docker', ['rm', '-f', container], { stdio: 'ignore' });
    }
  }

  async function databaseLane() {
    const copy = path.join(scratch, 'database');
    const name = 'All Supabase SQL regressions (PGlite pgTAP + native PostgreSQL dblink/concurrency)';
    const supabase = (log, ...args) => execute('bun', ['x', SUPABASE, ...args], log, { cwd: copy });
    let started = false;
    try {
      await step('database LF copy', async log => {
        fs.mkdirSync(copy);
        await execute('git', ['-c', 'core.autocrlf=false', 'archive', '--format=tar', '-o', path.join(scratch, 'source.tar'), sha], log);
        await execute('tar', ['-xf', '../source.tar'], log, { cwd: copy });
        await execute(process.execPath, ['supabase/scripts/strip-migration-bom.mjs'], log, { cwd: copy });
        // A separate project id and ports leave any developer stack and its data alone.
        const config = path.join(copy, 'supabase/config.toml');
        fs.writeFileSync(config, fs.readFileSync(config, 'utf8')
          .replace(/^project_id = .*$/m, `project_id = "${SUPABASE_PROJECT}"`)
          .replace(/^(\s*(?:port|shadow_port|inspector_port)\s*=\s*)(\d+)/gm, (_, key, port) => `${key}${Number(port) + 1000}`));
      });
      await step('database supabase db start', async log => {
        await supabase(log, 'stop', '--no-backup');
        started = true;
        await supabase(log, 'db', 'start');
      });
      await step('database gen types drift', async log => {
        const types = path.join(scratch, 'supabase-gen-types.ts');
        const output = fs.openSync(types, 'w');
        const generated = spawnSync('bun', ['x', SUPABASE, 'gen', 'types', 'typescript', '--local', '--schema', 'public'],
          { cwd: copy, env, stdio: ['ignore', output, 'pipe'] });
        fs.closeSync(output);
        if (generated.status !== 0) throw new Error(`supabase gen types failed: ${generated.stderr}`);
        await execute(process.execPath, ['supabase/scripts/gen-database-types.mjs', '--check-supabase-drift', types], log, { cwd: copy });
      });
      await step('database pgTAP and RLS', log => {
        const tests = fs.readdirSync(path.join(copy, 'supabase/tests'), { recursive: true })
          .map(file => `supabase/tests/${file.replaceAll('\\', '/')}`)
          .filter(file => file.endsWith('.test.sql'))
          .sort();
        if (!tests.length) throw new Error('no *.test.sql files found');
        return supabase(log, 'test', 'db', '--local', ...tests);
      });
      const races = [...block('backend', name).matchAll(/^node (supabase\/tests\/\S+\.mjs)$/gm)].map(match => match[1]);
      if (!races.length) throw new Error('ci.yml lists no concurrency regressions');
      for (const race of races) {
        await step(`database ${path.basename(race)}`, log => execute('docker', ['run', '--rm',
          '--network', `container:supabase_db_${SUPABASE_PROJECT}`,
          '-v', `${path.join(copy, 'supabase')}:/work/supabase:ro`,
          '-e', 'HITHER_TEST_DB_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres',
          '-w', '/work', IMAGE, 'node', race], log));
      }
    } finally {
      if (started) spawnSync('bun', ['x', SUPABASE, 'stop', '--no-backup'], { cwd: copy, env, stdio: 'ignore' });
    }
  }

  const docker = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { env, stdio: 'ignore' }).status === 0;
  try {
    await step('install locked dependencies', log =>
      execute(bash, ['scripts/install-mobile-dependencies.sh'], log));
    // The database lane runs concurrency tests in the image that the linux lane builds.
    const containers = async () => {
      const linux = linuxLane();
      const [first, second] = await Promise.allSettled([linux, databaseLane()]);
      if (first.status === 'rejected' || second.status === 'rejected') throw new Error('container lanes failed');
    };
    await Promise.allSettled([gateLane(), mobileLane(), ...(docker ? [containers()] : [])]);
    // The headless suites have wall-clock deadlines and time out when they share the CPU with the other lanes.
    await Promise.allSettled([nodeLane()]);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  return { results, docker };
}

function publish(sha, receipt) {
  const gh = args => execFileSync('gh', ['api', ...args], { cwd: root, env: cleanEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const description = `tree=${receipt.tree} host=${receipt.host} local CI passed`.slice(0, 140);
  gh(['-X', 'POST', `repos/{owner}/{repo}/statuses/${sha}`, '-f', 'state=success',
    '-f', `context=${ATTESTATION_CONTEXT}`, '-f', `description=${description}`]);
  console.log(`ci:local posted ${ATTESTATION_CONTEXT} on ${sha}`);
}

function onGitHub(sha) {
  return spawnSync('gh', ['api', `repos/{owner}/{repo}/commits/${sha}`, '--silent'], { cwd: root, env: cleanEnv, stdio: 'ignore' }).status === 0;
}

async function main(args) {
  for (const arg of args) {
    if (!['--pre-push', '--push', '--force'].includes(arg)) throw new Error(`unknown option ${arg}`);
  }
  const hook = args.includes('--pre-push');
  const sha = git('rev-parse', 'HEAD');
  const tree = git('rev-parse', 'HEAD^{tree}');
  const directory = receiptDirectory();
  fs.mkdirSync(directory, { recursive: true });
  const receiptFile = path.join(directory, `${tree}.json`);
  const clean = !dirtyFiles();
  if (!clean && !hook) {
    console.error(`ci:local needs a clean tree; commit or remove:\n${dirtyFiles()}`);
    return 1;
  }

  let receipt = clean && !args.includes('--force') && fs.existsSync(receiptFile)
    ? JSON.parse(fs.readFileSync(receiptFile, 'utf8')) : null;
  if (receipt) {
    console.log(`ci:local tree ${tree} already passed at ${receipt.finishedAt}`);
  } else {
    const release = acquireLock(directory);
    try {
      git('fetch', '-q', 'origin', 'master');
      const base = git('rev-parse', 'origin/master');
      const logs = path.join(app, 'test-artifacts/ci-local');
      fs.mkdirSync(logs, { recursive: true });
      const started = Date.now();
      const { results, docker } = await runSuite({ sha, base, logs });
      const seconds = Math.round((Date.now() - started) / 100) / 10;
      console.log(`ci:local wall time ${seconds}s`);
      const failed = results.filter(result => !result.passed);
      if (failed.length) {
        for (const result of failed) {
          console.error(`\n--- ${result.label} (${result.log}) ---\n${fs.readFileSync(result.log, 'utf8').slice(-6000)}`);
        }
        console.error(`ci:local failed: ${failed.map(result => result.label).join('; ')}`);
        return 1;
      }
      if (!docker) {
        console.error('ci:local NOT attested: Docker is not running, so the workflow tooling, Deno, PGlite, formal, '
          + 'pgTAP, RLS and concurrency gates did not run. Start Docker Desktop and run `bun run ci:local` again. '
          + 'CI on GitHub runs the full suite for this commit.');
        return hook ? 0 : 1;
      }
      if (!clean || dirtyFiles() || git('rev-parse', 'HEAD') !== sha) {
        console.error(`ci:local NOT attested: the checkout ${clean ? 'changed during the run' : 'had uncommitted files'}.`);
        return hook ? 0 : 1;
      }
      receipt = { tree, sha, base, host: os.hostname(), finishedAt: new Date().toISOString(), seconds,
        steps: results.map(({ label, seconds }) => ({ label, seconds })) };
      fs.writeFileSync(receiptFile, JSON.stringify(receipt, null, 2) + '\n');
      console.log(`ci:local passed; receipt ${receiptFile}`);
    } finally {
      release();
    }
  }

  // A status needs the commit on GitHub, which is not yet true inside pre-push.
  if (hook) return 0;
  if (args.includes('--push')) {
    if (git('rev-parse', '--abbrev-ref', 'HEAD') === 'master') throw new Error('--push publishes a branch, never master');
    execFileSync('git', ['push', '-u', 'origin', 'HEAD'], { cwd: root, env: cleanEnv, stdio: 'inherit' });
  }
  if (!onGitHub(sha)) {
    console.log('ci:local: this commit is not on GitHub yet. Run `bun run ci:local --push` to push it and publish the result.');
    return 0;
  }
  publish(sha, receipt);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
