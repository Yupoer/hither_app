import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Usage: fast-gate.mjs [--changed [--base <ref>]]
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
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: app, stdio: 'inherit', env: { ...process.env, OXLINT_TSGOLINT_PATH: tsgolint },
  });
  if (result.error) throw result.error;
  console.log(`fast gate: ${name} ${result.status === 0 ? 'passed' : 'FAILED'} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  if (result.status !== 0) failed.push(name);
}

const targets = lintTargets();
check('oxlint config is current', 'scripts/gen-oxlintrc.mjs', ['--check']);
check('typecheck (TypeScript 7)', path.join(tools, 'typescript/bin/tsc'), ['--noEmit', '-p', 'tsconfig.json']);
if (targets.length) {
  check('oxlint --type-aware', path.join(tools, 'oxlint/bin/oxlint'),
    ['-c', '../../.oxlintrc.json', '--type-aware', '--tsconfig', 'tsconfig.json', ...(changedOnly ? ['--quiet'] : []), ...targets]);
  check('eslint (rules Oxlint lacks)', 'node_modules/eslint/bin/eslint.js',
    ['-c', 'scripts/eslint.slim.config.js', '--cache', '--cache-strategy', 'content', '--cache-location', '.expo/cache/eslint/.eslintcache-slim',
      '--no-warn-ignored', ...targets]);
} else {
  console.log('fast gate: no changed lint files');
}
if (failed.length) {
  console.error(`fast gate failed: ${failed.join(', ')}`);
  process.exit(1);
}
