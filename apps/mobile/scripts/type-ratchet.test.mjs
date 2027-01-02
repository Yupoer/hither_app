import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(path.join(appRoot, 'package.json'));
const { ESLint } = require('eslint');

async function lintSnippet(code, relPath = 'src/utils/__ratchet_probe__.ts') {
  const eslint = new ESLint({ cwd: appRoot });
  const [result] = await eslint.lintText(code, { filePath: path.join(appRoot, relPath) });
  return result.messages.filter((m) => m.severity === 2).map((m) => m.ruleId);
}

test('type-safety ratchet blocks explicit any, double assertions, and unvalidated JSON.parse in new code', async () => {
  const anyErrors = await lintSnippet('export const bad = (x: any) => x;\n');
  assert.ok(anyErrors.includes('@typescript-eslint/no-explicit-any'), `expected no-explicit-any, got ${anyErrors}`);

  const doubleAsErrors = await lintSnippet('export const bad = (x: string) => x as unknown as number;\n');
  assert.ok(doubleAsErrors.includes('hither/no-double-assertion'), `expected no-double-assertion, got ${doubleAsErrors}`);

  const rawParseErrors = await lintSnippet('export const bad = (s: string) => JSON.parse(s);\n');
  assert.ok(rawParseErrors.includes('hither/no-unvalidated-json-parse'), `expected no-unvalidated-json-parse, got ${rawParseErrors}`);

  const castParseErrors = await lintSnippet('export const bad = (s: string) => JSON.parse(s) as { a: number };\n');
  assert.ok(castParseErrors.includes('hither/no-unvalidated-json-parse'), `expected no-unvalidated-json-parse, got ${castParseErrors}`);
});

test('type-safety ratchet allows unknown-typed JSON.parse and validated narrowing', async () => {
  const cleanErrors = await lintSnippet(`
export function good(raw: string): number | null {
  const parsed: unknown = JSON.parse(raw);
  return typeof parsed === 'number' ? parsed : null;
}
`);
  assert.deepEqual(cleanErrors, []);
});
