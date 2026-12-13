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
    fs.symlinkSync(realNodeModules, path.join(app, 'node_modules'));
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
