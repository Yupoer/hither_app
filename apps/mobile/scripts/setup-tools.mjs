import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const tools = path.join(root, 'tools/ci');
const MARKER = '# hither-pre-push';
// The hooks directory is shared by every worktree, so a checkout without lefthook.yml must pass untouched.
const HOOK = `#!/bin/sh
${MARKER}
root="$(git rev-parse --show-toplevel)"
[ -f "$root/lefthook.yml" ] || exit 0
lefthook="$root/tools/ci/node_modules/lefthook/bin/index.js"
if [ ! -f "$lefthook" ]; then
  echo "pre-push: tools are not installed. Run: bash scripts/install-mobile-dependencies.sh" >&2
  exit 1
fi
# --force: lefthook skips a push whose file list is empty, such as a fast-forward of an already pushed branch.
exec node "$lefthook" run pre-push --no-auto-install --force "$@"
`;

function installHook() {
  const git = spawnSync('git', ['rev-parse', '--git-path', 'hooks'], { cwd: root, encoding: 'utf8' });
  if (git.status !== 0) return;
  const hook = path.resolve(root, git.stdout.trim(), 'pre-push');
  if (fs.existsSync(hook) && !fs.readFileSync(hook, 'utf8').includes(MARKER)) {
    throw new Error(`${hook} already exists and is not the Hither hook. Inspect it, then move it aside and reinstall.`);
  }
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, HOOK, { mode: 0o755 });
  fs.chmodSync(hook, 0o755);
}

if (!process.env.EAS_BUILD && !process.env.CI_SKIP_TOOLS && fs.existsSync(path.join(tools, 'package.json'))) {
  if (!process.env.CI) installHook();
  const install = spawnSync('bun', ['install', '--frozen-lockfile'], { cwd: tools, stdio: 'inherit' });
  if (install.error?.code === 'ENOENT') {
    console.warn('setup-tools: Bun is not on PATH, so the fast-gate tools were not installed and git push stays blocked. Install Bun, then run: node apps/mobile/scripts/setup-tools.mjs');
  } else if (install.status !== 0) {
    process.exit(install.status ?? 1);
  }
}
