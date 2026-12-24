"""Exercise release route selection and resumable CD dispatch."""

import importlib.util
import io
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import ios_release as release


SOURCE = "a" * 40
SELECTOR_SPEC = importlib.util.spec_from_file_location("release_selector", Path(__file__).with_name("ios-release.py"))
SELECTOR = importlib.util.module_from_spec(SELECTOR_SPEC)
SELECTOR_SPEC.loader.exec_module(SELECTOR)


class ReleasePlanTests(unittest.TestCase):
    def plan(self, *, bundle_changed=False, native_fixes=(), eligible=True, reason="compatible"):
        result = {"eligible": eligible, "reason": reason, "comparisonBaselineSha": "b" * 40,
                  "nonOtaMobilePaths": {}, "nativeFixesNotDelivered": list(native_fixes),
                  "bundleChanged": bundle_changed}
        with patch.object(release, "compatibility", return_value=result):
            plan = release.release_plan(SOURCE)
        return plan["route"], plan["reason"]

    def test_compatible_bundle_change_selects_ota_even_beside_native_fixes(self):
        self.assertEqual(self.plan(bundle_changed=True), ("ota", "compatible"))
        self.assertEqual(self.plan(bundle_changed=True, native_fixes=["apps/mobile/modules/m/ios/M.swift"]),
                         ("ota", "compatible"))

    def test_unbundled_changes_skip_product_release(self):
        self.assertEqual(self.plan(), ("none", "no_mobile_product_changes"))

    def test_native_fixes_alone_select_a_binary_build(self):
        self.assertEqual(self.plan(native_fixes=["apps/mobile/modules/m/ios/M.swift"]),
                         ("local", "native_fixes_need_binary"))

    def test_native_or_unverified_binary_selects_local(self):
        for reason in ("mobile_native_or_config_changed", "missing_or_invalid_binary_record",
                       "binary_runtime_or_channel_mismatch"):
            with self.subTest(reason=reason):
                self.assertEqual(self.plan(bundle_changed=True, eligible=False, reason=reason), ("local", reason))

    def test_invalid_source_configuration_does_not_build(self):
        with self.assertRaisesRegex(ValueError, "invalid_app_configuration"):
            self.plan(eligible=False, reason="invalid_app_configuration")

    def test_selector_forwards_explicit_local_submission(self):
        arguments = ["--source-sha", SOURCE, "--release-dir", "/unused", "--execute", "--backend-verified"]
        with patch.object(SELECTOR, "require_pinned_checkout"), \
                patch.object(SELECTOR, "release_plan", return_value={"route": "local"}), \
                patch.object(SELECTOR.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)) as run, \
                patch("sys.stdout", new_callable=io.StringIO):
            self.assertEqual(SELECTOR.main(arguments), 0)
            self.assertNotIn("--submit", run.call_args.args[0])
            self.assertEqual(SELECTOR.main([*arguments, "--submit"]), 0)
            command = run.call_args.args[0]
            self.assertIn("scripts/ios-release-local.py", command)
            self.assertEqual(command[-2:], ["--submit", "--backend-verified"])


class DispatchTests(unittest.TestCase):
    def test_repeat_watches_same_run_without_dispatching(self):
        with tempfile.TemporaryDirectory() as tmp, \
                patch.object(release, "require_pinned_checkout"), \
                patch.object(release, "capture", return_value=f"https://github.com/{release.REPOSITORY}/actions/runs/123"), \
                patch.object(release, "watch_dispatch") as watch:
            directory = Path(tmp)
            release.dispatch("inspect-release", SOURCE, directory)
            with patch.object(release, "capture", side_effect=AssertionError("duplicate dispatch")):
                release.dispatch("inspect-release", SOURCE, directory)
            self.assertEqual(watch.call_count, 2)
            watch.assert_called_with("123", "inspect-release", SOURCE, directory.resolve())

    def test_unacknowledged_dispatch_blocks_another_request(self):
        with tempfile.TemporaryDirectory() as tmp, \
                patch.object(release, "require_pinned_checkout"), \
                patch.object(release, "capture", side_effect=subprocess.CalledProcessError(1, "gh")) as request:
            directory = Path(tmp)
            with self.assertRaises(subprocess.CalledProcessError):
                release.dispatch("inspect-release", SOURCE, directory)
            with self.assertRaisesRegex(RuntimeError, "existing dispatch"):
                release.dispatch("inspect-release", SOURCE, directory)
            self.assertEqual(request.call_count, 1)

    def test_ineligible_ota_never_dispatches(self):
        with patch.object(release, "require_pinned_checkout"), \
                patch.object(release, "release_plan", return_value={"route": "local"}), \
                patch.object(release, "capture") as request:
            with self.assertRaisesRegex(ValueError, "not eligible"):
                release.dispatch("ota", SOURCE, Path("/unused"), backend_verified=True)
            request.assert_not_called()


class DynamicToolchainAndLocalOtaTests(unittest.TestCase):
    def test_eas_command_prefers_installed_then_unpinned_npx_and_honors_override(self):
        with patch.dict("os.environ", {}, clear=False):
            release.os.environ.pop("HITHER_EAS_CLI", None)
            with patch.object(release.shutil, "which", side_effect=lambda name: "/usr/local/bin/eas" if name == "eas" else "/usr/local/bin/npx"):
                self.assertEqual(release.eas_command(), ["/usr/local/bin/eas"])
            with patch.object(release.shutil, "which", side_effect=lambda name: None if name == "eas" else "/usr/local/bin/npx"):
                self.assertEqual(release.eas_command(), ["/usr/local/bin/npx", "--yes", "eas-cli"])
        with patch.dict("os.environ", {"HITHER_EAS_CLI": "eas-cli@25.0.0"}), \
                patch.object(release.shutil, "which", return_value="/usr/local/bin/npx"):
            self.assertEqual(release.eas_command(), ["/usr/local/bin/npx", "--yes", "eas-cli@25.0.0"])

    def test_require_node_version_reads_package_engines_instead_of_hardcoding_major(self):
        with tempfile.TemporaryDirectory() as tmp:
            pkg = Path(tmp) / "package.json"
            pkg.write_text('{"engines": {"node": ">=22.16.0"}}')
            self.assertEqual(release.require_node_version("v22.17.1", pkg), "v22.17.1")
            self.assertEqual(release.require_node_version("v24.1.0", pkg), "v24.1.0")
            with self.assertRaisesRegex(ValueError, ">=22.16.0"):
                release.require_node_version("v22.15.9", pkg)
            with self.assertRaisesRegex(ValueError, ">=22.16.0"):
                release.require_node_version("v20.19.0", pkg)

    def test_publish_local_ota_writes_verified_receipt_without_actions(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            mobile = root / "apps/mobile"
            mobile.mkdir(parents=True)
            (mobile / "app.json").write_text('{"expo": {"version": "0.1.17", "runtimeVersion": "0.1.17"}}')
            out = root / "release-ota"
            plan = {
                "route": "ota", "reason": "compatible",
                "baseline": {"source": "local_receipt", "sha": "b" * 40, "buildNumber": "98", "manifestStale": True},
                "otaCompatibility": {"nativeFixesNotDelivered": []},
            }
            fake_json = '[{"id": "upd-1", "group": "grp-1", "platform": "ios", "runtimeVersion": "0.1.17", "message": "ok"}]'
            completed = subprocess.CompletedProcess([], 0, stdout=fake_json, stderr="")
            with patch.object(release, "MOBILE", mobile), \
                    patch.object(release, "require_pinned_checkout"), \
                    patch.object(release, "release_plan", return_value=plan), \
                    patch.object(release, "require_master_ci", return_value={"sourceSha": SOURCE}), \
                    patch.object(release, "eas_command", return_value=["/fake/eas"]), \
                    patch.object(release, "eas_cli_version", return_value="28.5.0"), \
                    patch.object(release.subprocess, "run", return_value=completed) as run, \
                    patch("sys.stdout", new_callable=io.StringIO):
                receipt = release.publish_local_ota(SOURCE, out, backend_verified=True)
            self.assertEqual(receipt["group"], "grp-1")
            self.assertEqual(receipt["updateId"], "upd-1")
            self.assertEqual(receipt["easCliVersion"], "28.5.0")
            self.assertEqual(receipt["baseline"]["buildNumber"], "98")
            self.assertTrue((out / "ota-publish.json").is_file())
            self.assertEqual(run.call_args.args[0][:3], ["/fake/eas", "env:exec", "production"])


if __name__ == "__main__":
    unittest.main()
