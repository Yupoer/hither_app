#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Same pattern as the Resolve META_PARENT step in .github/workflows/ci.yml; CI fails a PR body it cannot match. */
export const PR_META_PATTERN = /<!--\s*hither-test-meta\s+parent:\s*([A-Za-z0-9_-]+)\s*-->/i;
const PARENT_PATTERN = /^(?:pure-chore|\d+)$/;
const NO_PR_PATTERN = /no (?:open )?pull requests? found/i;
const USAGE = 'Usage: pr-meta.mjs check | fix [<issue-number>|pure-chore] | create [--meta-parent <issue-number>|pure-chore] [gh pr create flags]';

export const prMetaLine = parent => `<!-- hither-test-meta parent: ${parent} -->`;

/** Returns the body with a marker, keeping an existing marker unless a parent is given explicitly. */
export function withPrMeta(body, parent) {
  if (parent !== undefined && !PARENT_PATTERN.test(parent)) throw new Error(`Invalid PR meta parent ${JSON.stringify(parent)}.`);
  if (PR_META_PATTERN.test(body)) return parent === undefined ? body : body.replace(PR_META_PATTERN, prMetaLine(parent));
  const kept = body.replace(/\s+$/, '');
  return `${kept ? `${kept}\n\n` : ''}${prMetaLine(parent ?? 'pure-chore')}\n`;
}

/**
 * Rewrites `gh pr create` flags so the body always carries the marker. An explicit --body or --body-file is kept and
 * marked; without one the repository PR template becomes the body, because gh drops the template when a body is passed.
 */
export function prepareCreate(args, { readFile, template }) {
  const rest = [];
  let parent;
  let body;
  for (let index = 0; index < args.length; index += 1) {
    const [flag, inline] = args[index].split(/=(.*)/s, 2);
    const value = () => {
      if (inline !== undefined) return inline;
      if (index + 1 >= args.length) throw new Error(`${flag} needs a value.`);
      index += 1;
      return args[index];
    };
    if (flag === '--meta-parent') parent = value();
    else if (flag === '--body' || flag === '-b') body = value();
    else if (flag === '--body-file' || flag === '-F') body = readFile(value());
    else if (flag === '--fill' || flag === '--fill-first' || flag === '--fill-verbose' || flag === '-f' || flag === '--web' || flag === '-w') {
      throw new Error(`${flag} lets gh write the body without the marker; pass --title and --body or --body-file instead.`);
    } else rest.push(args[index]);
  }
  return { args: rest, body: withPrMeta(body ?? template, parent) };
}

function gh(args, cwd) {
  return execFileSync('gh', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Reads the open PR body of the current branch: found, none, or unavailable when gh cannot answer. */
export function currentPrBody(cwd) {
  try {
    return { state: 'found', body: JSON.parse(gh(['pr', 'view', '--json', 'body,number,state'], cwd)) };
  } catch (error) {
    const detail = `${error.stderr ?? ''}${error.message ?? ''}`;
    if (NO_PR_PATTERN.test(detail)) return { state: 'none' };
    return { state: 'unavailable', reason: error.code === 'ENOENT' ? 'gh is not installed' : detail.trim().split('\n')[0] };
  }
}

/** The local twin of the CI meta gate. Only a PR that exists and lacks the marker fails. */
export function checkPrMeta(cwd) {
  const pr = currentPrBody(cwd);
  if (pr.state === 'none') return { ok: true, message: 'PR meta: no open PR for this branch yet; open it with `npm run pr:create` so the marker is added.' };
  if (pr.state === 'unavailable') return { ok: true, message: `PR meta: skipped, gh could not read the PR (${pr.reason}).` };
  const { number, state, body } = pr.body;
  if (state !== 'OPEN') return { ok: true, message: `PR meta: PR #${number} is ${state.toLowerCase()}; nothing to check.` };
  const match = (body ?? '').match(PR_META_PATTERN);
  if (match) return { ok: true, message: `PR meta: PR #${number} has parent ${match[1]}.` };
  return {
    ok: false,
    message: `PR meta: PR #${number} has no ${prMetaLine('<issue-number>|pure-chore')} line, so CI verify will fail. ` +
      'Run `npm run pr:meta -- fix` (pure-chore) or `npm run pr:meta -- fix <issue-number>`.',
  };
}

function withBodyFile(body, run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hither-pr-meta-'));
  try {
    const file = path.join(directory, 'body.md');
    fs.writeFileSync(file, body);
    return run(file);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function main([command, ...args]) {
  const cwd = process.cwd();
  if (command === 'check' && args.length === 0) {
    const result = checkPrMeta(cwd);
    (result.ok ? console.log : console.error)(result.message);
    return result.ok ? 0 : 1;
  }
  if (command === 'fix' && args.length <= 1) {
    const pr = currentPrBody(cwd);
    if (pr.state !== 'found') throw new Error(pr.state === 'none' ? 'No open PR for this branch.' : `gh could not read the PR (${pr.reason}).`);
    const body = withPrMeta(pr.body.body ?? '', args[0]);
    if (body === pr.body.body) {
      console.log(`PR #${pr.body.number} already has the marker.`);
      return 0;
    }
    withBodyFile(body, file => gh(['pr', 'edit', String(pr.body.number), '--body-file', file], cwd));
    console.log(`PR #${pr.body.number} now carries ${PR_META_PATTERN.exec(body)[0]}.`);
    return 0;
  }
  if (command === 'create') {
    const repoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' }).trim();
    const template = fs.readFileSync(path.join(repoRoot, '.github/pull_request_template.md'), 'utf8');
    const prepared = prepareCreate(args, { readFile: file => fs.readFileSync(path.resolve(cwd, file), 'utf8'), template });
    const coverage = spawnSync(process.execPath,
      ['scripts/check-changed-coverage.mjs', '--jest-max-workers', String(Math.ceil(os.availableParallelism() / 2))],
      { cwd: path.join(repoRoot, 'apps/mobile'), stdio: 'inherit' });
    if (coverage.status !== 0) throw new Error('Changed-function coverage failed, so CI verify would fail. PR not created.');
    withBodyFile(prepared.body, file => execFileSync('gh', ['pr', 'create', ...prepared.args, '--body-file', file], { cwd, stdio: 'inherit' }));
    return 0;
  }
  throw new Error(USAGE);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`pr-meta: ${error.message}`);
    process.exitCode = 1;
  }
}
