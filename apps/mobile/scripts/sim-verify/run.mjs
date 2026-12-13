#!/usr/bin/env node
// Hither entry point for the visual-verify iOS simulator adapter (user-level skill: ~/.claude/skills/visual-verify).
//   node scripts/sim-verify/run.mjs [--scenarios ipad,duo-folded] [--out DIR] [--force-build] [--keep-raw] [--restore APP]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const skillDir = process.env.VISUAL_VERIFY_DIR ?? path.join(os.homedir(), '.claude/skills/visual-verify');
const adapter = path.join(skillDir, 'scripts/ios-sim.mjs');
if (!fs.existsSync(adapter)) {
  console.error(`visual-verify skill not found at ${skillDir}; set VISUAL_VERIFY_DIR.`);
  process.exit(2);
}
const config = fileURLToPath(new URL('./sim-verify.config.json', import.meta.url));
const result = spawnSync(process.execPath, [adapter, '--config', config, ...process.argv.slice(2)], { stdio: 'inherit' });
process.exit(result.status ?? 1);
