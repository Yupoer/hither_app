import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { PR_META_PATTERN, prepareCreate, withPrMeta } from './pr-meta.mjs';

const template = fs.readFileSync(new URL('../.github/pull_request_template.md', import.meta.url), 'utf8');

test('the local marker pattern is the one CI resolves META_PARENT with', () => {
  const workflow = fs.readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const ci = /const marker = (\/.+\/[a-z]*);/.exec(workflow);
  assert(ci, 'ci.yml declares the META_PARENT marker pattern');
  assert.equal(ci[1], String(PR_META_PATTERN));
});

test('the PR template already satisfies the CI gate', () => {
  assert.equal(template.match(PR_META_PATTERN)?.[1], 'pure-chore');
});

test('marking a body appends pure-chore once and keeps an existing parent', () => {
  assert.equal(withPrMeta('## Why\n\n'), '## Why\n\n<!-- hither-test-meta parent: pure-chore -->\n');
  assert.equal(withPrMeta(''), '<!-- hither-test-meta parent: pure-chore -->\n');
  const marked = '## Why\n<!-- hither-test-meta parent: 178 -->\n';
  assert.equal(withPrMeta(marked), marked);
  assert.equal(withPrMeta(marked, 'pure-chore'), '## Why\n<!-- hither-test-meta parent: pure-chore -->\n');
  assert.equal(withPrMeta('Body', '42'), 'Body\n\n<!-- hither-test-meta parent: 42 -->\n');
  assert.throws(() => withPrMeta('Body', 'issue 42'), /Invalid PR meta parent/);
});

test('create marks an explicit body, a body file or the template, and passes other flags through', () => {
  const read = file => ({ 'notes.md': '## Notes\n' })[file];
  assert.deepEqual(prepareCreate(['--title', 'fix: x', '--body', '## Why'], { readFile: read, template }), {
    args: ['--title', 'fix: x'], body: '## Why\n\n<!-- hither-test-meta parent: pure-chore -->\n',
  });
  assert.deepEqual(prepareCreate(['-F', 'notes.md', '--meta-parent=178', '--draft'], { readFile: read, template }), {
    args: ['--draft'], body: '## Notes\n\n<!-- hither-test-meta parent: 178 -->\n',
  });
  const fromTemplate = prepareCreate(['--title', 't'], { readFile: read, template });
  assert.match(fromTemplate.body, /^## Why/);
  assert.equal(fromTemplate.body.match(PR_META_PATTERN)[1], 'pure-chore');
  assert.throws(() => prepareCreate(['--fill'], { readFile: read, template }), /--fill lets gh write the body/);
  assert.throws(() => prepareCreate(['--body'], { readFile: read, template }), /--body needs a value/);
});
