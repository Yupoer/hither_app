import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const source = fs.readFileSync(new URL('./check-changed-coverage.mjs', import.meta.url), 'utf8');
const realNodeModules = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../node_modules');
const TREE = 'a'.repeat(40);
const SOURCE = 'src/services/example.ts';

function coverage(file, hits) {
  const loc = line => ({ start: { line, column: 0 }, end: { line, column: 1 } });
  const fnMap = Object.fromEntries(hits.map((_, i) => [i, { name: `f${i}`, decl: loc(i + 1), loc: loc(i + 1), line: i + 1 }]));
  return { [file]: { path: file, statementMap: { 0: loc(1) }, s: { 0: 1 }, branchMap: {}, b: {}, fnMap,
    f: Object.fromEntries(hits.map((hit, i) => [i, hit])) } };
}

function merge({ shards, listed, changed = ['README.md'] }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coverage shards ')));
  try {
    fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
    fs.copyFileSync(new URL('../../../scripts/ci-shadow-plan.mjs', import.meta.url), path.join(root, 'scripts/ci-shadow-plan.mjs'));
    const app = path.join(root, 'apps/mobile');
    fs.mkdirSync(path.join(app, 'scripts'), { recursive: true });
    fs.symlinkSync(realNodeModules, path.join(app, 'node_modules'), 'junction');
    fs.writeFileSync(path.join(app, 'scripts/check.mjs'), source.replace("from 'node:child_process'", "from './child-process.mjs'"));
    fs.writeFileSync(path.join(app, 'scripts/child-process.mjs'), `
      export function execFileSync(command, args) {
        return args[0] === 'diff' ? ${JSON.stringify(changed.join('\n'))} : '${TREE}';
      }
      export function spawnSync(command, args) {
        if (!args.includes('--listTests')) throw new Error('merge must not run Jest');
        return { status: 0, stdout: ${JSON.stringify(JSON.stringify(listed.map(name => path.join(app, name))))} };
      }
    `);
    const dirs = shards.map((shard, i) => {
      const dir = path.join(app, `shard-${i}`);
      fs.mkdirSync(path.join(dir, 'coverage'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'shard.json'), JSON.stringify({ treeSha: TREE,
        eligibleAppPaths: changed.filter(f => f.startsWith('apps/mobile/')).map(f => f.slice('apps/mobile/'.length)), ...shard.meta }));
      fs.writeFileSync(path.join(dir, 'node-jest.raw.json'), JSON.stringify({ success: shard.success ?? true, startTime: 1,
        testResults: shard.suites.map(name => ({ name: path.join(app, name), status: 'passed',
          assertionResults: [{ status: 'passed', fullName: name }] })) }));
      if (shard.hits) fs.writeFileSync(path.join(dir, 'coverage/coverage-final.json'), JSON.stringify(coverage(path.join(app, SOURCE), shard.hits)));
      return dir;
    });
    const result = spawnSync(process.execPath, [path.join(app, 'scripts/check.mjs'), '--full-node-tests', '--merge-shards', dirs.join(',')], {
      encoding: 'utf8', env: { ...process.env, COVERAGE_BASE: 'base', COVERAGE_THRESHOLD: '85' },
    });
    const receiptPath = path.join(app, 'test-artifacts/node-receipt.json');
    result.receipt = fs.existsSync(receiptPath) ? JSON.parse(fs.readFileSync(receiptPath, 'utf8')) : null;
    return result;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const a = 'src/__tests__/a.test.ts';
const b = 'src/__tests__/b.test.ts';

test('two complete shards pass as one run of every listed suite', () => {
  const result = merge({ listed: [a, b], shards: [
    { meta: { index: 2, count: 2 }, suites: [b] }, { meta: { index: 1, count: 2 }, suites: [a] }] });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.receipt.status, 'passed');
  assert.deepEqual(result.receipt.suites.map(suite => suite.path).sort(), [`apps/mobile/${a}`, `apps/mobile/${b}`]);
});

test('functions covered in different shards count once merged', () => {
  const changed = [`apps/mobile/${SOURCE}`];
  const result = merge({ changed, listed: [a, b], shards: [
    { meta: { index: 1, count: 2 }, suites: [a], hits: [3, 0] }, { meta: { index: 2, count: 2 }, suites: [b], hits: [0, 1] }] });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.receipt.coverage.functions, { pct: 100, total: 2, covered: 2 });
});

test('a function no shard covered still fails the threshold', () => {
  const changed = [`apps/mobile/${SOURCE}`];
  const result = merge({ changed, listed: [a, b], shards: [
    { meta: { index: 1, count: 2 }, suites: [a], hits: [1, 0] }, { meta: { index: 2, count: 2 }, suites: [b], hits: [1, 0] }] });
  assert.equal(result.status, 1);
  assert.equal(result.receipt.reason, 'below-threshold');
});

for (const [name, shards, listed] of [
  ['a missing shard', [{ meta: { index: 1, count: 2 }, suites: [a, b] }], [a, b]],
  ['a duplicated shard', [{ meta: { index: 1, count: 2 }, suites: [a] }, { meta: { index: 1, count: 2 }, suites: [b] }], [a, b]],
  ['a shard from another tree', [{ meta: { index: 1, count: 2 }, suites: [a] }, { meta: { index: 2, count: 2, treeSha: 'b'.repeat(40) }, suites: [b] }], [a, b]],
  ['a shard with other coverage sources', [{ meta: { index: 1, count: 2 }, suites: [a] }, { meta: { index: 2, count: 2, eligibleAppPaths: [SOURCE] }, suites: [b] }], [a, b]],
  ['a listed suite no shard ran', [{ meta: { index: 1, count: 2 }, suites: [a] }, { meta: { index: 2, count: 2 }, suites: [] }], [a, b]],
  ['a suite run twice', [{ meta: { index: 1, count: 2 }, suites: [a, b] }, { meta: { index: 2, count: 2 }, suites: [b] }], [a, b]],
]) {
  test(`rejects ${name}`, () => {
    const result = merge({ shards, listed });
    assert.equal(result.status, 1);
    assert.equal(result.receipt.status, 'failed');
    assert.equal(result.receipt.reason, 'invalid-shards');
  });
}

test('a shard with failing tests fails the merged run', () => {
  const result = merge({ listed: [a, b], shards: [
    { meta: { index: 1, count: 2 }, suites: [a], success: false }, { meta: { index: 2, count: 2 }, suites: [b] }] });
  assert.equal(result.status, 1);
  assert.equal(result.receipt.reason, 'invalid-jest-results');
});

test('historical timing sequencer balances 4 shards and runs heaviest suites first', async () => {
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const ShardSequencer = require('../test/shardSequencer.cjs');
  const timings = require('../test/shard-timings.json');
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const sequencer = new ShardSequencer();
  const tests = Object.keys(timings).map(rel => ({
    path: path.join(rootDir, rel),
    context: { config: { rootDir } },
  }));
  const shards = [1, 2, 3, 4].map(shardIndex => sequencer.shard(tests, { shardIndex, shardCount: 4 }));
  const assigned = shards.flat().map(t => path.relative(rootDir, t.path).split(path.sep).join('/')).sort();
  assert.deepEqual(assigned, Object.keys(timings).sort());
  const weights = shards.map(bucket => bucket.reduce((sum, t) => sum + timings[path.relative(rootDir, t.path).split(path.sep).join('/')], 0));
  assert.ok(Math.max(...weights) - Math.min(...weights) < 15, `expected balanced 4 shards, got ${weights.map(w => w.toFixed(1)).join(', ')}`);
  const sorted = sequencer.sort(tests).map(t => timings[path.relative(rootDir, t.path).split(path.sep).join('/')]);
  for (let i = 1; i < sorted.length; i += 1) assert.ok(sorted[i - 1] >= sorted[i]);
});

test('related-node-tests unions findRelatedTests with core smoke suites and enforces >=85% changed-function coverage', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coverage-related-')));
  try {
    fs.mkdirSync(path.join(root, 'scripts'), { recursive: true });
    fs.copyFileSync(new URL('../../../scripts/ci-shadow-plan.mjs', import.meta.url), path.join(root, 'scripts/ci-shadow-plan.mjs'));
    const app = path.join(root, 'apps/mobile');
    fs.mkdirSync(path.join(app, 'scripts'), { recursive: true });
    fs.mkdirSync(path.join(app, 'test'), { recursive: true });
    fs.mkdirSync(path.join(app, 'src/services'), { recursive: true });
    fs.mkdirSync(path.join(app, 'src/__tests__'), { recursive: true });
    fs.writeFileSync(path.join(app, SOURCE), 'export const f = () => 1;\n');
    fs.writeFileSync(path.join(app, a), 'test("a", () => {});\n');
    fs.writeFileSync(path.join(app, b), 'test("b", () => {});\n');
    fs.writeFileSync(path.join(app, 'test/core-smoke-tests.json'), JSON.stringify([b]));
    fs.writeFileSync(path.join(app, 'scripts/check.mjs'), source.replace("from 'node:child_process'", "from './child-process.mjs'"));
    fs.writeFileSync(path.join(app, 'scripts/child-process.mjs'), `
      import fs from 'node:fs';
      import path from 'node:path';
      export function execFileSync(command, args) {
        return args[0] === 'diff' ? 'apps/mobile/${SOURCE}' : '${TREE}';
      }
      export function spawnSync(command, args, options) {
        if (args.includes('--findRelatedTests')) {
          return { status: 0, stdout: JSON.stringify([path.join(options.cwd, '${a}')]) };
        }
        console.log('RUN_ARGS', JSON.stringify(args.slice(1)));
        fs.mkdirSync(path.join(options.cwd, 'coverage-changed'), { recursive: true });
        fs.writeFileSync(path.join(options.cwd, 'coverage-changed/coverage-summary.json'), JSON.stringify({
          total: { functions: { pct: Number(process.env.FAKE_PCT || 90), total: 10, covered: 9 } },
        }));
        fs.mkdirSync(path.join(options.cwd, 'test-artifacts'), { recursive: true });
        fs.writeFileSync(path.join(options.cwd, 'test-artifacts/node-jest.raw.json'), JSON.stringify({
          success: true, startTime: 1,
          testResults: ['${a}', '${b}'].map(name => ({
            name: path.join(options.cwd, name), status: 'passed', assertionResults: [{ status: 'passed', fullName: name }],
          })),
        }));
        return { status: 0 };
      }
    `);
    const pass = spawnSync(process.execPath, [path.join(app, 'scripts/check.mjs'), '--related-node-tests'], {
      encoding: 'utf8', env: { ...process.env, COVERAGE_BASE: 'base', COVERAGE_THRESHOLD: '85', FAKE_PCT: '90' },
    });
    assert.equal(pass.status, 0, pass.stderr);
    const runLine = pass.stdout.split('\n').find(l => l.startsWith('RUN_ARGS '));
    const runArgs = JSON.parse(runLine.slice('RUN_ARGS '.length));
    assert.ok(runArgs.includes('--runTestsByPath'));
    assert.ok(runArgs.includes(a) && runArgs.includes(b));
    assert.ok(runArgs.includes('--collectCoverageFrom') && runArgs.includes(SOURCE));
    const receipt = JSON.parse(fs.readFileSync(path.join(app, 'test-artifacts/node-receipt.json'), 'utf8'));
    assert.equal(receipt.mode, 'related-coverage');
    assert.deepEqual(receipt.selection, { relatedCount: 1, smokeCount: 1, selectedCount: 2 });

    const fail = spawnSync(process.execPath, [path.join(app, 'scripts/check.mjs'), '--related-node-tests'], {
      encoding: 'utf8', env: { ...process.env, COVERAGE_BASE: 'base', COVERAGE_THRESHOLD: '85', FAKE_PCT: '80' },
    });
    assert.equal(fail.status, 1);
    const failReceipt = JSON.parse(fs.readFileSync(path.join(app, 'test-artifacts/node-receipt.json'), 'utf8'));
    assert.equal(failReceipt.reason, 'below-threshold');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
