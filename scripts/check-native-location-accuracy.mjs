#!/usr/bin/env node
// Swift half of the fixed location contract (docs/product-decision-log.md): the native
// stream uses CLLocationUpdate.LiveConfiguration.default and no navigation-grade mode.
// The JS half is the no-restricted-syntax Accuracy rule in apps/mobile/eslint.config.js.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const FORBIDDEN = [
  [/\bkCLLocationAccuracyBest(?:ForNavigation)?\b/, 'navigation-grade accuracy (Highest/BestForNavigation)'],
  [/\.(?:automotiveNavigation|otherNavigation|fitness|airborne)\b/, 'navigation or fitness activity/live configuration'],
];

export function checkSwiftSource(text) {
  const problems = [];
  text.split('\n').forEach((line, index) => {
    const code = line.replace(/\/\/.*$/, '');
    for (const [pattern, reason] of FORBIDDEN) {
      if (pattern.test(code)) problems.push({ line: index + 1, reason });
    }
    for (const [, argument] of code.matchAll(/\bliveUpdates\(([^)]*)\)/g)) {
      if (argument.trim() !== '.default') problems.push({ line: index + 1, reason: `liveUpdates(${argument.trim()}) must be liveUpdates(.default)` });
    }
  });
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const listed = spawnSync('git', ['ls-files', '*.swift'], { cwd: root, encoding: 'utf8' });
  if (listed.status !== 0) throw new Error(listed.stderr);
  const files = listed.stdout.split('\n').filter(file => file && !file.includes('/Pods/'));
  let failures = 0;
  let liveUpdateCalls = 0;
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8');
    liveUpdateCalls += (text.match(/\bliveUpdates\(/g) ?? []).length;
    for (const { line, reason } of checkSwiftSource(text)) {
      console.error(`${file}:${line}: ${reason}`);
      failures++;
    }
  }
  if (liveUpdateCalls === 0) {
    console.error('check-native-location-accuracy: no liveUpdates( call found; update this check if the native stream moved');
    failures++;
  }
  if (failures) process.exit(1);
  console.log(`check-native-location-accuracy: ${files.length} Swift files, ${liveUpdateCalls} liveUpdates(.default) call(s)`);
}
