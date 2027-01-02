import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ATTESTATION_CONTEXT, CI_STEPS, ciRunSteps } from './ci-local.mjs';

const workflow = fs.readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const step = workflow.split('      - name: Resolve META_PARENT')[1]
  .split('      - name: Test meta (L1 map + L2 anti-fake)')[0];
const script = step.split('          script: |\n')[1].split('\n')
  .map((line) => line.replace(/^ {12}/, '')).join('\n');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const resolve = new AsyncFunction('context', 'github', 'core', script);
const marker = (parent) => `<!-- hither-test-meta parent: ${parent} -->`;

async function run({ ref = 'refs/pull/314/merge', eventName = 'pull_request', body = '',
  currentBody = marker('pure-chore'), error } = {}) {
  const outputs = {};
  const failures = [];
  const calls = [];
  await resolve({
    ref, eventName, repo: { owner: 'Yupoer', repo: 'hither_app' },
    payload: { pull_request: { number: 314, body } },
  }, { rest: { pulls: {
    async get(args) {
      calls.push(['get', args]);
      if (error) throw error;
      return { data: { body: currentBody } };
    },
  } } }, {
    setOutput: (key, value) => { outputs[key] = value; },
    setFailed: (message) => { failures.push(message); },
    info() {},
  });
  return { outputs, failures, calls };
}

const stale = await run();
assert.deepEqual(stale.outputs, { parent: 'pure-chore', whole_map: 'true' }, 'a marker added after PR creation must be read');
assert.deepEqual(stale.failures, []);
assert.deepEqual(stale.calls, [['get', { owner: 'Yupoer', repo: 'hither_app', pull_number: 314 }]]);

const changed = await run({ body: marker('pure-chore'), currentBody: marker('178') });
assert.deepEqual(changed.outputs, { parent: '178', whole_map: 'false' }, 'current metadata must replace a stale marker');
const removed = await run({ body: marker('pure-chore'), currentBody: null });
assert.deepEqual(removed.outputs, {}, 'a removed marker must not fall back to stale metadata');
assert.match(removed.failures[0], /Missing durable PR meta marker/);

for (const currentBody of ['', '<!-- hither-test-meta parent: -->']) {
  const result = await run({ currentBody });
  assert.deepEqual(result.outputs, {});
  assert.match(result.failures[0], /Missing durable PR meta marker/);
}

for (const ref of ['refs/heads/master', 'refs/heads/main']) {
  const result = await run({ ref, eventName: 'push' });
  assert.deepEqual(result.outputs, { parent: '', whole_map: 'true' });
  assert.deepEqual(result.calls, []);
}

for (const ref of ['refs/heads/deliver/local-workflow', 'refs/heads/feature/ci']) {
  const result = await run({ ref, eventName: 'workflow_dispatch' });
  assert.deepEqual(result.outputs, { parent: '', whole_map: 'true' }, 'a manual branch run validates the whole map without a PR');
  assert.deepEqual(result.failures, []);
  assert.deepEqual(result.calls, []);
}
await assert.rejects(run({ body: marker('pure-chore'), error: new Error('API denied') }), /API denied/);

const repoFile = (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const agents = repoFile('AGENTS.md');
for (const rule of [
  'hither_app 不使用 pull request',
  'bun run ci:local --push',
  '永遠不 force push',
  '併入 `master` 等於發布 production OTA',
  '`bun run ci:local` 必須完整通過',
  '不得手動貼 `ci-local-attestation`',
  '不得由本機或個人帳號貼同名 `ci-required`',
]) assert.ok(agents.includes(rule), `AGENTS.md lost the workflow rule: ${rule}`);
assert.match(repoFile('CLAUDE.md'), /^@AGENTS\.md$/m, 'CLAUDE.md must import the rules in AGENTS.md');
assert.match(repoFile('lefthook.yml'), /^pre-push:\n(?:  .*\n)*?      run: node scripts\/ci-local\.mjs --pre-push$/m,
  'lefthook.yml must run the full local CI before push');
assert.equal(JSON.parse(repoFile('apps/mobile/package.json')).scripts['ci:local'], 'node ../../scripts/ci-local.mjs');
assert.match(JSON.parse(repoFile('apps/mobile/package.json')).scripts.postinstall, /scripts\/setup-tools\.mjs/,
  'postinstall must install the pre-push hook');
assert.match(workflow, /^on:\n(?:  .*\n|\n)*?  workflow_dispatch:$/m, 'ci.yml must keep workflow_dispatch for branch runs');
const jobs = Object.fromEntries(workflow.split(/^jobs:\n/m)[1].split(/^(?=  [\w-]+:\n)/m)
  .map((block) => [block.match(/^  ([\w-]+):/)?.[1], block]));
assert.match(jobs['fast-gate'] ?? '', /^        run: node scripts\/fast-gate\.mjs$/m, 'ci.yml must keep the fast-gate job');
for (const job of ['workflow-tooling', 'node-tests', 'formal-meta', 'mobile-checks', 'backend']) {
  assert.doesNotMatch(jobs[job], /^    needs: .*fast-gate/m, `${job} must run in parallel with the fast gate`);
}
assert.match(jobs['fast-gate'], /^    if: needs\.scope\.outputs\.validated != 'true'$/m, 'only a validated tree may skip the fast gate');
assert.match(jobs['ci-required'], /^    needs: \[scope, fast-gate, workflow-tooling, formal-meta, node-tests, coverage-merge, mobile-checks, backend\]\n    if: always\(\)$/m,
  'ci-required must aggregate every gate');
assert.ok(repoFile('scripts/find-validated-tree.py').includes(`ATTESTATION_CONTEXT = "${ATTESTATION_CONTEXT}"`),
  'ci:local and scope must agree on the attestation context');
assert.doesNotMatch(repoFile('scripts/ci-local.mjs'), /['"]ci-required['"]/,
  'ci:local must never post a user commit status named ci-required because branch protection pins it to GitHub Actions');

// An attested tree skips these jobs, so ci:local must run every one of their steps.
const steps = ciRunSteps(workflow);
const ungated = ['scope', 'coverage-merge', 'benchmark-workers', 'benchmark-cache', 'ci-required', 'record-validated-tree', 'open-issue'];
assert.deepEqual(Object.keys(steps).filter(job => !ungated.includes(job)).sort(), Object.keys(CI_STEPS).sort(),
  'scripts/ci-local.mjs must cover every gate job in ci.yml');
for (const [job, covered] of Object.entries(CI_STEPS)) {
  assert.deepEqual(Object.keys(steps[job]).sort(), Object.keys(covered).sort(),
    `scripts/ci-local.mjs must cover every run step of ${job}`);
}

console.log('CI metadata checks passed');
