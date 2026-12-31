import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  REQUIRED_LABEL,
  computeUiDiffState,
  createGitHubLabelClient,
  createGitRunner,
  evaluateUiApproval,
  isUiPath,
} from './ui-approval-gate.mjs';

function makeTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-approval-gate-'));
  const hooksDir = path.join(dir, '.empty-hooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  const rawGit = createGitRunner(dir);
  const git = (args, options = {}) => rawGit([
    '-c', `core.hooksPath=${hooksDir}`,
    '-c', 'user.name=ui-approval-test',
    '-c', 'user.email=ui-approval-test@example.invalid',
    ...args,
  ], options);
  git(['init', '-b', 'master']);
  return { dir, git };
}

function writeAndCommit(dir, git, files, message) {
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = path.join(dir, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content);
  }
  git(['add', '--all']);
  git(['commit', '-m', message]);
  return git(['rev-parse', 'HEAD']).trim();
}

test('isUiPath matches user-visible UI files including PR #518 and rejects backend/test/docs', () => {
  const mustMatch = [
    'apps/mobile/App.tsx',
    'apps/mobile/src/screens/MapScreen.tsx',
    'apps/mobile/src/screens/MapScreen/components/D6HomeChrome.tsx',
    'apps/mobile/src/screens/MapScreen/d6GatheringHeader.ts',
    'apps/mobile/src/components/AccountSheet.tsx',
    'apps/mobile/src/onboarding/steps/IntroStep.tsx',
    'apps/mobile/src/featureTour/TourCard.ios.tsx',
    'apps/mobile/src/navigation/RootNavigator.tsx',
    'apps/mobile/src/theme.ts',
    'apps/mobile/src/theme/brand.ts',
    'apps/mobile/src/glass.ts',
    'apps/mobile/src/i18n/locales/zh.ts',
    'apps/mobile/src/a11y/useFontScaleBucket.ts',
    'apps/mobile/src/hooks/useAdaptiveLayout.ts',
    'apps/mobile/src/native/liquidGlass.tsx',
    'apps/mobile/src/native/d6Pane.ts',
    'apps/mobile/src/state/SessionNotifications.tsx',
    'apps/mobile/assets/icon.png',
    'apps/mobile/targets/live-activity/HitherLiveActivity.swift',
    'apps/mobile/modules/hither-live-activity/ios/HitherGroupAttributes.swift',
    'apps/mobile/modules/hither-metrics/ios/HitherPaneView.swift',
    'apps/mobile/modules/hither-menu/ios/HitherMenuModule.swift',
    'apps/mobile/modules/hither-sheet-pane-tabs/ios/HitherSheetPaneTabsModule.swift',
    'apps/mobile/ios/Hither/Images.xcassets/AppIcon.appiconset/App-Icon-1024x1024@1x.png',
    'apps/mobile/ios/Hither/SplashScreen.storyboard',
    'apps/mobile/ios/Hither/en.lproj/Localizable.strings',
    'apps/mobile/patches/react-native-maps+1.27.2.patch',
    'apps/legal-site/index.html',
    'apps/legal-site/styles.css',
  ];
  for (const file of mustMatch) {
    assert.equal(isUiPath(file), true, `Expected UI match: ${file}`);
  }

  const mustNotMatch = [
    'supabase/migrations/20261219000000_background_beat.sql',
    'supabase/functions/send-push/index.ts',
    'supabase/tests/background_beat.test.sql',
    'apps/mobile/src/__tests__/d6HomeChromeRenders.test.ts',
    'apps/mobile/src/__tests__/d6AddPlaceFlow.test.tsx',
    'apps/mobile/test/headless/source-inventory.json',
    'apps/mobile/scripts/sim-verify/journey-entry.tsx',
    'apps/mobile/src/api/services/NotificationService.ts',
    'apps/mobile/src/auth/oidcNonce.ts',
    'apps/mobile/src/state/groupSync.ts',
    'apps/mobile/src/utils/etaSmoothing.ts',
    'apps/mobile/modules/hither-location/ios/HitherLocationModule.swift',
    'apps/mobile/modules/hither-notifications/ios/HitherNotificationsModule.swift',
    'apps/mobile/patches/expo-sqlite+57.0.5.patch',
    'apps/legal-site/.well-known/apple-app-site-association',
    'apps/legal-site/_headers',
    '.github/workflows/ui-approval.yml',
    'scripts/ui-approval-gate.mjs',
    'release/ios-production-binary.json',
    'AGENTS.md',
    'docs/Hither Design System/README.md',
    'apps/mobile/src/screens/README.md',
  ];
  for (const file of mustNotMatch) {
    assert.equal(isUiPath(file), false, `Expected non-UI: ${file}`);
  }
});

test('gate passes non-UI PR, blocks unapproved UI PR, reads live labels, invalidates on UI change, and preserves label on master merge/rebase', async () => {
  const { dir, git } = makeTempRepo();
  try {
    const baseLines = Array.from({ length: 30 }, (_, i) => `export const line${i} = ${i};`).join('\n') + '\n';
    const baseSha = writeAndCommit(dir, git, {
      'apps/mobile/src/components/DemoCard.tsx': baseLines,
      'apps/mobile/assets/demo.png': Buffer.from([137, 80, 78, 71, 1, 2, 3, 4]),
      'supabase/functions/demo/index.ts': 'export const ok = true;\n',
    }, 'initial');

    git(['checkout', '-b', 'pr-backend']);
    const backendHead = writeAndCommit(dir, git, {
      'supabase/functions/demo/index.ts': 'export const ok = false;\n',
    }, 'backend change');

    const backendResult = await evaluateUiApproval({
      payload: {
        action: 'opened',
        pull_request: { number: 10, base: { sha: baseSha }, head: { sha: backendHead }, labels: [] },
      },
      git,
      labelClient: {
        async listLabels() { return []; },
        async removeLabel() { throw new Error('should not remove'); },
      },
    });
    assert.equal(backendResult.ok, true);
    assert.equal(backendResult.reason, 'no-ui-changes');

    git(['checkout', '-b', 'pr-ui', 'master']);
    const uiLines1 = baseLines.replace('export const line25 = 25;', 'export const line25 = 250;');
    const uiHead1 = writeAndCommit(dir, git, {
      'apps/mobile/src/components/DemoCard.tsx': uiLines1,
    }, 'ui change 1');

    const stalePayloadNoLiveLabel = await evaluateUiApproval({
      payload: {
        action: 'opened',
        pull_request: {
          number: 11,
          base: { sha: baseSha },
          head: { sha: uiHead1 },
          labels: [{ name: REQUIRED_LABEL }],
        },
      },
      git,
      labelClient: {
        async listLabels() { return []; },
        async removeLabel() { throw new Error('should not remove'); },
      },
    });
    assert.equal(stalePayloadNoLiveLabel.ok, false);
    assert.equal(stalePayloadNoLiveLabel.reason, 'missing-label');
    assert.match(stalePayloadNoLiveLabel.message, /alex/);
    assert.match(stalePayloadNoLiveLabel.message, /ui-approved/);
    assert.match(stalePayloadNoLiveLabel.message, /不是程式碼錯誤/);
    assert.match(stalePayloadNoLiveLabel.message, /不得自行加上/);

    const approvedLiveLabel = await evaluateUiApproval({
      payload: {
        action: 'labeled',
        pull_request: { number: 11, base: { sha: baseSha }, head: { sha: uiHead1 }, labels: [] },
      },
      git,
      labelClient: {
        async listLabels() { return [REQUIRED_LABEL]; },
        async removeLabel() { throw new Error('should not remove'); },
      },
    });
    assert.equal(approvedLiveLabel.ok, true);
    assert.equal(approvedLiveLabel.reason, 'approved');

    git(['checkout', 'master']);
    const masterShiftedLines = 'export const addedTop1 = 1;\nexport const addedTop2 = 2;\n' + baseLines;
    const newMasterSha = writeAndCommit(dir, git, {
      'apps/mobile/src/components/DemoCard.tsx': masterShiftedLines,
      'apps/mobile/src/components/OtherScreen.tsx': 'export const other = 1;\n',
    }, 'master advances');

    git(['checkout', 'pr-ui']);
    git(['merge', '--no-edit', 'master']);
    const mergedHead = git(['rev-parse', 'HEAD']).trim();

    const masterMergeOnly = await evaluateUiApproval({
      payload: {
        action: 'synchronize',
        before: uiHead1,
        after: mergedHead,
        pull_request: { number: 11, base: { sha: newMasterSha }, head: { sha: mergedHead } },
      },
      git,
      labelClient: {
        async listLabels() { return [REQUIRED_LABEL]; },
        async removeLabel() { throw new Error('must keep label on master-only merge'); },
      },
    });
    assert.equal(masterMergeOnly.ok, true);
    assert.equal(masterMergeOnly.reason, 'ui-diff-unchanged');

    git(['checkout', '-b', 'pr-ui-rebased', uiHead1]);
    git(['rebase', 'master']);
    const rebasedHead = git(['rev-parse', 'HEAD']).trim();
    const masterRebaseOnly = await evaluateUiApproval({
      payload: {
        action: 'synchronize',
        before: uiHead1,
        after: rebasedHead,
        pull_request: { number: 12, base: { sha: newMasterSha }, head: { sha: rebasedHead } },
      },
      git,
      labelClient: {
        async listLabels() { return [REQUIRED_LABEL]; },
        async removeLabel() { throw new Error('must keep label on master-only rebase'); },
      },
    });
    assert.equal(masterRebaseOnly.ok, true);
    assert.equal(masterRebaseOnly.reason, 'ui-diff-unchanged');

    git(['checkout', 'pr-ui']);

    const nonUiCommitHead = writeAndCommit(dir, git, {
      'apps/mobile/src/__tests__/demo.test.ts': 'export const t = 1;\n',
    }, 'add test only');

    const nonUiPush = await evaluateUiApproval({
      payload: {
        action: 'synchronize',
        before: mergedHead,
        after: nonUiCommitHead,
        pull_request: { number: 11, base: { sha: newMasterSha }, head: { sha: nonUiCommitHead } },
      },
      git,
      labelClient: {
        async listLabels() { return [REQUIRED_LABEL]; },
        async removeLabel() { throw new Error('must keep label on non-UI commit'); },
      },
    });
    assert.equal(nonUiPush.ok, true);
    assert.equal(nonUiPush.reason, 'ui-diff-unchanged');

    const uiLines2 = fs.readFileSync(path.join(dir, 'apps/mobile/src/components/DemoCard.tsx'), 'utf8')
      .replace('export const line25 = 250;', 'export const line25 = 251;');
    const uiHead2 = writeAndCommit(dir, git, {
      'apps/mobile/src/components/DemoCard.tsx': uiLines2,
    }, 'ui change 2');

    const removedCalls = [];
    const uiChanged = await evaluateUiApproval({
      payload: {
        action: 'synchronize',
        before: nonUiCommitHead,
        after: uiHead2,
        pull_request: { number: 11, base: { sha: newMasterSha }, head: { sha: uiHead2 } },
      },
      git,
      labelClient: {
        async listLabels() { return [REQUIRED_LABEL]; },
        async removeLabel(prNum, label) {
          removedCalls.push([prNum, label]);
          return { removed: true, status: 200 };
        },
      },
    });
    assert.equal(uiChanged.ok, false);
    assert.equal(uiChanged.reason, 'ui-diff-changed');
    assert.equal(uiChanged.labelRemoved, true);
    assert.deepEqual(removedCalls, [[11, REQUIRED_LABEL]]);

    const binChangedHead = writeAndCommit(dir, git, {
      'apps/mobile/assets/demo.png': Buffer.from([137, 80, 78, 71, 9, 9, 9, 9]),
    }, 'binary ui asset change');
    const binBeforeState = computeUiDiffState(newMasterSha, uiHead2, git);
    const binAfterState = computeUiDiffState(newMasterSha, binChangedHead, git);
    assert.notEqual(binBeforeState.patchId, binAfterState.patchId);

    const forkRemoveFailed = await evaluateUiApproval({
      payload: {
        action: 'synchronize',
        before: uiHead2,
        after: binChangedHead,
        pull_request: { number: 11, base: { sha: newMasterSha }, head: { sha: binChangedHead } },
      },
      git,
      labelClient: {
        async listLabels() { return [REQUIRED_LABEL]; },
        async removeLabel() { throw new Error('GitHub API remove label failed with status 403'); },
      },
    });
    assert.equal(forkRemoveFailed.ok, false);
    assert.equal(forkRemoveFailed.reason, 'ui-diff-changed');
    assert.match(forkRemoveFailed.message, /403/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('GitHub label client reads paginated live labels and removes label without trusting payload', async () => {
  const calls = [];
  const client = createGitHubLabelClient({
    repository: 'Yupoer/hither_app',
    token: 'ghs_test_token',
    async fetchImpl(url, init) {
      calls.push([init.method, url.toString()]);
      if (init.method === 'GET') {
        return new Response(JSON.stringify([{ name: 'enhancement' }, { name: REQUIRED_LABEL }]), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    },
  });
  const labels = await client.listLabels(528);
  assert.deepEqual(labels, ['enhancement', REQUIRED_LABEL]);
  const removed = await client.removeLabel(528, REQUIRED_LABEL);
  assert.deepEqual(removed, { removed: true, status: 200 });
  assert.deepEqual(calls, [
    ['GET', 'https://api.github.com/repos/Yupoer/hither_app/issues/528/labels?per_page=100&page=1'],
    ['DELETE', 'https://api.github.com/repos/Yupoer/hither_app/issues/528/labels/ui-approved'],
  ]);
});

test('workflow contract stays a separate non-skipped ui-approval job and AGENTS.md documents it', () => {
  const workflow = fs.readFileSync(new URL('../.github/workflows/ui-approval.yml', import.meta.url), 'utf8');
  const ci = fs.readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  const agents = fs.readFileSync(new URL('../AGENTS.md', import.meta.url), 'utf8');

  assert.match(workflow, /branches:\s*\["master"\]/);
  assert.match(workflow, /types:\s*\[opened,\s*reopened,\s*synchronize,\s*labeled,\s*unlabeled\]/);
  assert.doesNotMatch(workflow, /^\s+paths(?:-ignore)?:/m);
  assert.match(workflow, /cancel-in-progress:\s*false/);
  assert.match(workflow, /^  ui-approval:\r?\n/m);
  assert.doesNotMatch(workflow, /^  ui-approval:\r?\n(?:    .+\r?\n)*    if:/m);
  assert.doesNotMatch(ci, /^  ui-approval:/m);
  const ciRequiredNeeds = /^  ci-required:\r?\n    needs: \[([^\]]+)\]/m.exec(ci);
  assert(ciRequiredNeeds, 'ci-required job needs list must exist');
  assert.doesNotMatch(ciRequiredNeeds[1], /ui-approval/);
  assert.match(agents, /ui-approval/);
  assert.match(agents, /ui-approved/);
});
