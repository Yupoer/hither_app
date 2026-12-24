#!/usr/bin/env python3
"""Exercise the OTA release gate against real Git history."""

import importlib.util
import json
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import ios_release


GATE = Path(__file__).with_name("check-ios-ota-compatibility.py")
NATIVE = "apps/mobile/modules/hither-location/ios/Location.swift"
SCREEN = "apps/mobile/src/screens/MapScreen/Screen.tsx"
MANIFEST = "apps/mobile/package.json"
LOCK = "apps/mobile/package-lock.json"
LOCATION_MODULE = """import ExpoModulesCore

public class HitherLocationModule: Module {
  public func definition() -> ModuleDefinition {
    Name("HitherLocation")
    Events("onFix")
    AsyncFunction("start") { (interval: Double) -> Bool in
      self.sendEvent("onFix", ["latitude": interval])
      return true
    }
  }
}
"""


def package_manifest(location="~57.0.23", scripts=None):
    return {"name": "@hither/mobile", "main": "index.ts", "scripts": scripts or {"test": "jest"},
            "dependencies": {"expo-location": location, "left-pad": "1.3.0", "react-native": "0.86.3"},
            "devDependencies": {"jest": "^29.7.0"}}


def package_lock(**versions):
    installed = {"expo-location": "57.0.23", "left-pad": "1.3.0", "react-native": "0.86.3", **versions}
    return {"lockfileVersion": 3, "packages": {
        "": {"name": "@hither/mobile"},
        **{f"node_modules/{name}": {"version": version} for name, version in installed.items()},
    }}


class IosOtaCompatibilityTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.repo = Path(self.temp.name)
        self.git("init", "-q")
        self.git("config", "user.name", "Release Gate Test")
        self.git("config", "user.email", "release-gate@example.invalid")
        self.write(".gitignore", "node_modules/\n")
        self.write("apps/mobile/app.json", json.dumps({"expo": {
            "version": "0.1.13", "runtimeVersion": "0.1.13",
            "updates": {"url": "https://u.expo.dev/test"},
        }}))
        self.write("apps/mobile/eas.json", json.dumps({"build": {
            "production": {"channel": "production"},
        }}))
        self.write("apps/mobile/ios/Hither/Supporting/Expo.plist", plistlib.dumps({
            "EXUpdatesEnabled": True,
            "EXUpdatesRuntimeVersion": "0.1.13",
            "EXUpdatesURL": "https://u.expo.dev/test",
        }))
        self.write("apps/mobile/ios/Podfile.lock", "EXTERNAL SOURCES:\n"
                   "  ExpoLocation:\n    :path: \"../node_modules/expo-location/ios\"\n"
                   "  React-Core:\n    :path: \"../node_modules/react-native/\"\n")
        self.write(MANIFEST, json.dumps(package_manifest()))
        self.write(LOCK, json.dumps(package_lock()))
        self.write(SCREEN, "import { View } from 'react-native';\nexport const label = '開始';\n")
        self.write(NATIVE, LOCATION_MODULE)
        self.commit("binary source")
        self.binary_source = self.git("rev-parse", "HEAD").strip()
        self.write("docs/binary.md", f"Verified installed binary source {self.binary_source}, "
                   "version/runtime 0.1.13, build 77, production, IN_BETA_TESTING\n")
        self.write("release/ios-production-binary.json", json.dumps({
            "platform": "ios", "channel": "production", "sourceSha": self.binary_source,
            "runtimeVersion": "0.1.13", "appVersion": "0.1.13", "buildNumber": "77",
            "appleState": "IN_BETA_TESTING", "evidence": "docs/binary.md",
        }))
        self.commit("record installed binary")

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.repo, check=True,
                              capture_output=True, text=True).stdout

    def write(self, name, data):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data if isinstance(data, bytes) else data.encode())

    def commit(self, message):
        self.git("add", ".")
        self.git("commit", "-qm", message)

    def gate(self, manifest="release/ios-production-binary.json", *, baseline_sha=None, artifacts_dir=None):
        source = self.git("rev-parse", "HEAD").strip()
        cmd = [sys.executable, str(GATE), "--source-sha", source, "--manifest", manifest]
        if baseline_sha is not None:
            cmd.extend(["--baseline-sha", baseline_sha])
        if artifacts_dir is not None:
            cmd.extend(["--artifacts-dir", str(artifacts_dir)])
        run = subprocess.run(cmd, cwd=self.repo, capture_output=True, text=True)
        self.assertFalse(run.stderr, run.stderr)
        return run.returncode, json.loads(run.stdout)

    def assertNeedsBinary(self, result, path, *evidence):
        self.assertFalse(result["eligible"])
        self.assertEqual(result["reason"], "mobile_native_or_config_changed")
        self.assertIn(path, result["nonOtaMobilePaths"])
        for text in evidence:
            self.assertIn(text, result["nonOtaMobilePaths"][path])

    def install(self, name, version, *native_markers):
        package = self.repo / "apps/mobile/node_modules" / name
        package.mkdir(parents=True, exist_ok=True)
        (package / "package.json").write_text(json.dumps({"name": name, "version": version}))
        for marker in native_markers:
            (package / marker).mkdir()

    def record_reviewed_compatibility(self):
        asset = "apps/mobile/assets/splash.png"
        self.write(NATIVE, LOCATION_MODULE.replace(
            'Events("onFix")', 'Events("onFix")\n    Function("probe") { () -> Bool in true }'))
        self.write(asset, b"splash")
        self.commit("review compatible native inputs")
        record = {
            "schemaVersion": 2, "kind": "reviewed_compatibility",
            "platform": "ios", "channel": "production", "binarySourceSha": None,
            "comparisonBaselineSha": self.binary_source,
            "runtimeVersion": "0.1.13", "appVersion": "0.1.13", "buildNumber": "77",
            "appleState": "IN_BETA_TESTING", "evidence": "docs/binary.md",
            "reviewedMobilePaths": {
                NATIVE: {
                    "baselineBlobSha": self.git("rev-parse", f"{self.binary_source}:{NATIVE}").strip(),
                    "reviewedBlobSha": self.git("rev-parse", f"HEAD:{NATIVE}").strip(),
                },
                asset: {
                    "baselineBlobSha": None,
                    "reviewedBlobSha": self.git("rev-parse", f"HEAD:{asset}").strip(),
                },
            },
        }
        self.write("docs/binary.md", f"reviewed_compatibility baseline {self.binary_source}, "
                   "binary source unknown, version/runtime 0.1.13, build 77, "
                   "production, IN_BETA_TESTING\n")
        self.write("release/ios-production-binary.json", json.dumps(record))
        self.commit("record reviewed compatibility without binary provenance")
        return record

    def test_the_record_written_after_an_upload_passes_the_gate(self):
        spec = importlib.util.spec_from_file_location("record_binary", Path(__file__).with_name("record-ios-binary.py"))
        record_binary = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(record_binary)
        build = {"channel": "production", "easUpload": "uploaded", "sourceSha": self.binary_source, "build": "78",
                 "appVersion": "0.1.13", "runtimeVersion": "0.1.13", "ipaSha256": "a" * 64}
        for name, content in record_binary.record_files(build).items():
            self.write(name, content)
        self.commit("record uploaded binary")
        code, result = self.gate()
        self.assertEqual((code, result["reason"], result["baselineBuildNumber"]), (0, "compatible", "78"))
        with self.assertRaises(ValueError):
            record_binary.record_files({**build, "easUpload": "unknown"})

    def test_pure_ui_change_can_use_matching_binary(self):
        self.write(SCREEN, "import { View } from 'react-native';\nexport const label = '';\n")
        self.commit("show only icon")
        code, result = self.gate()
        self.assertEqual(code, 0)
        self.assertTrue(result["eligible"])
        self.assertEqual(result["reason"], "compatible")
        self.assertEqual(result["runtimeVersion"], "0.1.13")
        self.assertTrue(result["bundleChanged"])
        self.assertEqual(result["nativeFixesNotDelivered"], [])

    def test_non_object_binary_records_return_structured_rejection(self):
        for value in ([], None, "private-untrusted-value", 42, True):
            with self.subTest(value=value):
                self.write("release/wrong-root.json", json.dumps(value))
                code, result = self.gate("release/wrong-root.json")
                self.assertNotEqual(code, 0)
                self.assertFalse(result["eligible"])
                self.assertEqual(result["reason"], "invalid_binary_record")

    def test_runtime_change_requires_new_binary(self):
        self.write("apps/mobile/app.json", json.dumps({"expo": {
            "version": "0.1.14", "runtimeVersion": "0.1.14",
            "updates": {"url": "https://u.expo.dev/test"},
        }}))
        self.commit("bump runtime")
        code, result = self.gate()
        self.assertNotEqual(code, 0)
        self.assertEqual(result["reason"], "binary_runtime_or_channel_mismatch")

    def test_native_api_changes_require_new_binary(self):
        edits = {
            'Function("ping")': ('Events("onFix")',
                                 'Events("onFix")\n    Function("ping") { () -> Bool in true }'),
            "mode: String": ("(interval: Double)", "(interval: Double, mode: String)"),
            '"onLost"': ('Events("onFix")', 'Events("onFix", "onLost")'),
            'key "accuracy"': ('["latitude": interval]', '["latitude": interval, "accuracy": 5]'),
        }
        for evidence, (old, new) in edits.items():
            with self.subTest(evidence=evidence):
                self.write(NATIVE, LOCATION_MODULE.replace(old, new))
                self.commit(f"change native API {evidence}")
                code, result = self.gate()
                self.assertNotEqual(code, 0)
                self.assertNeedsBinary(result, NATIVE, evidence)

    def test_native_internal_change_ships_with_undelivered_fix_warning(self):
        helper = "apps/mobile/modules/hither-location/ios/LocationPolicy.swift"
        self.write(NATIVE, LOCATION_MODULE.replace(
            "      return true", "      // Clamp before reporting.\n      return interval > 0"))
        self.write(helper, "enum LocationPolicy {\n  static let minimumInterval = 1.0\n}\n")
        self.write(SCREEN, "import { View } from 'react-native';\nexport const label = '';\n")
        self.commit("fix native internals beside a UI change")
        code, result = self.gate()
        self.assertEqual(code, 0, result)
        self.assertEqual(result["nonOtaMobilePaths"], {})
        self.assertEqual(result["nativeFixesNotDelivered"], [NATIVE, helper])
        self.assertTrue(result["bundleChanged"])

    def test_native_package_dependency_bump_requires_new_binary(self):
        self.write(MANIFEST, json.dumps(package_manifest(location="~57.0.24")))
        self.write(LOCK, json.dumps(package_lock(**{"expo-location": "57.0.24"})))
        self.commit("bump expo-location")
        code, result = self.gate()
        self.assertNotEqual(code, 0)
        self.assertNeedsBinary(result, MANIFEST, "dependencies")
        self.assertNeedsBinary(result, LOCK, "expo-location")

    def test_scripts_only_package_manifest_is_ota_compatible(self):
        scripts = {"test": "jest", "pr:meta": "node meta.mjs"}
        self.write(MANIFEST, json.dumps(package_manifest(scripts=scripts)))
        self.commit("add a developer script")
        code, result = self.gate()
        self.assertEqual(code, 0, result)
        self.assertEqual(result["nonOtaMobilePaths"], {})
        self.assertFalse(result["bundleChanged"])

    def test_docs_and_test_configuration_are_not_bundled(self):
        for name in ("apps/mobile/README.md", "apps/mobile/jest.config.js",
                     "apps/mobile/jest.setup.node.js", "apps/mobile/eslint.config.js"):
            self.write(name, "module.exports = {};\n")
        self.commit("adjust tooling")
        code, result = self.gate()
        self.assertEqual(code, 0, result)
        self.assertEqual(result["nonOtaMobilePaths"], {})
        self.assertEqual(result["nativeFixesNotDelivered"], [])
        self.assertFalse(result["bundleChanged"])

    def test_new_import_of_package_absent_at_baseline_requires_new_binary(self):
        self.write(SCREEN, "import { View } from 'react-native';\n"
                   "import * as Location from 'expo-location';\n"
                   "import type { ImpactFeedbackStyle } from 'expo-haptics';\n"
                   "export const label = '';\n")
        self.commit("use an existing native dependency")
        code, result = self.gate()
        self.assertEqual(code, 0, result)
        self.write(SCREEN, "import { View } from 'react-native';\n"
                   "import * as Haptics from 'expo-haptics';\n"
                   "export const label = '';\n")
        self.commit("use a package the binary lacks")
        code, result = self.gate()
        self.assertNotEqual(code, 0)
        self.assertNeedsBinary(result, SCREEN, "expo-haptics")

    def test_javascript_package_lock_change_needs_installed_proof(self):
        self.write(LOCK, json.dumps(package_lock(**{"left-pad": "1.3.1"})))
        self.commit("bump a transitive package")
        code, result = self.gate()
        self.assertNotEqual(code, 0)
        self.assertNeedsBinary(result, LOCK, "install dependencies to inspect: left-pad")
        self.install("left-pad", "1.3.1")
        code, result = self.gate()
        self.assertEqual(code, 0, result)
        self.assertTrue(result["bundleChanged"])
        self.install("left-pad", "1.3.1", "ios")
        code, result = self.gate()
        self.assertNeedsBinary(result, LOCK, "native packages changed: left-pad")

    def test_native_package_lock_change_requires_new_binary(self):
        self.write(LOCK, json.dumps(package_lock(**{"react-native": "0.86.4"})))
        self.commit("resolve a newer react-native patch")
        code, result = self.gate()
        self.assertNotEqual(code, 0)
        self.assertNeedsBinary(result, LOCK, "native packages changed: react-native")

    def test_native_inputs_and_unclassified_paths_require_new_binary(self):
        self.write("apps/mobile/assets/icon.png", b"icon")
        self.write("apps/mobile/unknown.bin", b"raw")
        self.write("apps/mobile/ios/Podfile", "platform :ios, '18.0'\n")
        self.write("apps/mobile/targets/widget/Widget.swift", "struct Widget {}\n")
        self.commit("change binary inputs")
        code, result = self.gate()
        self.assertNotEqual(code, 0)
        self.assertNeedsBinary(result, "apps/mobile/assets/icon.png", "native app icon or splash asset")
        self.assertNeedsBinary(result, "apps/mobile/unknown.bin", "unclassified")
        self.assertNeedsBinary(result, "apps/mobile/ios/Podfile", "native build input")
        self.assertNeedsBinary(result, "apps/mobile/targets/widget/Widget.swift", "native build input")

    def test_android_only_bundled_assets_and_non_ios_config_do_not_block_ios_ota(self):
        self.write("apps/mobile/android/app/build.gradle", "android {}\n")
        self.write("apps/mobile/modules/hither-live/android/LiveModule.kt", "class LiveModule {}\n")
        self.write("apps/mobile/assets/icons/logo.png", b"ui-logo")
        self.write("apps/mobile/app.json", json.dumps({"expo": {
            "version": "0.1.13", "runtimeVersion": "0.1.13",
            "updates": {"url": "https://u.expo.dev/test"},
            "android": {"package": "app.hither.mobile"},
        }}))
        self.write("apps/mobile/eas.json", json.dumps({"build": {
            "production": {"channel": "production", "ios": {"image": "macos-latest"}},
            "androidQa": {"android": {"buildType": "apk"}},
        }}))
        self.commit("android, non-runtime eas, and ui asset changes")
        code, result = self.gate()
        self.assertEqual(code, 0, result)
        self.assertEqual(result["nonOtaMobilePaths"], {})
        self.assertTrue(result["bundleChanged"])

    def test_ios_app_json_or_production_channel_changes_require_new_binary(self):
        self.write("apps/mobile/app.json", json.dumps({"expo": {
            "version": "0.1.13", "runtimeVersion": "0.1.13",
            "updates": {"url": "https://u.expo.dev/test"},
            "ios": {"infoPlist": {"NSCameraUsageDescription": "Camera"}},
        }}))
        self.commit("add ios permission")
        code, result = self.gate()
        self.assertNotEqual(code, 0)
        self.assertNeedsBinary(result, "apps/mobile/app.json", "iOS app.json fields changed: ios")

    def test_local_uploaded_receipt_supersedes_stale_manifest_for_ota(self):
        # Introduce a native change and ship it in a newer local TestFlight build (build 98),
        # while checked-in release/ios-production-binary.json stays stuck on build 77.
        self.write("apps/mobile/ios/Hither/AppDelegate.swift", "class AppDelegate {}\n")
        self.commit("native change shipped in build 98")
        build98_sha = self.git("rev-parse", "HEAD").strip()
        self.write(SCREEN, "import { View } from 'react-native';\nexport const label = 'v2';\n")
        self.commit("pure js fix after build 98")

        # Without artifacts-dir, stale manifest flags the old native change.
        code, stale = self.gate()
        self.assertNotEqual(code, 0)
        self.assertNeedsBinary(stale, "apps/mobile/ios/Hither/AppDelegate.swift")

        with tempfile.TemporaryDirectory() as artifacts_root:
            root = Path(artifacts_root)
            # An un-uploaded build must be ignored.
            unuploaded = root / "ios-99"
            unuploaded.mkdir()
            (unuploaded / "local-build.json").write_text(json.dumps({
                "sourceSha": self.git("rev-parse", "HEAD").strip(),
                "build": "99", "appVersion": "0.1.13", "runtimeVersion": "0.1.13",
                "channel": "production", "easUpload": "not_attempted",
            }))
            # Uploaded build 98 must be discovered and admit the pure-JS diff after it.
            uploaded = root / "ios-98"
            uploaded.mkdir()
            (uploaded / "local-build.json").write_text(json.dumps({
                "sourceSha": build98_sha,
                "build": "98", "appVersion": "0.1.13", "runtimeVersion": "0.1.13",
                "channel": "production", "easUpload": "uploaded",
            }))
            code, fresh = self.gate(artifacts_dir=root)
        self.assertEqual(code, 0, fresh)
        self.assertTrue(fresh["eligible"])
        self.assertEqual(fresh["baselineSource"], "local_receipt")
        self.assertEqual(fresh["baselineBuildNumber"], "98")
        self.assertEqual(fresh["comparisonBaselineSha"], build98_sha)
        self.assertTrue(fresh["manifestStale"])
        self.assertTrue(fresh["bundleChanged"])

        # Explicit --baseline-sha works identically.
        code, explicit = self.gate(baseline_sha=build98_sha)
        self.assertEqual(code, 0, explicit)
        self.assertEqual(explicit["baselineSource"], "explicit")
        self.assertEqual(explicit["comparisonBaselineSha"], build98_sha)

    def test_reviewed_compatibility_admits_exact_existing_and_added_blobs(self):
        record = self.record_reviewed_compatibility()
        code, result = self.gate()
        self.assertEqual(code, 0, result)
        self.assertTrue(result["eligible"])
        self.assertIsNone(result["binarySourceSha"])
        self.assertEqual(result["comparisonBaselineSha"], self.binary_source)
        self.assertEqual(result["nonOtaMobilePaths"], {})
        self.assertEqual(result["nativeFixesNotDelivered"], sorted(record["reviewedMobilePaths"]))

    def test_reviewed_compatibility_rejects_later_input_drift(self):
        self.record_reviewed_compatibility()
        self.write(NATIVE, LOCATION_MODULE.replace(
            'Events("onFix")', 'Events("onFix")\n    Function("newCapability") { () -> Int in 3 }'))
        self.commit("add unreviewed capability")
        code, result = self.gate()
        self.assertNotEqual(code, 0)
        self.assertNeedsBinary(result, NATIVE, 'Function("newCapability")')

    def test_reviewed_compatibility_checks_baseline_blob_and_path_set(self):
        record = self.record_reviewed_compatibility()
        baseline_blob = record["reviewedMobilePaths"][NATIVE]["baselineBlobSha"]
        record["reviewedMobilePaths"][NATIVE]["baselineBlobSha"] = "f" * 40
        self.write("release/ios-production-binary.json", json.dumps(record))
        code, result = self.gate()
        self.assertNotEqual(code, 0)
        self.assertEqual(result["reason"], "reviewed_compatibility_blob_mismatch")
        record["reviewedMobilePaths"][NATIVE]["baselineBlobSha"] = baseline_blob
        self.write("release/ios-production-binary.json", json.dumps(record))
        self.write("apps/mobile/assets/icon.png", b"unreviewed icon")
        self.commit("add unreviewed native input")
        code, result = self.gate()
        self.assertNotEqual(code, 0)
        self.assertNeedsBinary(result, "apps/mobile/assets/icon.png")

    def test_reviewed_compatibility_rejects_ambiguous_or_invalid_records(self):
        record = self.record_reviewed_compatibility()
        variants = (
            {**record, "sourceSha": self.binary_source},
            {**record, "binarySourceSha": self.binary_source},
            {**record, "kind": "unreviewed"},
            {**record, "reviewedMobilePaths": {NATIVE: {"reviewedBlobSha": "f" * 40}}},
        )
        for variant in variants:
            with self.subTest(record=variant):
                self.write("release/ios-production-binary.json", json.dumps(variant))
                code, result = self.gate()
                self.assertNotEqual(code, 0)
                self.assertEqual(result["reason"], "invalid_binary_record")

    def test_missing_record_and_unrelated_source_do_not_publish(self):
        code, result = self.gate("release/missing.json")
        self.assertNotEqual(code, 0)
        self.assertEqual(result["reason"], "missing_or_invalid_binary_record")
        manifest = self.repo / "release/ios-production-binary.json"
        record = json.loads(manifest.read_text())
        record["sourceSha"] = "f" * 40
        manifest.write_text(json.dumps(record))
        code, result = self.gate()
        self.assertNotEqual(code, 0)
        self.assertEqual(result["reason"], "binary_evidence_mismatch")
        self.write("docs/binary.md", f"Verified installed binary source {'f' * 40}, "
                   "version/runtime 0.1.13, build 77, production, IN_BETA_TESTING\n")
        code, result = self.gate()
        self.assertNotEqual(code, 0)
        self.assertEqual(result["reason"], "binary_source_not_ancestor")


class Build88HistoryTests(unittest.TestCase):
    SOURCE = "5c87e661e2b2ab8aea49bf391c3c8d266488ad0c"

    def test_master_5c87e661_routes_to_ota_with_native_fixes_listed(self):
        with tempfile.TemporaryDirectory() as checkout:
            for command in (
                ("clone", "-q", "--shared", "--no-checkout", str(ios_release.ROOT), checkout),
                ("-C", checkout, "sparse-checkout", "set", "--no-cone", "/release/",
                 "/docs/ios-production-compatibility-*.md", "/apps/mobile/app.json", "/apps/mobile/eas.json",
                 "/apps/mobile/ios/Hither/Supporting/Expo.plist"),
                ("-C", checkout, "checkout", "-q", "--detach", self.SOURCE),
            ):
                subprocess.run(["git", *command], check=True, capture_output=True)
            run = subprocess.run([sys.executable, "-B", str(GATE), "--source-sha", self.SOURCE],
                                 cwd=checkout, capture_output=True, text=True)
        result = json.loads(run.stdout)
        self.assertEqual(run.returncode, 0, result)
        self.assertEqual(result["comparisonBaselineSha"], "f11507b8f50ce8ee852e5e21b064cba299119f0a")
        self.assertEqual(result["nonOtaMobilePaths"], {})
        self.assertEqual(result["nativeFixesNotDelivered"], [
            "apps/mobile/modules/hither-location/ios/HitherLocationModule.swift",
            "apps/mobile/modules/hither-metrics/ios/HitherMetricsModule.swift",
            "apps/mobile/modules/hither-metrics/ios/HitherPaneView.swift",
        ])
        with patch.object(ios_release, "compatibility", return_value=result):
            self.assertEqual(ios_release.release_plan(self.SOURCE)["route"], "ota")


if __name__ == "__main__":
    unittest.main()
