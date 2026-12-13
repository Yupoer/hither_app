#!/usr/bin/env node
// Fails when an agent skill points at a file, test path or test name that no longer exists.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const SKILL_ROOTS = ['.cursor/skills', '.agents/skills'];
const TEST_SOURCE_ROOTS = ['apps/mobile/src/__tests__', 'apps/mobile/test'];
const PATH_TOKEN = /^(?:\.{1,2}\/|src\/|test\/|scripts\/|apps\/|supabase\/|docs\/|modules\/|\.github\/|\.cursor\/)[\w./-]*\w$/;

function walk(dir, accept, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.git')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, accept, out);
    else if (accept(full)) out.push(full);
  }
  return out;
}

function stripCode(text) {
  return text.replace(/^(```|~~~)[\s\S]*?^\1/gm, block => block.replace(/[^\n]/g, ' '));
}

function literalFragments(alternative) {
  return alternative
    .replace(/\\(.)/g, '$1')
    .split(/\.\*|\.\+|[.^$()[\]{}?+*|]/)
    .map(fragment => fragment.trim())
    .filter(fragment => fragment.length >= 4);
}

export function checkSkillRefs(root) {
  const failures = [];
  const skillFiles = SKILL_ROOTS.flatMap(dir => walk(join(root, dir), file => file.endsWith('.md')));
  const testSources = TEST_SOURCE_ROOTS.flatMap(dir =>
    walk(join(root, dir), file => /\.(?:[cm]?js|tsx?)$/.test(file))).map(file => readFileSync(file, 'utf8'));
  const exists = (candidate, bases) => bases.some(base => existsSync(resolve(base, candidate)));
  const isRuntimeOutput = candidate => [join(root, 'apps/mobile'), root].some(base =>
    spawnSync('git', ['check-ignore', '-q', resolve(base, candidate)], { cwd: root }).status === 0);
  const fail = (file, message) => failures.push(`${relative(root, file)}: ${message}`);

  for (const file of skillFiles) {
    const raw = readFileSync(file, 'utf8');
    const prose = stripCode(raw);
    const bases = [dirname(file), join(root, 'apps/mobile'), root];

    for (const [, target] of prose.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z]+:|^#/i.test(target)) continue;
      const path = decodeURIComponent(target.split('#')[0]);
      if (!existsSync(resolve(dirname(file), path))) fail(file, `broken link ${target}`);
    }

    for (const [, token] of prose.matchAll(/`([^`\n]+)`/g)) {
      if (PATH_TOKEN.test(token) && !exists(token, bases) && !isRuntimeOutput(token)) fail(file, `missing path \`${token}\``);
      if (/^[\w-]+\.test\.[cm]?[jt]sx?$/.test(token) && !exists(join('apps/mobile/src/__tests__', token), [root])) {
        fail(file, `missing test file \`${token}\``);
      }
    }

    for (const [, path] of raw.matchAll(/--runTestsByPath\s+((?:src|test)\/[^\s`'"]+)/g)) {
      if (!existsSync(join(root, 'apps/mobile', path))) fail(file, `missing --runTestsByPath ${path}`);
    }

    for (const [, , pattern] of raw.matchAll(/--testNamePattern[= ](["'])(.+?)\1/g)) {
      if (pattern.startsWith('<')) continue;
      for (const alternative of pattern.split('|')) {
        const fragments = literalFragments(alternative);
        if (fragments.length === 0) continue;
        const longest = fragments.reduce((a, b) => (b.length > a.length ? b : a));
        if (!testSources.some(source => source.includes(longest))) {
          fail(file, `--testNamePattern fragment "${longest}" matches no test source`);
        }
      }
    }
  }

  const doctorSkill = join(root, '.cursor/skills/verify-hither/SKILL.md');
  if (existsSync(doctorSkill)) {
    const doctor = readFileSync(doctorSkill, 'utf8').match(/@'\r?\n([\s\S]*?)\r?\n'@ \| node/)?.[1];
    if (!doctor) {
      fail(doctorSkill, "Doctor block (@' ... '@ | node) not found; precise-location.cjs reads it");
    } else {
      const parsed = spawnSync(process.execPath, ['--check', '--input-type=commonjs'], { input: doctor, encoding: 'utf8' });
      if (parsed.status !== 0) fail(doctorSkill, `Doctor block is not valid JavaScript: ${parsed.stderr.trim().split('\n')[0]}`);
    }
  }

  return { failures, checkedFiles: skillFiles.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const { failures, checkedFiles } = checkSkillRefs(root);
  if (checkedFiles === 0) {
    console.error('check-skill-refs: no skill files found');
    process.exit(1);
  }
  for (const failure of failures) console.error(failure);
  if (failures.length) process.exit(1);
  console.log(`check-skill-refs: ${checkedFiles} skill files, all references resolve`);
}
