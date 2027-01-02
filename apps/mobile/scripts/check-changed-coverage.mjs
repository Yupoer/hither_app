/**
 * Gate: function coverage ≥ THRESHOLD on production source files changed vs base.
 *
 * Env:
 *   COVERAGE_BASE   git ref (default: origin/master, or origin/$GITHUB_BASE_REF)
 *   COVERAGE_THRESHOLD  0–100 (default: 85)
 *
 * --full-node-tests runs the full default suite even without qualifying sources.
 * Standalone mode skips successfully when no qualifying source changed.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { observeShadowPlan } from '../../../scripts/ci-shadow-plan.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(appRoot, '../..');
const fullNodeTests = process.argv.slice(2).includes('--full-node-tests');
const relatedNodeTests = process.argv.slice(2).includes('--related-node-tests');
if (fullNodeTests && relatedNodeTests) throw new Error('--full-node-tests and --related-node-tests are exclusive');
const ciMode = fullNodeTests || relatedNodeTests;
const options = new Map();
const flags = new Set(['--full-node-tests', '--related-node-tests', '--plan-only', '--verify-shard']);
for (let i = 2; i < process.argv.length; i += 1) {
  const arg = process.argv[i];
  if (flags.has(arg)) continue;
  if (!['--artifact-dir', '--jest-max-workers', '--jest-cache-directory', '--shard', '--merge-shards', '--expected-tests'].includes(arg) ||
      !process.argv[i + 1]) {
    throw new Error(`Unknown or missing option: ${arg}`);
  }
  options.set(arg, process.argv[++i]);
}
const workers = options.get('--jest-max-workers');
if (workers !== undefined && !/^[1-9]\d*$/.test(workers)) throw new Error('--jest-max-workers must be a positive integer');
const shard = options.has('--shard') ? /^([1-9]\d*)\/([1-9]\d*)$/.exec(options.get('--shard')) : null;
if (options.has('--shard') && (!shard || Number(shard[1]) > Number(shard[2]))) throw new Error('--shard must be <index>/<count>');
const mergeShardDirs = options.get('--merge-shards')?.split(',');
if ((shard || mergeShardDirs) && !fullNodeTests) throw new Error('--shard and --merge-shards require --full-node-tests');
if (shard && mergeShardDirs) throw new Error('--shard and --merge-shards are exclusive');
const artifactDir = path.resolve(appRoot, options.get('--artifact-dir') || 'test-artifacts');
const rawResultPath = path.join(artifactDir, 'node-jest.raw.json');
const receiptPath = path.join(artifactDir, 'node-receipt.json');
const coverageDir = options.has('--artifact-dir') ? path.join(artifactDir, 'coverage') : path.join(appRoot, 'coverage-changed');
const shadowPlanPath = path.join(artifactDir, 'ci-shadow-plan.json');
let diffMode = 'triple-dot';
if (ciMode) {
  fs.rmSync(coverageDir, { recursive: true, force: true });
  fs.mkdirSync(artifactDir, { recursive: true });
  for (const file of [rawResultPath, receiptPath, shadowPlanPath, ...['headless-scenarios.raw.json', 'headless-scenarios.json', 'headless-scenarios.md'].map(file => path.join(artifactDir, file))]) fs.rmSync(file, { force: true });
}
const threshold = Number(process.env.COVERAGE_THRESHOLD || 85);
if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) {
  console.error('[coverage:changed] threshold must be finite and between 0 and 100');
  process.exit(2);
}

const EXCLUDE_DIR_RE =
  /(?:^|\/)(assets|__tests__|__mocks__|types|constants|i18n|theme|styles)(?:\/|$)/i;
const EXCLUDE_FILE_RE = /\.(d\.ts|styles?\.ts|styles?\.tsx)$/i;

function resolveBase() {
  if (process.env.COVERAGE_BASE) return process.env.COVERAGE_BASE;
  if (process.env.GITHUB_BASE_REF) return `origin/${process.env.GITHUB_BASE_REF}`;
  return 'origin/master';
}

function git(args, cwd = repoRoot) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function listChangedFiles(base) {
  // Ensure base exists when possible (CI with fetch-depth: 0).
  try {
    git(['rev-parse', '--verify', base]);
  } catch {
    try {
      git(['fetch', '--no-tags', 'origin', base.replace(/^origin\//, ''), '--depth=1']);
    } catch {
      /* continue; diff may still work against local master */
    }
  }

  let out = '';
  try {
    out = git(['diff', '--name-only', `${base}...HEAD`]);
  } catch {
    try {
      out = git(['diff', '--name-only', `${base}`, 'HEAD']);
      diffMode = 'endpoints';
    } catch (e) {
      console.error('[coverage:changed] git diff failed:', e.message || e);
      process.exit(2);
    }
  }
  return out
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function toAppRel(repoRel) {
  const norm = repoRel.replace(/\\/g, '/');
  const prefix = 'apps/mobile/';
  if (!norm.startsWith(prefix)) return null;
  return norm.slice(prefix.length);
}

function isGateSource(appRel) {
  if (!appRel.startsWith('src/')) return false;
  if (!/\.(ts|tsx)$/.test(appRel)) return false;
  if (appRel.includes('__tests__')) return false;
  if (EXCLUDE_DIR_RE.test(appRel)) return false;
  if (EXCLUDE_FILE_RE.test(appRel)) return false;
  // Pure UI TSX often not exercised by node jest runner — skip unless .ts logic module.
  if (appRel.endsWith('.tsx') && !appRel.includes('/hooks/') && !appRel.includes('/services/')) {
    return false;
  }
  return true;
}

function digest(file) {
  try {
    return createHash('sha256').update(fs.readFileSync(path.join(appRoot, file))).digest('hex');
  } catch {
    return null;
  }
}

function sourceIdentity(base) {
  const resolve = (ref) => {
    try {
      const value = git(['rev-parse', '--verify', ref]);
      return /^[a-f0-9]{40}$/.test(value) ? value : null;
    } catch {
      return null;
    }
  };
  const runNumber = (value) => /^\d+$/.test(value || '') ? value : null;
  return {
    baseSha: resolve(base),
    headSha: resolve('HEAD'),
    treeSha: resolve('HEAD^{tree}'),
    diffMode,
    nodeVersion: process.version,
    configSha256: digest('jest.config.js'),
    lockSha256: digest('package-lock.json'),
    runId: runNumber(process.env.GITHUB_RUN_ID),
    runAttempt: runNumber(process.env.GITHUB_RUN_ATTEMPT),
  };
}

function readSuites() {
  const raw = JSON.parse(fs.readFileSync(rawResultPath, 'utf8'));
  if (typeof raw.success !== 'boolean' || !Array.isArray(raw.testResults)) throw new Error('invalid Jest results');
  const cases = [];
  const suites = raw.testResults.map((result) => {
    if (typeof result.name !== 'string' || !['passed', 'failed', 'pending'].includes(result.status) ||
        !Array.isArray(result.assertionResults)) throw new Error('invalid Jest suite');
    const relative = path.relative(repoRoot, result.name).split(path.sep).join('/');
    if (path.isAbsolute(relative) || relative.startsWith('../') || !relative || /[\x00-\x1f\x7f]/.test(relative)) {
      throw new Error('suite outside repository');
    }
    const counts = { passed: 0, failed: 0, pending: 0, todo: 0 };
    for (const assertion of result.assertionResults) {
      const status = assertion.status === 'disabled' ? 'pending' : assertion.status;
      if (!Object.hasOwn(counts, status)) throw new Error('invalid Jest case status');
      if (typeof assertion.fullName !== 'string') throw new Error('invalid Jest case name');
      cases.push([relative, assertion.fullName, status]);
      counts[status] += 1;
    }
    return { runner: 'node-jest', path: relative, status: result.status, counts };
  });
  if (new Set(suites.map(suite => suite.path)).size !== suites.length) throw new Error('duplicate Jest suites');
  return { success: raw.success, suites, suiteCaseDigest: createHash('sha256').update(JSON.stringify(cases.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))).digest('hex') };
}

const jestBin = path.join(appRoot, 'node_modules/jest/bin/jest.js');

function runJest(args) {
  return spawnSync(process.execPath, [jestBin, ...args], {
    cwd: appRoot,
    encoding: 'utf8',
    // Stream diagnostics so spawnSync cannot exhaust its output buffer before coverage is written.
    stdio: 'inherit',
    env: process.env,
  });
}

function runShard(changed, identity) {
  const [, index, count] = shard;
  const r = runJest(['--silent', `--shard=${index}/${count}`, '--json', `--outputFile=${path.relative(appRoot, rawResultPath)}`,
    ...(workers ? ['--maxWorkers', workers] : []),
    ...(changed.length ? ['--coverage', '--coverageDirectory', coverageDir, '--coverageReporters=json',
      ...changed.flatMap((f) => ['--collectCoverageFrom', f])] : [])]);
  fs.writeFileSync(path.join(artifactDir, 'shard.json'), JSON.stringify({ index: Number(index), count: Number(count),
    treeSha: identity.treeSha, eligibleAppPaths: changed }, null, 2) + '\n');
  // Shard results cross jobs as artifacts, so only the fields the merge reads leave the runner.
  let slimRaw = null;
  if (fs.existsSync(rawResultPath)) {
    const raw = JSON.parse(fs.readFileSync(rawResultPath, 'utf8'));
    slimRaw = { success: raw.success, startTime: raw.startTime,
      testResults: raw.testResults.map((result) => ({ name: result.name, status: result.status,
        ...(result.testExecError ? { testExecError: true } : {}),
        assertionResults: result.assertionResults.map(({ status, fullName }) => ({ status, fullName })) })) };
    fs.writeFileSync(rawResultPath, JSON.stringify(slimRaw));
  }
  if (r.error || r.signal || r.status !== 0) {
    console.error(`[coverage:changed] shard ${index}/${count} failed:`, r.error?.message || r.signal || r.status);
    return Number.isInteger(r.status) && r.status > 0 ? r.status : 1;
  }
  if (process.argv.includes('--verify-shard') && slimRaw) {
    // Verify in-shard: (1) ran exactly the deterministic ShardSequencer slice, (2) every scenario case in this shard passed.
    const listed = spawnSync(process.execPath, [jestBin, '--listTests', '--json', `--shard=${index}/${count}`], {
      cwd: appRoot, encoding: 'utf8', env: process.env,
    });
    if (listed.status !== 0) {
      console.error(`[coverage:changed] shard ${index}/${count} --listTests failed`);
      return 1;
    }
    const expected = JSON.stringify([...JSON.parse(listed.stdout)].sort());
    const actual = JSON.stringify(slimRaw.testResults.map((res) => res.name).sort());
    if (actual !== expected) {
      console.error(`[coverage:changed] shard ${index}/${count} did not run its exact assigned suites`);
      return 1;
    }
    const scenarioMatrix = JSON.parse(fs.readFileSync(path.join(appRoot, 'test/headless/functional-scenarios.json'), 'utf8'));
    const suiteBySuffix = new Map(slimRaw.testResults.map((res) => [path.relative(appRoot, res.name).replaceAll('\\', '/'), res]));
    let checked = 0;
    for (const family of scenarioMatrix.families) {
      if (family.gap) { console.error(`[coverage:changed] scenario family gap: ${family.id}`); return 1; }
      for (const scenario of family.cases || []) {
        const suite = suiteBySuffix.get(scenario.file);
        if (!suite) continue;
        for (const platform of scenario.platforms) {
          const matches = (suite.assertionResults || []).filter((res) =>
            res.fullName.includes(scenario.pattern) &&
            (platform === 'mixed' || new RegExp(`\\b${platform}\\b`, 'i').test(res.fullName)));
          if (suite.status !== 'passed' || suite.testExecError || !matches.length || !matches.every((res) => res.status === 'passed')) {
            console.error(`[coverage:changed] shard ${index}/${count} scenario failed/missing: ${family.id} ${scenario.file} (${platform}) / ${scenario.pattern}`);
            return 1;
          }
          checked += 1;
        }
      }
    }
    console.log(`[coverage:changed] shard ${index}/${count} verified exact suites (${slimRaw.testResults.length}) + ${checked} scenario case(s)`);
  }
  return 0;
}

function mergeShards(changed, identity) {
  try {
    const shards = mergeShardDirs.map((directory) => {
      const root = path.resolve(appRoot, directory);
      return { root, meta: JSON.parse(fs.readFileSync(path.join(root, 'shard.json'), 'utf8')),
        results: JSON.parse(fs.readFileSync(path.join(root, 'node-jest.raw.json'), 'utf8')) };
    });
    const count = shards.length;
    const indexes = shards.map((s) => s.meta.index).sort((a, b) => a - b);
    if (shards.some((s) => s.meta.count !== count) || indexes.some((value, i) => value !== i + 1)) {
      throw new Error(`shards must be exactly 1..${count} of one split`);
    }
    if (shards.some((s) => s.meta.treeSha !== identity.treeSha)) throw new Error('shard ran a different tree');
    if (shards.some((s) => JSON.stringify(s.meta.eligibleAppPaths) !== JSON.stringify(changed))) {
      throw new Error('shard collected coverage for different sources');
    }
    const testResults = shards.flatMap((s) => s.results.testResults);
    let expectedList;
    if (options.has('--expected-tests')) {
      expectedList = JSON.parse(fs.readFileSync(path.resolve(appRoot, options.get('--expected-tests')), 'utf8'));
    } else {
      const listed = spawnSync(process.execPath, [jestBin, '--listTests', '--json'], { cwd: appRoot, encoding: 'utf8', env: process.env });
      if (listed.status !== 0) throw new Error('jest --listTests failed');
      expectedList = JSON.parse(listed.stdout);
    }
    const expected = JSON.stringify([...expectedList].sort());
    if (JSON.stringify(testResults.map((result) => result.name).sort()) !== expected) {
      throw new Error('shards did not run exactly the listed suites');
    }
    fs.writeFileSync(rawResultPath, JSON.stringify({ success: shards.every((s) => s.results.success === true),
      startTime: Math.min(...shards.map((s) => s.results.startTime)), testResults }));
    if (changed.length) {
      const load = createRequire(path.join(appRoot, 'package.json'));
      const [libCoverage, libReport, reports] = ['istanbul-lib-coverage', 'istanbul-lib-report', 'istanbul-reports'].map((name) => load(name));
      const coverageMap = libCoverage.createCoverageMap({});
      for (const s of shards) coverageMap.merge(JSON.parse(fs.readFileSync(path.join(s.root, 'coverage/coverage-final.json'), 'utf8')));
      const context = libReport.createContext({ dir: coverageDir, coverageMap });
      for (const reporter of ['json-summary', 'text-summary']) reports.create(reporter).execute(context);
    }
    return { status: 0 };
  } catch (error) {
    return { status: 1, error };
  }
}

function loadCoreSmokeSuites() {
  const smokePath = path.join(appRoot, 'test/core-smoke-tests.json');
  const suites = JSON.parse(fs.readFileSync(smokePath, 'utf8'));
  if (!Array.isArray(suites) || suites.length === 0) throw new Error('core-smoke-tests.json must list at least one suite');
  for (const suite of suites) {
    if (typeof suite !== 'string' || !fs.existsSync(path.join(appRoot, suite))) {
      throw new Error(`core smoke suite missing: ${suite}`);
    }
  }
  return suites;
}

function selectRelatedSuites(allAppChanged) {
  const smokeSuites = loadCoreSmokeSuites();
  const existingAppFiles = allAppChanged.filter((f) => fs.existsSync(path.join(appRoot, f)));
  const deletedCodeFiles = allAppChanged.filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !fs.existsSync(path.join(appRoot, f)));
  if (deletedCodeFiles.length > 0 || existingAppFiles.length === 0) {
    return { fallbackFull: true, reason: deletedCodeFiles.length > 0 ? 'deleted-code-file' : 'no-existing-app-files', smokeSuites };
  }
  const listed = spawnSync(process.execPath, [jestBin, '--listTests', '--json', '--findRelatedTests', ...existingAppFiles], {
    cwd: appRoot,
    encoding: 'utf8',
    env: process.env,
  });
  if (listed.error || listed.signal || listed.status !== 0) {
    throw new Error(`jest --findRelatedTests failed: ${listed.error?.message || listed.signal || listed.status}`);
  }
  const parsed = JSON.parse(listed.stdout);
  if (!Array.isArray(parsed)) throw new Error('jest --listTests --findRelatedTests returned non-array');
  const relatedSuites = parsed.map((abs) => path.relative(appRoot, abs).split(path.sep).join('/'));
  const selectedSuites = [...new Set([...relatedSuites, ...smokeSuites])].sort();
  return { fallbackFull: false, relatedSuites, smokeSuites, selectedSuites };
}

function main() {
  const base = resolveBase();
  const rawChanged = listChangedFiles(base);
  const allAppChanged = rawChanged.map(toAppRel).filter(Boolean);
  const changed = allAppChanged.filter(isGateSource);

  console.log(`[coverage:changed] base=${base} threshold=${threshold}%`);
  if (changed.length === 0 && !ciMode) {
    console.log('[coverage:changed] no qualifying changed source files — skip (ok)');
    return 0;
  }

  console.log(`[coverage:changed] ${changed.length} file(s):`);
  for (const f of changed) console.log(`  - ${f}`);
  fs.rmSync(coverageDir, { recursive: true, force: true });
  const identity = ciMode ? sourceIdentity(base) : null;
  if (process.argv.includes('--plan-only')) {
    fs.mkdirSync(artifactDir, { recursive: true });
    fs.writeFileSync(path.join(artifactDir, 'node-plan.json'), JSON.stringify({ identity,
      mode: changed.length ? 'full-coverage' : 'full-plain', coverage: { eligibleAppPaths: changed, threshold } }, null, 2) + '\n');
    return 0;
  }
  if (shard) return runShard(changed, identity);
  if (ciMode) {
    const shadowPlan = observeShadowPlan({ identity, eligibleAppPaths: changed, git });
    fs.writeFileSync(shadowPlanPath, JSON.stringify(shadowPlan, null, 2) + '\n');
  }
  let relatedSelection = null;
  if (relatedNodeTests) {
    try {
      relatedSelection = selectRelatedSuites(allAppChanged);
      if (relatedSelection.fallbackFull) {
        console.log(`[coverage:changed] related-mode fallback to full suite (${relatedSelection.reason})`);
      } else {
        console.log(`[coverage:changed] related mode: ${relatedSelection.relatedSuites.length} related + ${relatedSelection.smokeSuites.length} smoke = ${relatedSelection.selectedSuites.length} suite(s)`);
      }
    } catch (error) {
      console.error('[coverage:changed] related test selection failed:', error.message);
      fs.writeFileSync(receiptPath, JSON.stringify({
        schemaVersion: 1, identity, mode: changed.length ? 'related-coverage' : 'related-plain',
        status: 'failed', exitCode: 1, reason: 'related-selection-failed', suites: [], suiteEvidence: 'unavailable',
        otherRunnerCases: 'unavailable', coverage: { eligibleAppPaths: changed, threshold },
      }, null, 2) + '\n');
      return 1;
    }
  }
  const useRelated = Boolean(relatedSelection && !relatedSelection.fallbackFull);
  const receiptMode = useRelated
    ? (changed.length ? 'related-coverage' : 'related-plain')
    : (changed.length ? 'full-coverage' : 'full-plain');
  const receipt = ciMode ? {
    schemaVersion: 1, identity, mode: receiptMode,
    ...(useRelated ? { selection: { relatedCount: relatedSelection.relatedSuites.length, smokeCount: relatedSelection.smokeSuites.length, selectedCount: relatedSelection.selectedSuites.length } } : {}),
    status: 'failed', exitCode: 1, suites: [], suiteEvidence: 'unavailable',
    otherRunnerCases: 'unavailable', coverage: { eligibleAppPaths: changed, threshold },
  } : null;
  const finish = (code, reason) => {
    if (receipt) {
      receipt.status = code === 0 ? 'passed' : 'failed';
      receipt.exitCode = code;
      receipt.reason = reason;
      fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
    }
    return code;
  };

  const args = useRelated ? [
    'jest',
    '--silent',
    '--runTestsByPath',
    ...relatedSelection.selectedSuites,
    ...(changed.length ? [
      '--coverage',
      '--coverageDirectory',
      coverageDir,
      '--coverageReporters=json-summary',
      '--coverageReporters=text-summary',
      ...changed.flatMap((f) => ['--collectCoverageFrom', f]),
    ] : []),
  ] : changed.length ? [
    'jest',
    ...(!workers ? ['--runInBand'] : []),
    '--silent',
    ...(!ciMode ? ['--forceExit'] : []),
    '--coverage',
    '--coverageDirectory',
    coverageDir,
    '--coverageReporters=json-summary',
    '--coverageReporters=text-summary',
    ...changed.flatMap((f) => ['--collectCoverageFrom', f]),
    ...(!ciMode ? ['--passWithNoTests'] : []),
  ] : ['jest'];
  if (workers) args.push('--maxWorkers', workers);
  if (options.has('--jest-cache-directory')) args.push('--cacheDirectory', path.resolve(appRoot, options.get('--jest-cache-directory')));
  if (ciMode) args.push('--json', `--outputFile=${path.relative(appRoot, rawResultPath)}`);

  const r = mergeShardDirs ? mergeShards(changed, identity) : runJest(args.slice(1));
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  let suiteError = false;
  if (receipt) {
    try {
      const result = readSuites();
      receipt.suites = result.suites;
      receipt.suiteCaseDigest = result.suiteCaseDigest;
      receipt.suiteEvidence = 'available';
      suiteError = !result.success || result.suites.length === 0 ||
        result.suites.some(suite => suite.status === 'failed' || suite.counts.failed > 0) ||
        result.suites.reduce((sum, suite) => sum + suite.counts.passed, 0) === 0;
    } catch {
      suiteError = true;
    }
  }
  if (mergeShardDirs && r.status !== 0) {
    console.error('[coverage:changed] invalid shards:', r.error.message);
    return finish(1, 'invalid-shards');
  }
  if (r.error || r.signal || r.status !== 0) {
    console.error('[coverage:changed] Jest failed:', r.error?.message || r.signal || r.status);
    return finish(Number.isInteger(r.status) && r.status > 0 ? r.status : 1, 'jest-failed');
  }
  if (suiteError) {
    console.error('[coverage:changed] missing, invalid or unsuccessful fresh Jest results — fail');
    return finish(1, 'invalid-jest-results');
  }
  if (changed.length === 0) return finish(0, 'full-plain-passed');

  const summaryPath = path.join(coverageDir, 'coverage-summary.json');
  if (!fs.existsSync(summaryPath)) {
    console.error('[coverage:changed] missing coverage-summary.json — fail');
    return finish(1, 'missing-coverage-summary');
  }

  let summary;
  try {
    summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
  } catch {
    console.error('[coverage:changed] invalid coverage-summary.json — fail');
    return finish(1, 'invalid-coverage-summary');
  }
  const reported = summary?.total?.functions;
  // Istanbul reports pct "Unknown" when the eligible sources hold no functions, as when they were all deleted.
  const functions = reported?.total === 0 && reported.covered === 0 ? { ...reported, pct: 100 } : reported;
  const pct = functions?.pct;
  console.log(`[coverage:changed] functions=${pct}% (need ≥${threshold})`);
  const validFunctions = value => value && Number.isFinite(value.pct) && value.pct >= 0 && value.pct <= 100 &&
    Number.isSafeInteger(value.total) && value.total >= 0 && Number.isSafeInteger(value.covered) &&
    value.covered >= 0 && value.covered <= value.total;
  if (!validFunctions(functions)) {
    console.error('[coverage:changed] could not read functions pct — fail');
    return finish(1, 'invalid-functions-percentage');
  }
  if (receipt) {
    receipt.coverage.functions = { pct, total: functions.total, covered: functions.covered };
    receipt.coverage.summaryPath = path.relative(repoRoot, summaryPath).split(path.sep).join('/');
  }
  if (pct < threshold) {
    console.error('[coverage:changed] FAIL below threshold');
    return finish(1, 'below-threshold');
  }
  console.log('[coverage:changed] PASS');
  return finish(0, 'coverage-passed');
}

process.exitCode = main();
