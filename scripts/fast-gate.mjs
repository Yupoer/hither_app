import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const app = path.join(root, 'apps/mobile');
const tools = path.join(root, 'tools/ci/node_modules');
const changedOnly = process.argv.includes('--changed');
const base = process.argv.includes('--base') ? process.argv[process.argv.indexOf('--base') + 1] : 'origin/master';
const LINT_ROOTS = ['src', 'App.tsx', 'index.ts'];
const LINT_CONFIG = /^(?:\.oxlintrc\.json|tools\/ci\/|apps\/mobile\/(?:eslint[^/]*\.js|tsconfig\.json|package(?:-lock)?\.json|scripts\/(?:eslint|gen-oxlintrc)[^/]*))/;

if (!fs.existsSync(path.join(tools, 'typescript/package.json'))) {
  console.error('fast gate: tools are not installed. Run: bash scripts/install-mobile-dependencies.sh');
  process.exit(1);
}

function lintTargets() {
  if (!changedOnly) return LINT_ROOTS;
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const changed = [
    ...git(['diff', '--name-only', '-z', '--no-renames', `${base}...HEAD`]),
    ...git(['diff', '--name-only', '-z', '--no-renames', 'HEAD']),
  ];
  if (changed.some(file => LINT_CONFIG.test(file))) return LINT_ROOTS;
  return [...new Set(changed)]
    .filter(file => /^apps\/mobile\/(?:src\/.+|App|index)\.[cm]?[jt]sx?$/.test(file) && fs.existsSync(path.join(root, file)))
    .map(file => file.slice('apps/mobile/'.length));
}

const tsgolint = path.join(tools, `@oxlint-tsgolint/${process.platform}-${process.arch}/tsgolint${process.platform === 'win32' ? '.exe' : ''}`);
const failed = [];
function check(name, script, args) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: app, stdio: 'inherit', env: { ...process.env, OXLINT_TSGOLINT_PATH: tsgolint },
    });
    child.on('error', reject);
    child.on('close', status => {
      console.log(`fast gate: ${name} ${status === 0 ? 'passed' : 'FAILED'} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
      if (status !== 0) failed.push(name);
      resolve();
    });
  });
}

function splitEslintTargets(list) {
  if (list.length !== LINT_ROOTS.length || !list.every((t, i) => t === LINT_ROOTS[i])) {
    return [list];
  }
  const files = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(path.join(app, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && entry.name !== '.expo') walk(rel);
      } else if (/\.[cm]?[jt]sx?$/.test(entry.name)) {
        files.push(rel);
      }
    }
  };
  walk('src');
  for (const single of ['App.tsx', 'index.ts']) {
    if (fs.existsSync(path.join(app, single))) files.push(single);
  }
  files.sort();
  const halfA = [];
  const halfB = [];
  files.forEach((f, i) => (i % 2 === 0 ? halfA : halfB).push(f));
  return [halfA, halfB].filter(h => h.length > 0);
}

const targets = lintTargets();
const tasks = [
  check('oxlint config is current', 'scripts/gen-oxlintrc.mjs', ['--check']),
  check('typecheck (TypeScript 7)', path.join(tools, 'typescript/bin/tsc'), ['--noEmit', '-p', 'tsconfig.json']),
];
if (targets.length) {
  tasks.push(
    check('oxlint --type-aware', path.join(tools, 'oxlint/bin/oxlint'),
      ['-c', '../../.oxlintrc.json', '--type-aware', '--tsconfig', 'tsconfig.json', ...(changedOnly ? ['--quiet'] : []), ...targets]),
  );
  const eslintShards = splitEslintTargets(targets);
  eslintShards.forEach((shardFiles, idx) => {
    const label = eslintShards.length > 1 ? `eslint shard ${idx + 1}/${eslintShards.length}` : 'eslint (rules Oxlint lacks)';
    const cacheArgs = process.env.NO_CACHE === 'true'
      ? ['--no-cache']
      : ['--cache', '--cache-strategy', 'content', '--cache-location', `.expo/cache/eslint/.eslintcache-slim-${idx + 1}`];
    tasks.push(
      check(label, 'node_modules/eslint/bin/eslint.js',
        ['-c', 'scripts/eslint.slim.config.js', '--no-warn-ignored', ...cacheArgs, ...shardFiles]),
    );
  });
} else {
  console.log('fast gate: no changed lint files');
}
await Promise.all(tasks);
if (failed.length) {
  console.error(`fast gate failed: ${failed.join(', ')}`);
  process.exit(1);
}
