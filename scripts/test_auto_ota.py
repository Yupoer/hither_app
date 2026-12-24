"""Check which master commits publish an OTA by themselves and that TestFlight stays manual."""

import importlib.util
from pathlib import Path
import re
import subprocess
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location("auto_ota", Path(__file__).with_name("plan-auto-ota.py"))
auto_ota = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(auto_ota)
WORKFLOW = (Path(__file__).resolve().parents[1] / ".github/workflows/cd-ios-auto-ota.yml").read_text(encoding="utf-8")


class AutoOtaTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.repo = Path(directory.name)
        self.git("init", "-q")
        self.binary = self.commit("apps/mobile/src/a.ts")

    def git(self, *args):
        return subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args],
                              cwd=self.repo, check=True, text=True, stdout=subprocess.PIPE).stdout.strip()

    def commit(self, name):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(path.read_text() + "x" if path.exists() else "x")
        self.git("add", "-A")
        self.git("commit", "-q", "-m", name)
        return self.git("rev-parse", "HEAD")

    def decide(self, source, live, *, eligible=True):
        def compatibility(source_sha, *, baseline_sha=None, artifacts_dir):
            base = baseline_sha or self.binary
            changed = self.git("diff", "--name-only", base, source_sha, "--", "apps/mobile/src")
            return {"eligible": eligible, "reason": "compatible" if eligible else "mobile_native_or_config_changed",
                    "comparisonBaselineSha": self.binary, "bundleChanged": bool(changed)}

        def capture(*command):
            return subprocess.run(command, cwd=self.repo, check=True, text=True, stdout=subprocess.PIPE).stdout

        with patch.multiple(auto_ota, ROOT=self.repo, compatibility=compatibility, capture=capture):
            return auto_ota.decide(source, live)[0]

    def test_new_bundle_publishes_over_the_live_update_or_a_newer_binary(self):
        older_ota, self.binary = self.binary, self.commit("apps/mobile/src/b.ts")
        self.assertEqual(self.decide(self.commit("apps/mobile/src/c.ts"), older_ota), "publish")
        live = self.git("rev-parse", "HEAD")
        self.assertEqual(self.decide(self.commit("apps/mobile/src/d.ts"), live), "publish")

    def test_changes_that_leave_the_delivered_bundle_alone_publish_nothing(self):
        live = self.commit("apps/mobile/src/b.ts")
        self.assertEqual(self.decide(self.commit("docs/a.md"), live), "none")

    def test_native_changes_wait_for_a_manual_testflight_build(self):
        self.assertEqual(self.decide(self.commit("apps/mobile/src/b.ts"), self.binary, eligible=False), "needs_binary")

    def test_undelivered_backend_changes_wait_even_when_a_later_commit_is_mobile_only(self):
        self.commit("supabase/migrations/20270101000000_a.sql")
        self.assertEqual(self.decide(self.commit("apps/mobile/src/b.ts"), self.binary), "needs_operator")

    def test_a_live_update_outside_master_waits(self):
        base = self.git("rev-parse", "HEAD")
        side = self.commit("apps/mobile/src/side.ts")
        self.git("checkout", "-q", base)
        source = self.commit("apps/mobile/src/b.ts")
        for live in (side, "f" * 40, None):
            self.assertEqual(self.decide(source, live), "needs_operator", live)

    def test_only_a_successful_master_push_reaches_the_guarded_ota_mode(self):
        self.assertIn('  workflow_run:\n    workflows: ["CI"]\n    types: [completed]\n    branches: ["master"]\n', WORKFLOW)
        self.assertIn("    if: github.event.workflow_run.conclusion == 'success' && "
                      "github.event.workflow_run.event == 'push'\n", WORKFLOW)
        self.assertIn("    if: needs.plan.outputs.decision == 'publish'\n", WORKFLOW)
        self.assertEqual(re.findall(r"-f mode=(\S+)", WORKFLOW), ["ota"])
        self.assertNotIn("eas update", WORKFLOW)

    def test_rerun_is_bounded_and_limited_to_jobs_that_never_started(self):
        rerun = (Path(__file__).resolve().parents[1] / ".github/workflows/ci-rerun-unstarted.yml").read_text(encoding="utf-8")
        self.assertIn("github.event.workflow_run.run_attempt < 4", rerun)
        self.assertIn('(.runner_name // "") == "" and (.steps | length) == 0', rerun)
        self.assertEqual(re.findall(r"gh run rerun .*", rerun), ['gh run rerun "$RUN_ID" --repo "$GITHUB_REPOSITORY" --failed'])


if __name__ == "__main__":
    unittest.main()
