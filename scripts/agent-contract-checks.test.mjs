import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { checkSwiftSource as checkNativeAccuracy } from './check-native-location-accuracy.mjs';
import { checkSkillRefs } from './check-skill-refs.mjs';

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'skill-refs-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const DOCTOR = "```powershell\n@'\nconsole.log('ok');\n'@ | node\n```\n";
const baseline = {
  '.cursor/skills/verify-hither/SKILL.md': DOCTOR,
  'apps/mobile/src/__tests__/flow.test.ts': "it('joins a team with a six character code', () => {});\n",
  'apps/mobile/test/headless/run.cjs': '',
};

function failuresFor(extra) {
  const root = fixture({ ...baseline, ...extra });
  try { return checkSkillRefs(root).failures; } finally { rmSync(root, { recursive: true, force: true }); }
}

test('skill references that resolve pass', () => {
  assert.deepEqual(failuresFor({
    '.cursor/skills/verify-hither/features/teams.md':
      '[skill](../SKILL.md) `test/headless/run.cjs` `flow.test.ts`\n' +
      'Run `x --runTestsByPath src/__tests__/flow.test.ts --testNamePattern="joins a team.*six character"`.\n',
  }), []);
});

test('a renamed test name in --testNamePattern fails', () => {
  const failures = failuresFor({
    '.cursor/skills/verify-hither/features/teams.md': 'Run `x --testNamePattern="joins a team with an old code name"`.\n',
  });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /joins a team with an old code name/);
});

test('missing link, path, test file and runTestsByPath each fail', () => {
  const failures = failuresFor({
    '.cursor/skills/verify-hither/features/teams.md':
      '[gone](./gone.md) `test/headless/gone.cjs` `gone.test.ts`\nRun `x --runTestsByPath src/__tests__/gone.test.ts`.\n',
  });
  assert.equal(failures.length, 4, failures.join('\n'));
});

test('references inside fenced code blocks are not treated as prose links', () => {
  assert.deepEqual(failuresFor({
    '.cursor/skills/verify-hither/features/teams.md': '```\n[x](./not-a-link.md) `test/not-checked.cjs`\n```\n',
  }), []);
});

test('Doctor block that precise-location.cjs extracts must exist and parse', () => {
  assert.match(failuresFor({ '.cursor/skills/verify-hither/SKILL.md': '# no doctor\n' })[0], /Doctor block .* not found/);
  assert.match(failuresFor({ '.cursor/skills/verify-hither/SKILL.md': "@'\nconsole.log((;\n'@ | node\n" })[0], /not valid JavaScript/);
});

test('native stream must stay on liveUpdates(.default) without navigation-grade modes', () => {
  assert.deepEqual(checkNativeAccuracy('for try await u in CLLocationUpdate.liveUpdates(.default) {'), []);
  assert.equal(checkNativeAccuracy('CLLocationUpdate.liveUpdates(.automotiveNavigation)').length, 2);
  assert.equal(checkNativeAccuracy('CLLocationUpdate.liveUpdates()').length, 1);
  assert.equal(checkNativeAccuracy('manager.desiredAccuracy = kCLLocationAccuracyBestForNavigation').length, 1);
  assert.equal(checkNativeAccuracy('manager.desiredAccuracy = kCLLocationAccuracyBest').length, 1);
  assert.equal(checkNativeAccuracy('manager.activityType = .fitness').length, 1);
  assert.deepEqual(checkNativeAccuracy('manager.desiredAccuracy = kCLLocationAccuracyHundredMeters // not .fitness'), []);
});
