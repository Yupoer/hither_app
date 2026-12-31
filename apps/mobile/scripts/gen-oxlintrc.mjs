import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const eslintConfig = require('../eslint.config.js');
const eslintOnly = require('./eslint-only-rules.cjs');
const target = new URL('../../../.oxlintrc.json', import.meta.url);
const PREFIX = 'apps/mobile/';

// Existing code that Oxlint reports and the ESLint rule of the same name does not. Kept visible as warnings; shrink over time.
const STRICTER_THAN_ESLINT = {
  'react/display-name': ['src/__tests__/sheetPresentationAdaptive.test.tsx'],
  'react/immutability': ['src/components/AppText.tsx'],
  'react/no-children-prop': ['src/__tests__/settingsSheetResources.test.ts'],
  'react/purity': [
    'src/components/DestinationReorderList.tsx',
    'src/onboarding/steps/L3DepartureStep.tsx',
    'src/screens/MapScreen/components/D6RouteDates.tsx',
    'src/screens/MapScreen/components/RefreshLocationsButton.tsx',
  ],
  'react/refs': ['src/components/AppText.tsx'],
};

const oxName = name => name
  .replace(/^@typescript-eslint\/(no-dupe-class-members|no-redeclare|no-unused-vars|no-useless-constructor)$/, '$1')
  .replace(/^@typescript-eslint\//, 'typescript/')
  .replace(/^react-hooks\//, 'react/');
const severity = value => ({ 0: 'off', 1: 'warn', 2: 'error' })[value] ?? value;
const oxValue = value => {
  const [level, ...options] = [value].flat();
  return options.length && severity(level) !== 'off' ? [severity(level), ...options] : severity(level);
};
const glob = pattern => pattern.startsWith('**/') ? pattern : `${PREFIX}${pattern}`;

const rulesOf = entry => Object.entries(entry.rules ?? {});
// A rule that is off everywhere needs no translation, and Oxlint rejects the ones it does not know.
const active = new Set(eslintConfig.flatMap(rulesOf)
  .filter(([, value]) => severity([value].flat()[0]) !== 'off')
  .map(([name]) => name));

const overrides = [];
for (const entry of eslintConfig) {
  const rules = Object.fromEntries(rulesOf(entry)
    .filter(([name]) => active.has(name) && !eslintOnly.has(name))
    .map(([name, value]) => [oxName(name), oxValue(value)]));
  if (!Object.keys(rules).length) continue;
  overrides.push({
    files: (entry.files ?? ['**/*']).map(glob),
    ...(entry.ignores ? { excludeFiles: entry.ignores.map(glob) } : {}),
    rules,
  });
}

for (const [rule, files] of Object.entries(STRICTER_THAN_ESLINT)) {
  const missing = files.filter(file => !fs.existsSync(new URL(`../${file}`, import.meta.url)));
  if (missing.length) throw new Error(`${rule} exception names a missing file: ${missing.join(', ')}`);
  overrides.push({ files: files.map(glob), rules: { [rule]: 'warn' } });
}

const output = `${JSON.stringify({
  $schema: './tools/ci/node_modules/oxlint/configuration_schema.json',
  plugins: ['typescript', 'import', 'react'],
  categories: { correctness: 'warn' },
  overrides,
}, null, 2)}\n`;

if (process.argv.includes('--check')) {
  const committed = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
  if (committed !== output) {
    console.error('.oxlintrc.json is out of date with apps/mobile/eslint.config.js. Run: node apps/mobile/scripts/gen-oxlintrc.mjs');
    process.exit(1);
  }
} else {
  fs.writeFileSync(target, output);
  console.log(`wrote ${fileURLToPath(target)}`);
}
