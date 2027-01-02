import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { ALL_GROUPS, IMMEDIATE_JOBS, JOB_GROUPS, decideWorkflowScope, buildShadowPlan, parseChanges, observeShadowPlan } from './ci-shadow-plan.mjs';

const identity = { baseSha: 'a'.repeat(40), headSha: 'b'.repeat(40), treeSha: 'c'.repeat(40), diffMode: 'triple-dot' };
const manifest = () => ({ schemaVersion: 1, version: 1, fullFallbackPaths: ['config/'],
  modules: [
    { id: 'producer', paths: ['source/'], groups: ['node'], consumers: [] },
    { id: 'middle', paths: ['middle/'], groups: ['backend'], consumers: ['last'] },
    { id: 'last', paths: ['last/'], groups: ['components'], consumers: ['middle'] },
  ], contracts: [{ id: 'payload', producerPaths: ['source/'], consumers: ['middle'] }] });
const plan = (changes, overrides = {}) => buildShadowPlan({ identity, changes, baseManifest: manifest(), headManifest: manifest(), eligibleAppPaths: ['src/unimported.ts'], ...overrides });

test('contract consumers expand transitively, terminate cycles and retain independent coverage scope', () => {
  const report = plan([{ status: 'M', path: 'source/a.ts' }]);
  assert.equal(report.shadowOnly, true);
  assert.deepEqual(report.affectedModules, ['last', 'middle', 'producer']);
  assert.deepEqual(report.contracts, ['payload']);
  assert.ok(['node', 'backend', 'components'].every(group => report.proposedGroups.includes(group)));
  assert.deepEqual(report.coverageEligibleAppPaths, ['src/unimported.ts']);
  assert.deepEqual(report.fallbackReasons, []);
});

test('base and head declarations both affect rename, deletion and changed edges', () => {
  const base = manifest();
  const head = manifest();
  head.contracts = [];
  head.modules[0].paths = ['renamed/'];
  for (const change of [{ status: 'R', oldPath: 'source/old.ts', path: 'renamed/new.ts' }, { status: 'D', path: 'source/gone.ts' }]) {
    const report = plan([change], { baseManifest: base, headManifest: head });
    assert.deepEqual(report.affectedModules, ['last', 'middle', 'producer']);
    assert.ok(report.proposedGroups.includes('backend'));
    assert.deepEqual(report.fallbackReasons, []);
  }
});

test('unknown, config, shared or unmapped dynamic paths propose every existing group', () => {
  for (const path of ['unknown/path.ts', 'config/runner.js', 'dynamic/registry.cjs']) {
    const report = plan([{ status: 'M', path }]);
    assert.deepEqual(report.proposedGroups, ALL_GROUPS);
    assert.ok(report.fallbackReasons.length > 0);
  }
});

test('invalid identities, manifests, relationships and unsafe change records fail to full fallback', () => {
  const invalid = [null, {}, { ...manifest(), schemaVersion: 99 }, { ...manifest(), version: 'private' }];
  const dangling = manifest(); dangling.modules[0].consumers = ['missing']; invalid.push(dangling);
  const duplicate = manifest(); duplicate.modules.push(duplicate.modules[0]); invalid.push(duplicate);
  for (const baseManifest of invalid) {
    assert.deepEqual(plan([{ status: 'M', path: 'source/a.ts' }], { baseManifest }).proposedGroups, ALL_GROUPS);
  }
  assert.deepEqual(plan([], { identity: { headSha: 'private' } }).proposedGroups, ALL_GROUPS);
  const unsafe = plan([{ status: 'R', oldPath: '../PRIVATE_VALUE', path: '/PRIVATE_VALUE' }]);
  assert.deepEqual(unsafe.proposedGroups, ALL_GROUPS);
  assert.doesNotMatch(JSON.stringify(unsafe), /PRIVATE_VALUE/);
});

test('parses status-aware changes independently without changing the original coverage adapter', () => {
  assert.deepEqual(parseChanges('M\0source/a.ts\0R100\0old/a.ts\0new/a.ts\0D\0source/gone.ts\0'), [
    { status: 'M', path: 'source/a.ts' }, { status: 'R', oldPath: 'old/a.ts', path: 'new/a.ts' }, { status: 'D', path: 'source/gone.ts' },
  ]);
  for (const raw of ['M\0', 'R100\0old.ts\0', 'X\0source.ts\0']) assert.throws(() => parseChanges(raw));
});

test('observation reads pinned base/head declarations and the same diff mode', () => {
  const calls = [];
  const git = args => {
    calls.push(args);
    if (args[0] === 'show') return JSON.stringify(manifest());
    return 'M\0source/a.ts\0';
  };
  const report = observeShadowPlan({ identity, eligibleAppPaths: ['src/unimported.ts'], git });
  assert.deepEqual(report.fallbackReasons, []);
  assert.ok(calls.some(args => args[1] === `${identity.baseSha}:scripts/ci-module-contracts.json`));
  assert.ok(calls.some(args => args[1] === `${identity.headSha}:scripts/ci-module-contracts.json`));
  assert.ok(calls.some(args => args.includes(`${identity.baseSha}...${identity.headSha}`)));
  calls.length = 0;
  observeShadowPlan({ identity: { ...identity, diffMode: 'endpoints' }, eligibleAppPaths: [], git });
  assert.deepEqual(calls.find(args => args[0] === 'diff').slice(-2), [identity.baseSha, identity.headSha]);
});

test('Git or declaration read failures yield safe explicit full fallback', () => {
  const report = observeShadowPlan({ identity, eligibleAppPaths: [], git() { throw new Error('PRIVATE_DIAGNOSTIC'); } });
  assert.deepEqual(report.proposedGroups, ALL_GROUPS);
  assert.ok(report.fallbackReasons.includes('change-or-manifest-read-failed'));
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE_DIAGNOSTIC/);
});

test('checked-in registry covers coarse current runtimes and explicitly marks infrastructure/shared inputs', () => {
  const registry = JSON.parse(fs.readFileSync(new URL('./ci-module-contracts.json', import.meta.url)));
  const report = plan([{ status: 'M', path: 'apps/mobile/src/utils/example.ts' }], { baseManifest: registry, headManifest: registry });
  assert.deepEqual(report.fallbackReasons, []);
  assert.ok(report.proposedGroups.includes('node'));
  for (const path of ['.github/workflows/ci.yml', '.github/actions/setup-mobile/action.yml', 'scripts/ci-shadow-plan.mjs', 'scripts/install-mobile-dependencies.sh', 'unknown.ts']) {
    assert.deepEqual(plan([{ status: 'M', path }], { baseManifest: registry, headManifest: registry }).proposedGroups, ALL_GROUPS);
  }
});

test('checked-in module and producer selectors name tracked sources', () => {
  const registry = JSON.parse(fs.readFileSync(new URL('./ci-module-contracts.json', import.meta.url)));
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: new URL('../', import.meta.url), encoding: 'utf8' }).split('\0');
  for (const selector of [...registry.modules.flatMap(module => module.paths), ...registry.contracts.flatMap(contract => contract.producerPaths)]) {
    assert.ok(tracked.some(file => selector.endsWith('/') ? file.startsWith(selector) : file === selector), selector);
  }
  for (const [path, contract] of [
    ['apps/mobile/src/state/useGroupNotifications.ts', 'notification-identity-and-vectors'],
    ['apps/mobile/targets/live-activity/HitherLiveActivity.swift', 'live-activity-payload'],
  ]) {
    const report = plan([{ status: 'M', path }], { baseManifest: registry, headManifest: registry });
    assert.ok(report.contracts.includes(contract));
    assert.ok(report.affectedModules.includes('native'));
  }
});

test('formal registry follows the source map and selects its verification inputs', () => {
  const registry = JSON.parse(fs.readFileSync(new URL('./ci-module-contracts.json', import.meta.url)));
  const sourceMap = JSON.parse(fs.readFileSync(new URL('../.cursor/skills/verify-location-sync-formally/source-map.json', import.meta.url)));
  const formal = registry.modules.find(module => module.id === 'location-sync-formal');
  assert.deepEqual([...formal.paths].sort(), [
    ...Object.keys(sourceMap.sources),
    '.cursor/skills/verify-location-sync-formally/',
    '.agents/skills/verify-location-sync-formally/SKILL.md',
  ].sort());
  for (const path of [
    ...Object.keys(sourceMap.sources),
    '.cursor/skills/verify-location-sync-formally/models/MixedSync.tla',
    '.cursor/skills/verify-location-sync-formally/scripts/check.cjs',
    '.cursor/skills/verify-location-sync-formally/source-map.json',
    '.cursor/skills/verify-location-sync-formally/SKILL.md',
    '.agents/skills/verify-location-sync-formally/SKILL.md',
  ]) {
    const report = plan([{ status: 'M', path }], { baseManifest: registry, headManifest: registry });
    assert.ok(report.affectedModules.includes(formal.id), path);
    assert.ok(report.proposedGroups.includes('location-sync-formal'), path);
  }
});

 test('workflow scope selects complete jobs and retains mandatory verification', () => {
  const registry = JSON.parse(fs.readFileSync(new URL('./ci-module-contracts.json', import.meta.url)));
  const decide = (eventName, product, paths) => decideWorkflowScope({eventName, product,
    shadowPlan: plan(paths.map(path => ({status: 'M', path})), {baseManifest: registry, headManifest: registry})});
  assert.ok(Object.values(decide('workflow_dispatch', false, []).expectedJobs).every(Boolean));
  assert.ok(Object.values(decide('push', true, ['apps/mobile/src/utils/a.ts']).expectedJobs).every(Boolean));
  assert.ok(Object.values(decide('pull_request', false, ['README.md']).expectedJobs).every(value => !value));
  const app = ['formal-meta', 'mobile-checks'];
  const all = ['formal-meta', 'mobile-checks', 'backend', 'workflow-tooling'];
  for (const [paths, jobs] of [
    [['apps/mobile/src/utils/a.ts'], app],
    [['apps/mobile/src/state/groupSync.ts'], app],
    [['apps/mobile/src/native/notifications.ts'], app],
    [['apps/mobile/App.tsx', 'apps/mobile/test/headless/app.cjs'], app],
    [['apps/mobile/package.json'], all],
    [['apps/mobile/jest.transformer.oxc.js'], all],
    [['.oxlintrc.json'], all],
    [['tools/ci/package.json'], all],
    [['apps/mobile/modules/a.swift', 'apps/mobile/src/__tests__/native/Probe.swift'], app],
    [['apps/legal-site/auth.js'], app],
    [['apps/mobile/scripts/check-quick.mjs'], ['formal-meta', 'mobile-checks', 'workflow-tooling']],
    [['supabase/tests/a.test.sql'], ['formal-meta', 'backend']],
    [['supabase/migrations/a.sql'], ['formal-meta', 'mobile-checks', 'backend']],
    [['supabase/functions/send-push/index.ts'], ['formal-meta', 'mobile-checks', 'backend']],
    [['apps/mobile/src/utils/a.ts', 'supabase/tests/a.test.sql'], ['formal-meta', 'mobile-checks', 'backend']],
    [['scripts/plan-auto-ota.py', '.github/workflows/claude-fix.yml', 'release/ios-production-binary.json'], ['formal-meta', 'workflow-tooling']],
    [['.github/workflows/ci.yml'], all],
    [['unknown.ts'], all],
  ]) {
    assert.deepEqual(Object.entries(decide('pull_request', true, paths).expectedJobs).filter(([, v]) => v).map(([job]) => job), jobs, paths.join());
  }
  for (const file of ['apps/mobile/src/utils/a.ts', 'apps/legal-site/auth.js']) {
    assert.ok(!decide('pull_request', true, [file]).groups.includes('location-sync-formal'), file);
  }
});

test('backend sources read nothing outside supabase, so app changes can skip the backend job', () => {
  const root = new URL('../', import.meta.url);
  const sources = execFileSync('git', ['ls-files', '-z', 'supabase'], { cwd: root, encoding: 'utf8' }).split('\0')
    .filter(file => /\.(?:[cm]?[jt]s|sh|json)$/.test(file));
  assert.ok(sources.length > 0);
  const declared = { 'supabase/scripts/gen-database-types.mjs': 'apps/mobile/src/types/database.types.ts' };
  const registry = JSON.parse(fs.readFileSync(new URL('scripts/ci-module-contracts.json', root)));
  const backendPaths = registry.modules.find(module => module.id === 'backend').paths;
  for (const target of Object.values(declared)) assert.ok(backendPaths.includes(target), target);
  for (const file of sources.filter(file => !Object.hasOwn(declared, file))) {
    const text = fs.readFileSync(new URL(file, root), 'utf8');
    for (const [, target] of text.matchAll(/['"`]((?:\.\.\/)+[^'"`\s]*)['"`]/g)) {
      assert.ok(new URL(target, new URL(file, 'file:///repo/')).pathname.startsWith('/repo/supabase'), `${file} reads ${target}`);
    }
    assert.doesNotMatch(text, /['"`](?:\.\/)?(?:apps|scripts|docs|release)\//, file);
  }
});

test('no workflow waits for a macOS runner', () => {
  const directory = new URL('../.github/workflows/', import.meta.url);
  for (const file of fs.readdirSync(directory)) {
    assert.doesNotMatch(fs.readFileSync(new URL(file, directory), 'utf8'), /macos|xcode|simctl/i, file);
  }
});

test('a master push of an already validated tree skips every product job', () => {
  const registry = JSON.parse(fs.readFileSync(new URL('./ci-module-contracts.json', import.meta.url)));
  const shadowPlan = plan([{status: 'M', path: 'apps/mobile/src/utils/a.ts'}], {baseManifest: registry, headManifest: registry});
  const decide = (eventName, product, validatedTree) => decideWorkflowScope({eventName, product, validatedTree, shadowPlan});
  assert.equal(decide('workflow_dispatch', true, true).mode, 'reused');
  const reused = decide('push', true, true);
  assert.equal(reused.mode, 'reused');
  assert.equal(reused.product, true);
  assert.deepEqual(reused.groups, []);
  assert.ok(Object.values(reused.expectedJobs).every(value => !value));
  for (const [eventName, validatedTree] of [['push', false], ['push', undefined], ['push', 'true'], ['pull_request', true], ['workflow_dispatch', false]]) {
    assert.notEqual(decide(eventName, true, validatedTree).mode, 'reused', `${eventName} ${validatedTree}`);
  }
  assert.equal(decide('push', false, true).mode, 'docs');
});

test('node test mode uses related+smoke on normal mobile PRs and full suite on master, configs, CI, deletes, or unclassifiable changes', () => {
  const registry = JSON.parse(fs.readFileSync(new URL('./ci-module-contracts.json', import.meta.url)));
  const decide = (eventName, changes) => decideWorkflowScope({
    eventName, product: true,
    shadowPlan: plan(changes, { baseManifest: registry, headManifest: registry }),
  });
  assert.equal(decide('pull_request', [{ status: 'M', path: 'apps/mobile/src/utils/a.ts' }]).nodeTestMode, 'related');
  assert.equal(decide('pull_request', [{ status: 'M', path: 'apps/mobile/src/utils/a.ts' }, { status: 'M', path: 'README.md' }]).nodeTestMode, 'related');
  assert.equal(decide('pull_request', [{ status: 'A', path: 'apps/mobile/src/__tests__/new.test.ts' }]).nodeTestMode, 'related');
  assert.equal(decide('push', [{ status: 'M', path: 'apps/mobile/src/utils/a.ts' }]).nodeTestMode, 'full');
  assert.equal(decideWorkflowScope({
    eventName: 'push', ref: 'refs/heads/feature/example', product: true,
    shadowPlan: plan([{ status: 'M', path: 'apps/mobile/src/utils/a.ts' }], { baseManifest: registry, headManifest: registry }),
  }).nodeTestMode, 'related');
  assert.equal(decideWorkflowScope({
    eventName: 'push', ref: 'refs/heads/master', product: true,
    shadowPlan: plan([{ status: 'M', path: 'apps/mobile/src/utils/a.ts' }], { baseManifest: registry, headManifest: registry }),
  }).nodeTestMode, 'full');
  assert.equal(decide('workflow_dispatch', [{ status: 'M', path: 'apps/mobile/src/utils/a.ts' }]).nodeTestMode, 'full');
  for (const change of [
    { status: 'D', path: 'apps/mobile/src/utils/a.ts' },
    { status: 'R', oldPath: 'apps/mobile/src/utils/a.ts', path: 'apps/mobile/src/utils/b.ts' },
    { status: 'M', path: 'apps/mobile/package.json' },
    { status: 'M', path: 'apps/mobile/tsconfig.json' },
    { status: 'M', path: 'apps/mobile/jest.config.js' },
    { status: 'M', path: 'apps/mobile/test/shardSequencer.cjs' },
    { status: 'M', path: 'apps/mobile/scripts/check-changed-coverage.mjs' },
    { status: 'M', path: '.github/workflows/ci.yml' },
    { status: 'M', path: 'scripts/check-workflow-scope.py' },
    { status: 'M', path: 'supabase/migrations/a.sql' },
    { status: 'M', path: 'unknown.ts' },
  ]) {
    assert.equal(decide('pull_request', [change]).nodeTestMode, 'full', JSON.stringify(change));
  }
});

test('fixed workflow gates exactly match the planner registry', () => {
  const workflow = fs.readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const required = workflow.match(/  ci-required:\r?\n    needs: \[([^\]]+)\]/)[1].split(',').map(s => s.trim());
  assert.deepEqual(required.filter(job => !['scope', 'node-tests', 'coverage-merge'].includes(job)).sort(), [...Object.keys(JOB_GROUPS), ...Object.keys(IMMEDIATE_JOBS)].sort());
  for (const job of Object.keys(IMMEDIATE_JOBS)) {
    const block = workflow.slice(workflow.indexOf(`  ${job}:`)).split(/\r?\n  \S/)[0];
    assert.match(block, /\r?\n    needs: scope\r?\n    if: needs\.scope\.outputs\.validated != 'true'\r?\n/,
      `${job} must wait only for scope, and skip only for a validated tree`);
  }
  for (const job of Object.keys(JOB_GROUPS)) {
    const block = workflow.slice(workflow.indexOf(`  ${job}:`)).split(/\r?\n  \S/)[0];
    assert.ok(block.includes(`fromJSON(needs.scope.outputs.expected_jobs)['${job}']`), job);
  }
  const scopeBlock = workflow.slice(workflow.indexOf('  scope:')).split(/\r?\n  \S/)[0];
  assert.ok(!scopeBlock.includes('Verify workflow tooling'), 'scope must stay free of CI-tooling self-tests');
  for (const output of ['product', 'mode', 'node_test_mode', 'groups', 'expected_jobs']) assert.ok(workflow.includes(output + ": " + "$" + "{{ steps.scope.outputs." + output + " }}"));
  const verify = workflow.slice(workflow.indexOf('  formal-meta:')).split(/\r?\n  \S/)[0];
  const selected = "contains(fromJSON(needs.scope.outputs.groups), 'location-sync-formal')";
  const steps = [
    'Set up Java for location sync verification', 'Download pinned TLA tools',
    'Verify location sync model and real source replay', 'Upload location sync formal evidence',
  ].map(name => verify.split(`      - name: ${name}`)[1].split(/\r?\n      - /)[0]);
  for (const step of steps.slice(0, 3)) assert.ok(step.includes(`if: ${selected}`));
  assert.match(steps[0], /uses: actions\/setup-java@[a-f0-9]{40}/);
  assert.ok(steps[0].includes('distribution: temurin'));
  assert.ok(steps[0].includes("java-version: '21'"));
  assert.ok(steps[1].includes('https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar'));
  assert.ok(steps[2].includes('working-directory: ${{ github.workspace }}'));
  assert.ok(steps[2].includes('TLA2TOOLS_JAR: ${{ runner.temp }}/tla2tools-v1.7.4.jar'));
  assert.ok(steps[2].includes('run: node .cursor/skills/verify-location-sync-formally/scripts/check.cjs'));
  assert.ok(steps[3].includes(`if: always() && ${selected}`));
  assert.ok(steps[3].includes('include-hidden-files: true'));
  const evidencePaths = steps[3].split('path: |')[1].split('include-hidden-files:')[0].trim().split(/\r?\n/).map(line => line.trim());
  assert.deepEqual(evidencePaths, [
    '.cursor/skills/verify-location-sync-formally/.tmp/summary.json',
    '.cursor/skills/verify-location-sync-formally/.tmp/*/tlc.log',
  ]);
});
