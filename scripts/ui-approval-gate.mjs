import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const REQUIRED_LABEL = 'ui-approved';
const API_ORIGIN = 'https://api.github.com';
const SHA_PATTERN = /^[0-9a-f]{40}$/;
const REPOSITORY_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\/[A-Za-z0-9_.-]{1,100}$/;
const TIMEOUT_MS = 30_000;
const MAX_LABEL_PAGES = 10;

const UI_EXCLUDED_PREFIXES = Object.freeze([
  'apps/mobile/src/__tests__/',
  'apps/mobile/test/',
  'apps/mobile/scripts/',
]);

const UI_EXACT_PATHS = new Set([
  'apps/mobile/App.tsx',
  'apps/mobile/src/theme.ts',
  'apps/mobile/src/glass.ts',
  'apps/mobile/src/constants/avatars.ts',
  'apps/mobile/src/hooks/useAdaptiveLayout.ts',
  'apps/mobile/src/hooks/useReduceTransparency.ts',
  'apps/mobile/src/native/liquidGlass.tsx',
  'apps/mobile/src/native/d6Pane.ts',
  'apps/mobile/src/native/menu.ts',
  'apps/mobile/modules/hither-metrics/ios/HitherPaneView.swift',
  'apps/mobile/modules/hither-metrics/ios/HitherPaneGeometry.swift',
  'apps/mobile/ios/Hither/SplashScreen.storyboard',
]);

const UI_PREFIXES = Object.freeze([
  'apps/mobile/src/screens/',
  'apps/mobile/src/components/',
  'apps/mobile/src/onboarding/',
  'apps/mobile/src/featureTour/',
  'apps/mobile/src/navigation/',
  'apps/mobile/src/theme/',
  'apps/mobile/src/i18n/',
  'apps/mobile/src/a11y/',
  'apps/mobile/assets/',
  'apps/mobile/targets/live-activity/',
  'apps/mobile/modules/hither-live-activity/',
  'apps/mobile/modules/hither-menu/',
  'apps/mobile/modules/hither-sheet-pane-tabs/',
  'apps/mobile/ios/Hither/Images.xcassets/',
  'apps/mobile/ios/Hither/en.lproj/',
]);

const TEST_FILE_PATTERN = /(?:^|\/)[^/]+\.(?:test|spec)\.[^/]+$/i;
const REACT_NATIVE_MAPS_PATCH_PATTERN = /^apps\/mobile\/patches\/react-native-maps\+.*\.patch$/;

export function isUiPath(filePath) {
  if (typeof filePath !== 'string' || filePath.length === 0) return false;
  const normalized = filePath.replace(/\\/g, '/');
  if (normalized.toLowerCase().endsWith('.md')) return false;
  if (UI_EXCLUDED_PREFIXES.some(prefix => normalized.startsWith(prefix))) return false;
  if (TEST_FILE_PATTERN.test(normalized)) return false;
  if (UI_EXACT_PATHS.has(normalized)) return true;
  if (UI_PREFIXES.some(prefix => normalized.startsWith(prefix))) return true;
  if (normalized.startsWith('apps/mobile/src/') && normalized.endsWith('.tsx')) return true;
  if (REACT_NATIVE_MAPS_PATCH_PATTERN.test(normalized)) return true;
  if (normalized.startsWith('apps/legal-site/') && (normalized.endsWith('.html') || normalized.endsWith('.css'))) {
    return true;
  }
  return false;
}

export function createGitRunner(cwd = process.cwd()) {
  return (args, options = {}) => execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
    ...options,
  });
}

export function ensureCommitAvailable(sha, git, { allowMissing = false } = {}) {
  if (!SHA_PATTERN.test(sha)) {
    if (allowMissing) return false;
    throw new Error(`Invalid commit SHA: ${String(sha)}`);
  }
  try {
    git(['cat-file', '-e', `${sha}^{commit}`]);
    return true;
  } catch {
    try {
      git(['fetch', '--no-tags', 'origin', sha]);
      git(['cat-file', '-e', `${sha}^{commit}`]);
      return true;
    } catch {
      if (allowMissing) return false;
      throw new Error(`Unable to resolve commit ${sha} locally or from origin.`);
    }
  }
}

export function computeUiDiffState(baseSha, commitSha, git) {
  const mergeBase = git(['merge-base', baseSha, commitSha]).trim();
  if (!SHA_PATTERN.test(mergeBase)) {
    throw new Error(`Invalid merge-base for ${baseSha} and ${commitSha}`);
  }
  const rawNames = git(['diff', '--no-renames', '--name-only', '-z', mergeBase, commitSha]);
  const changedFiles = rawNames.split('\0').filter(Boolean);
  const uiFiles = [...new Set(changedFiles.filter(isUiPath))].sort();
  if (uiFiles.length === 0) {
    return { mergeBase, uiFiles: [], patchId: null };
  }
  const diffChunks = [];
  const chunkSize = 200;
  for (let i = 0; i < uiFiles.length; i += chunkSize) {
    const batch = uiFiles.slice(i, i + chunkSize);
    diffChunks.push(git(['diff', '--no-renames', '--binary', mergeBase, commitSha, '--', ...batch]));
  }
  const diff = diffChunks.join('');
  if (diff.length === 0) {
    return { mergeBase, uiFiles, patchId: null };
  }
  const patchIdOutput = git(['patch-id', '--verbatim'], { input: diff }).trim();
  const patchId = patchIdOutput.split(/\s+/)[0] || null;
  if (!patchId || !SHA_PATTERN.test(patchId)) {
    throw new Error(`Unable to compute UI patch-id for ${commitSha}`);
  }
  return { mergeBase, uiFiles, patchId };
}

function buildApiHeaders(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'hither-ui-approval-gate',
  };
}

function repositoryPath(repository) {
  if (typeof repository !== 'string' || !REPOSITORY_PATTERN.test(repository)) {
    throw new Error(`Invalid repository: ${String(repository)}`);
  }
  const [owner, repo] = repository.split('/');
  if (repo === '.' || repo === '..') {
    throw new Error(`Invalid repository: ${repository}`);
  }
  return `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

export function createGitHubLabelClient({ repository, token, fetchImpl = globalThis.fetch, timeoutMs = TIMEOUT_MS }) {
  const repoPath = repositoryPath(repository);
  if (typeof token !== 'string' || token.length === 0 || /\s/.test(token)) {
    throw new Error('Missing or invalid GITHUB_TOKEN');
  }
  const headers = buildApiHeaders(token);

  async function request(method, apiPath) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(new URL(apiPath, API_ORIGIN), {
        method,
        redirect: 'error',
        headers,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async listLabels(pullNumber) {
      const labels = [];
      for (let page = 1; page <= MAX_LABEL_PAGES; page += 1) {
        const res = await request(
          'GET',
          `/repos/${repoPath}/issues/${pullNumber}/labels?per_page=100&page=${page}`,
        );
        if (res.status !== 200) {
          throw new Error(`GitHub API list labels failed with status ${res.status}`);
        }
        const batch = await res.json();
        if (!Array.isArray(batch)) {
          throw new Error('GitHub API list labels returned a non-array response');
        }
        for (const item of batch) {
          if (item && typeof item.name === 'string') {
            labels.push(item.name);
          }
        }
        if (batch.length < 100) return labels;
      }
      throw new Error('PR has more than 1000 labels; aborting live label read');
    },

    async removeLabel(pullNumber, labelName) {
      const res = await request(
        'DELETE',
        `/repos/${repoPath}/issues/${pullNumber}/labels/${encodeURIComponent(labelName)}`,
      );
      if (res.status === 200 || res.status === 204) return { removed: true, status: res.status };
      if (res.status === 404) return { removed: false, status: 404 };
      throw new Error(`GitHub API remove label failed with status ${res.status}`);
    },
  };
}

function formatUiFilesSummary(uiFiles) {
  const limit = 20;
  const shown = uiFiles.slice(0, limit).map(file => `  - ${file}`);
  if (uiFiles.length > limit) {
    shown.push(`  - ...其餘 ${uiFiles.length - limit} 個 UI 檔案`);
  }
  return shown.join('\n');
}

function buildWaitingMessage({ uiFiles, labelRemoved, removalError }) {
  const lines = [];
  if (labelRemoved) {
    lines.push(
      `新的 commit 變更了此 PR 的 UI diff，已自動移除 \`${REQUIRED_LABEL}\` 標籤。`,
    );
  } else if (removalError) {
    lines.push(
      `新的 commit 變更了此 PR 的 UI diff，但無法自動移除 \`${REQUIRED_LABEL}\` 標籤（${removalError}），已維持擋下狀態。`,
    );
  }
  lines.push(
    `此 PR 包含使用者可見的 UI 變更，目前正等待 alex 檢視截圖並加上 \`${REQUIRED_LABEL}\` 標籤後才能合併。這不是程式碼錯誤；agent 不得自行加上 \`${REQUIRED_LABEL}\` 標籤，也不需要把這個紅燈當成程式碼問題去「修復」。`,
  );
  lines.push(`偵測到的 UI 變更檔案（共 ${uiFiles.length} 個）：`);
  lines.push(formatUiFilesSummary(uiFiles));
  return lines.join('\n');
}

export async function evaluateUiApproval({ payload, git, labelClient }) {
  const pr = payload?.pull_request;
  const pullNumber = pr?.number;
  const baseSha = pr?.base?.sha;
  const headSha = payload?.action === 'synchronize' && typeof payload?.after === 'string'
    ? payload.after
    : pr?.head?.sha;
  const action = payload?.action ?? '';

  if (!Number.isSafeInteger(pullNumber) || pullNumber <= 0) {
    throw new Error('Missing valid pull_request.number in event payload');
  }
  if (!SHA_PATTERN.test(baseSha ?? '') || !SHA_PATTERN.test(headSha ?? '')) {
    throw new Error('Missing valid pull_request base/head SHA in event payload');
  }

  ensureCommitAvailable(baseSha, git);
  ensureCommitAvailable(headSha, git);

  const afterState = computeUiDiffState(baseSha, headSha, git);
  const liveLabels = await labelClient.listLabels(pullNumber);
  const hasLabel = liveLabels.includes(REQUIRED_LABEL);

  if (afterState.uiFiles.length === 0) {
    if (action === 'synchronize' && hasLabel) {
      try {
        await labelClient.removeLabel(pullNumber, REQUIRED_LABEL);
      } catch {
        // Non-UI PR still passes even if a stale label cannot be cleaned up on a read-only token.
      }
    }
    return {
      ok: true,
      reason: 'no-ui-changes',
      uiFiles: [],
      message: '此 PR 未變更使用者可見的 UI 檔案，ui-approval 檢查通過。',
    };
  }

  if (!hasLabel) {
    return {
      ok: false,
      reason: 'missing-label',
      uiFiles: afterState.uiFiles,
      message: buildWaitingMessage({ uiFiles: afterState.uiFiles, labelRemoved: false }),
    };
  }

  if (action === 'synchronize') {
    const beforeSha = payload?.before;
    const beforeAvailable = typeof beforeSha === 'string' && ensureCommitAvailable(beforeSha, git, { allowMissing: true });
    let beforeState = null;
    if (beforeAvailable) {
      try {
        beforeState = computeUiDiffState(baseSha, beforeSha, git);
      } catch {
        beforeState = null;
      }
    }

    const patchUnchanged = Boolean(
      beforeState &&
      beforeState.patchId !== null &&
      afterState.patchId !== null &&
      beforeState.patchId === afterState.patchId,
    );

    if (patchUnchanged) {
      return {
        ok: true,
        reason: 'ui-diff-unchanged',
        uiFiles: afterState.uiFiles,
        patchId: afterState.patchId,
        message: `新推入的 commit 未改變此 PR 的 UI diff（patch-id: ${afterState.patchId}），保留 \`${REQUIRED_LABEL}\` 標籤並通過檢查。`,
      };
    }

    let labelRemoved = false;
    let removalError = '';
    try {
      const result = await labelClient.removeLabel(pullNumber, REQUIRED_LABEL);
      labelRemoved = result.removed;
    } catch (error) {
      removalError = error instanceof Error ? error.message : String(error);
    }

    return {
      ok: false,
      reason: 'ui-diff-changed',
      uiFiles: afterState.uiFiles,
      labelRemoved,
      removalError: removalError || undefined,
      message: buildWaitingMessage({
        uiFiles: afterState.uiFiles,
        labelRemoved,
        removalError,
      }),
    };
  }

  return {
    ok: true,
    reason: 'approved',
    uiFiles: afterState.uiFiles,
    patchId: afterState.patchId,
    message: `已透過 GitHub API 確認 \`${REQUIRED_LABEL}\` 標籤存在，ui-approval 檢查通過。`,
  };
}

export async function runFromEnv(env, {
  git = createGitRunner(),
  fetchImpl = globalThis.fetch,
  stdout = text => process.stdout.write(text),
  stderr = text => process.stderr.write(text),
} = {}) {
  const eventPath = env.GITHUB_EVENT_PATH;
  if (!eventPath) {
    stderr('Missing GITHUB_EVENT_PATH\n');
    return 1;
  }
  const payload = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
  const labelClient = createGitHubLabelClient({
    repository: env.GITHUB_REPOSITORY,
    token: env.GITHUB_TOKEN,
    fetchImpl,
  });
  const result = await evaluateUiApproval({ payload, git, labelClient });
  if (result.ok) {
    stdout(`${result.message}\n`);
    return 0;
  }
  stderr(`${result.message}\n`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runFromEnv(process.env).then(
    code => { process.exitCode = code; },
    error => {
      process.stderr.write(`ui-approval gate failed: ${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    },
  );
}
