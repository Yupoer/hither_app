#!/usr/bin/env python3
"""Admit iOS OTA when every mobile change since the shipped binary still fits that binary."""

import argparse
from functools import cached_property
import json
from pathlib import Path
import plistlib
import posixpath
import re
import subprocess
import sys


SHA = re.compile(r"[0-9a-f]{40}\Z")
PACKAGE_MANIFEST = "apps/mobile/package.json"
PODFILE_LOCK = "apps/mobile/ios/Podfile.lock"
NATIVE_SOURCE = re.compile(r"(apps/mobile/modules/[^/]+/ios)/.+\.(?:swift|m|mm|h)")
POD_SOURCE = re.compile(r':path: "\.\./node_modules/((?:@[^/"]+/)?[^/"]+)')
IMPORT = re.compile(
    r"""(?:^|[^\w$.])(?:import|export)\s+(?!type\b)[^;'"]*?\bfrom\s*["']([^"']+)["']"""
    r"""|(?:^|[^\w$.])import\s*["']([^"']+)["']"""
    r"""|(?:^|[^\w$.])(?:require|import)\s*\(\s*["']([^"']+)["']\s*\)""")
API_CALL = re.compile(
    r"(?<![\w.])(?:Name|Function|AsyncFunction|StaticFunction|StaticAsyncFunction|Property|Prop|Events"
    r"|View|Constant|Constants|Class|Constructor|OnStartObserving|OnStopObserving|RCT_[A-Z_]+)\s*\(")
SIGNATURE_END = {".swift": r"\bin\b"}
BRIDGE_KEY = re.compile(r'@?"(\w+)"\s*(?::|to\b)|\[\s*@?"(\w+)"\s*\]')
DECLARED_API = re.compile(r"@Field\b[^\n]*|\b\w+\s*(?:=|by)\s*EventDispatcher\b")
COMMENT = re.compile(r"/\*.*?\*/|(?<!:)//[^\n]*", re.S)
TOOLING_PACKAGE_FIELDS = {"scripts", "devDependencies", "engines"}
NON_IOS_APP_JSON_FIELDS = {"android", "web", "doctor"}
NATIVE_PACKAGE_MARKERS = ("ios", "android", "cpp", "expo-module.config.json", "react-native.config.js",
                          "app.plugin.js")
NATIVE_ASSET_NAME = re.compile(r"apps/mobile/assets/(?:icon|splash[^/]*|adaptive-icon|favicon)\.[^/]+\Z")


def git(repo, *args):
    return subprocess.run(
        ["git", *args], cwd=repo, capture_output=True, check=True
    ).stdout


def cat_files(repo, names):
    output = subprocess.run(["git", "cat-file", "--batch"], cwd=repo, capture_output=True, check=True,
                            input="".join(f"{name}\n" for name in names).encode()).stdout
    contents, offset = {}, 0
    for name in names:
        end = output.index(b"\n", offset)
        header, offset = output[offset:end].split(), end + 1
        if header[-1] == b"missing":
            contents[name] = None
            continue
        size = int(header[2])
        contents[name] = output[offset:offset + size].decode(errors="replace")
        offset += size + 1
    return contents


def imports(source):
    return {next(group for group in match.groups() if group) for match in IMPORT.finditer(source or "")}


def package_name(specifier):
    return "/".join(specifier.split("/")[:2 if specifier.startswith("@") else 1])


def exported_api(path, source):
    """Names, signatures and payload keys a native module exposes to JavaScript."""
    source = COMMENT.sub("", source)
    tokens = {f'key "{quoted or subscript}"' for quoted, subscript in BRIDGE_KEY.findall(source)}
    tokens.update(" ".join(found.split()) for found in DECLARED_API.findall(source))
    end_pattern = SIGNATURE_END.get(posixpath.splitext(path)[1])
    for call in API_CALL.finditer(source):
        depth, end = 1, call.end()
        while depth and end < len(source):
            depth += {"(": 1, ")": -1}.get(source[end], 0)
            end += 1
        line = source[end:].split("\n", 1)[0]
        signature = end_pattern and re.match(r"\s*\{.*?" + end_pattern, line)
        tokens.add(" ".join((source[call.start():end] + (signature[0] if signature else line)).split()))
    return tokens


def installed_code(directory, version):
    try:
        manifest = json.loads((directory / "package.json").read_text())
    except (OSError, UnicodeError, ValueError):
        return None
    if not isinstance(manifest, dict) or manifest.get("version") != version:
        return None
    if (any((directory / marker).exists() for marker in NATIVE_PACKAGE_MARKERS)
            or any(directory.glob("*.podspec"))):
        return "native"
    return "javascript"


def normalize_mobile_asset(value):
    if not isinstance(value, str) or not value:
        return None
    cleaned = posixpath.normpath(posixpath.join("apps/mobile", value))
    return cleaned if cleaned.startswith("apps/mobile/") else None


def native_asset_paths_from_app(app_json):
    expo = app_json.get("expo") if isinstance(app_json, dict) else None
    if not isinstance(expo, dict):
        return set()
    candidates = [expo.get("icon")]
    splash = expo.get("splash")
    if isinstance(splash, dict):
        candidates.append(splash.get("image"))
    ios = expo.get("ios")
    if isinstance(ios, dict):
        candidates.append(ios.get("icon"))
        ios_splash = ios.get("splash")
        if isinstance(ios_splash, dict):
            candidates.extend((ios_splash.get("image"), ios_splash.get("tabletImage")))
    notification = expo.get("notification")
    if isinstance(notification, dict):
        candidates.append(notification.get("icon"))
    return {path for raw in candidates if (path := normalize_mobile_asset(raw))}


class Sources:
    """Both sides of the comparison, read from Git objects rather than the working tree."""

    def __init__(self, repo, baseline, head):
        self.repo, self.baseline, self.head = repo, baseline, head
        self.text = {}
        self.apis = {}

    def prefetch(self, paths):
        self.text.update(cat_files(self.repo, [f"{revision}:{path}" for path in paths
                                               for revision in (self.baseline, self.head)]))

    def read(self, revision, path):
        name = f"{revision}:{path}"
        if name not in self.text:
            self.text.update(cat_files(self.repo, [name]))
        return self.text[name]

    def json(self, revision, path):
        try:
            return json.loads(self.read(revision, path) or "null")
        except ValueError:
            return None

    def pods(self, revision):
        return set(POD_SOURCE.findall(self.read(revision, PODFILE_LOCK) or ""))

    @cached_property
    def baseline_packages(self):
        manifest = self.json(self.baseline, PACKAGE_MANIFEST)
        dependencies = manifest.get("dependencies") if isinstance(manifest, dict) else None
        return set(dependencies if isinstance(dependencies, dict) else ()) | self.pods(self.baseline)

    @cached_property
    def native_packages(self):
        return self.pods(self.baseline) | self.pods(self.head)

    @cached_property
    def native_assets(self):
        return (native_asset_paths_from_app(self.json(self.baseline, "apps/mobile/app.json"))
                | native_asset_paths_from_app(self.json(self.head, "apps/mobile/app.json")))

    def exported_api(self, revision, directory):
        if (revision, directory) not in self.apis:
            names = git(self.repo, "ls-tree", "-r", "-z", "--name-only", revision, "--", directory)
            files = [name for name in names.decode().split("\0") if NATIVE_SOURCE.fullmatch(name)]
            contents = cat_files(self.repo, [f"{revision}:{name}" for name in files])
            self.apis[revision, directory] = frozenset().union(
                *(exported_api(name, contents[f"{revision}:{name}"]) for name in files))
        return self.apis[revision, directory]


def judge_js(sources, path):
    added = imports(sources.read(sources.head, path)) - imports(sources.read(sources.baseline, path))
    packages = {package_name(specifier) for specifier in added if not specifier.startswith(".")}
    missing = sorted(packages - sources.baseline_packages)
    if missing:
        return "binary", "imports packages that are not baseline dependencies: " + ", ".join(missing)
    return "ota", "bundled"


def judge_package_manifest(sources, path):
    before, after = sources.json(sources.baseline, path), sources.json(sources.head, path)
    if not isinstance(before, dict) or not isinstance(after, dict):
        return "binary", "package manifest is missing or unreadable"
    changed = sorted(field for field in before.keys() | after.keys()
                     if field not in TOOLING_PACKAGE_FIELDS and before.get(field) != after.get(field))
    if changed:
        return "binary", "runtime fields changed: " + ", ".join(changed)
    return "ignored", "scripts or development tooling only"


def judge_package_lock(sources, path):
    before, after = (sources.json(revision, path) for revision in (sources.baseline, sources.head))
    before, after = (lock.get("packages") if isinstance(lock, dict) else None for lock in (before, after))
    if not isinstance(before, dict) or not isinstance(after, dict):
        return "binary", "package lock is missing or unreadable"
    changed = [key for key in before.keys() | after.keys() if key and before.get(key) != after.get(key)]
    native, uninspected = set(), set()
    for key in changed:
        name = key.rpartition("node_modules/")[2]
        if name in sources.native_packages:
            native.add(name)
        elif isinstance(after.get(key), dict):
            code = installed_code(sources.repo / "apps/mobile" / key, after[key].get("version"))
            if code == "native":
                native.add(name)
            elif code is None:
                uninspected.add(name)
    problems = []
    if native:
        problems.append("native packages changed: " + ", ".join(sorted(native)))
    if uninspected:
        problems.append("install dependencies to inspect: " + ", ".join(sorted(uninspected)))
    if problems:
        return "binary", "; ".join(problems)
    return ("ota", "JavaScript packages only") if changed else ("ignored", "no installed package changed")


def judge_native_source(sources, path):
    directory = NATIVE_SOURCE.fullmatch(path)[1]
    before = sources.exported_api(sources.baseline, directory)
    after = sources.exported_api(sources.head, directory)
    if before == after:
        return "native", "exported API unchanged"
    changes = [f"+{token}" for token in sorted(after - before)]
    changes += [f"-{token}" for token in sorted(before - after)]
    return "binary", "exported API changed: " + "; ".join(changes)


def judge_eas_config(sources, path):
    before, after = sources.json(sources.baseline, path), sources.json(sources.head, path)
    if not isinstance(before, dict) or not isinstance(after, dict):
        return "binary", "eas.json is missing or unreadable"
    before_prod = before.get("build", {}).get("production")
    after_prod = after.get("build", {}).get("production")
    if not isinstance(before_prod, dict) or not isinstance(after_prod, dict):
        return "binary", "production build profile is missing"
    if before_prod.get("channel") != after_prod.get("channel"):
        return "binary", "production channel changed"
    if before_prod.get("env") != after_prod.get("env"):
        return "ota", "production JS environment changed"
    return "ignored", "non-runtime eas.json fields only"


def judge_app_json(sources, path):
    before, after = sources.json(sources.baseline, path), sources.json(sources.head, path)
    before_expo = before.get("expo") if isinstance(before, dict) else None
    after_expo = after.get("expo") if isinstance(after, dict) else None
    if not isinstance(before_expo, dict) or not isinstance(after_expo, dict):
        return "binary", "app.json expo config is missing or unreadable"
    changed = sorted(field for field in before_expo.keys() | after_expo.keys()
                     if field not in NON_IOS_APP_JSON_FIELDS and before_expo.get(field) != after_expo.get(field))
    if changed:
        return "binary", "iOS app.json fields changed: " + ", ".join(changed)
    return "ignored", "non-iOS app.json fields only"


def judge_asset(sources, path):
    if path in sources.native_assets or NATIVE_ASSET_NAME.fullmatch(path):
        return "binary", "native app icon or splash asset"
    return "ota", "bundled asset"


PATH_KINDS = (
    ("bundle_irrelevant", re.compile(
        r"apps/mobile/(?:(?:src/(?:.+/)?)?__tests__/.*|src/.+\.(?:test|spec)\.[jt]sx?|src/.+\.d\.ts"
        r"|test/.*|docs/.*|scripts/.*|.*\.md|eslint\.config\.(?:js|mjs|cjs)"
        r"|jest\.(?:config|setup)(?:\.[\w-]+)?\.(?:js|cjs|mjs|ts)"
        r"|tsconfig(?:\.[^/]+)?\.json|\.prettierrc(?:\.[^/]+)?|\.env\.example|\.gitignore)"),
     lambda sources, path: ("ignored", "not bundled")),
    ("android_only", re.compile(r"apps/mobile/(?:android/.*|modules/[^/]+/android/.*)"),
     lambda sources, path: ("ignored", "android-only, not bundled in iOS OTA")),
    ("js", re.compile(r"apps/mobile/(?:App\.tsx|index\.ts|src/.+\.(?:js|jsx|ts|tsx|json))"), judge_js),
    ("asset", re.compile(r"apps/mobile/assets/.*"), judge_asset),
    ("package_manifest", re.compile(r"apps/mobile/package\.json"), judge_package_manifest),
    ("package_lock", re.compile(r"apps/mobile/package-lock\.json"), judge_package_lock),
    ("app_config", re.compile(r"apps/mobile/app\.json"), judge_app_json),
    ("eas_config", re.compile(r"apps/mobile/eas\.json"), judge_eas_config),
    ("native_module_source", NATIVE_SOURCE, judge_native_source),
    ("native_config", re.compile(r"apps/mobile/(?:(?:ios|targets|plugins|patches|modules)/.*|app\.config\.ts)"),
     lambda sources, path: ("binary", "native build input")),
)
UNCLASSIFIED = ("unclassified", None, lambda sources, path: ("binary", "no registry entry"))


def classify(sources, path):
    kind, _, judge = next((entry for entry in PATH_KINDS if entry[1].fullmatch(path)), UNCLASSIFIED)
    outcome, reason = judge(sources, path)
    return outcome, f"{kind}: {reason}"


def is_ancestor(repo, ancestor, descendant):
    try:
        git(repo, "merge-base", "--is-ancestor", ancestor, descendant)
        return True
    except subprocess.CalledProcessError:
        return False


def discover_local_baseline(repo, source_sha, artifacts_dir, app_config):
    """Find the newest uploaded local iOS production build matching current version/runtime."""
    root = Path(artifacts_dir)
    if not root.is_dir():
        return None
    app_version = app_config.get("version")
    runtime_version = app_config.get("runtimeVersion")
    candidates = []
    for receipt_path in sorted(root.glob("*/local-build.json")):
        try:
            data = json.loads(receipt_path.read_text(encoding="utf-8"))
        except (OSError, UnicodeError, ValueError):
            continue
        if not isinstance(data, dict):
            continue
        if data.get("channel") != "production":
            continue
        if data.get("easUpload") != "uploaded" and data.get("appleUpload") != "uploaded":
            continue
        if data.get("appVersion") != app_version or data.get("runtimeVersion") != runtime_version:
            continue
        sha = data.get("sourceSha")
        build = str(data.get("build", ""))
        if not isinstance(sha, str) or not SHA.fullmatch(sha) or not build.isdigit():
            continue
        if not is_ancestor(repo, sha, source_sha):
            continue
        try:
            mtime = receipt_path.stat().st_mtime
        except OSError:
            mtime = 0.0
        candidates.append((int(build), mtime, {
            "sourceSha": sha,
            "buildNumber": build,
            "appVersion": app_version,
            "runtimeVersion": runtime_version,
            "receiptPath": str(receipt_path),
        }))
    if not candidates:
        return None
    candidates.sort(key=lambda item: (item[0], item[1]))
    return candidates[-1][2]


def read_app_configuration(repo):
    app = json.loads((repo / "apps/mobile/app.json").read_text())["expo"]
    eas = json.loads((repo / "apps/mobile/eas.json").read_text())
    with (repo / "apps/mobile/ios/Hither/Supporting/Expo.plist").open("rb") as handle:
        ios_updates = plistlib.load(handle)
    return app, eas, ios_updates


def app_runtime_aligned(app, eas, ios_updates, *, expected_runtime=None, expected_version=None):
    runtime = expected_runtime if expected_runtime is not None else app.get("runtimeVersion")
    version = expected_version if expected_version is not None else app.get("version")
    return (isinstance(runtime, str) and bool(runtime)
            and isinstance(version, str) and bool(version)
            and app.get("runtimeVersion") == runtime
            and app.get("version") == version
            and ios_updates.get("EXUpdatesRuntimeVersion") == runtime
            and ios_updates.get("EXUpdatesEnabled") is True
            and ios_updates.get("EXUpdatesURL") == app.get("updates", {}).get("url")
            and eas.get("build", {}).get("production", {}).get("channel") == "production")


def load_manifest_summary(manifest_path):
    try:
        manifest = json.loads(manifest_path.read_text())
    except (OSError, UnicodeError, ValueError):
        return None
    if not isinstance(manifest, dict):
        return None
    kind = manifest.get("kind", "binary_provenance")
    sha = manifest.get("comparisonBaselineSha") if kind == "reviewed_compatibility" else manifest.get("sourceSha")
    build = manifest.get("buildNumber")
    return {"manifest": manifest, "sha": sha, "build": build}


def check(repo, source_sha, manifest_path, *, baseline_sha=None, artifacts_dir=None):
    result = {"eligible": False, "reason": "unknown", "runtimeVersion": None,
              "binarySourceSha": None, "comparisonBaselineSha": None,
              "nonOtaMobilePaths": {}, "nativeFixesNotDelivered": [], "bundleChanged": False}
    if not SHA.fullmatch(source_sha):
        result["reason"] = "invalid_source_sha"
        return result
    try:
        if git(repo, "rev-parse", "HEAD").decode().strip() != source_sha:
            result["reason"] = "checkout_not_pinned_source"
            return result
    except (OSError, UnicodeError, subprocess.CalledProcessError):
        result["reason"] = "checkout_not_pinned_source"
        return result

    reviewed_paths = {}
    expected_runtime = None
    expected_version = None
    comparison_sha = None
    kind = "binary_provenance"

    if baseline_sha is not None:
        if not isinstance(baseline_sha, str) or not SHA.fullmatch(baseline_sha):
            result["reason"] = "invalid_baseline_sha"
            return result
        if not is_ancestor(repo, baseline_sha, source_sha):
            result["reason"] = "binary_source_not_ancestor"
            return result
        comparison_sha = baseline_sha
        result["binarySourceSha"] = comparison_sha
        result["comparisonBaselineSha"] = comparison_sha
        result["baselineSource"] = "explicit"
    else:
        local_baseline = None
        if artifacts_dir is not None:
            try:
                app_cfg, _, _ = read_app_configuration(repo)
                local_baseline = discover_local_baseline(repo, source_sha, artifacts_dir, app_cfg)
            except (OSError, UnicodeError, ValueError, KeyError, plistlib.InvalidFileException):
                local_baseline = None

        manifest_summary = load_manifest_summary(manifest_path)
        use_local = False
        if local_baseline is not None:
            if manifest_summary is None:
                use_local = True
            else:
                manifest_sha = manifest_summary["sha"]
                manifest_build = manifest_summary["build"]
                if (isinstance(manifest_sha, str) and SHA.fullmatch(manifest_sha)
                        and manifest_sha != local_baseline["sourceSha"]
                        and is_ancestor(repo, manifest_sha, local_baseline["sourceSha"])):
                    use_local = True
                elif isinstance(manifest_build, str) and manifest_build.isdigit():
                    if int(local_baseline["buildNumber"]) > int(manifest_build):
                        use_local = True

        if use_local:
            comparison_sha = local_baseline["sourceSha"]
            expected_runtime = local_baseline["runtimeVersion"]
            expected_version = local_baseline["appVersion"]
            result["binarySourceSha"] = comparison_sha
            result["comparisonBaselineSha"] = comparison_sha
            result["runtimeVersion"] = expected_runtime
            result["baselineSource"] = "local_receipt"
            result["baselineBuildNumber"] = local_baseline["buildNumber"]
            result["baselineReceipt"] = local_baseline["receiptPath"]
            if manifest_summary is not None:
                result["manifestBaselineSha"] = manifest_summary["sha"]
                result["manifestBuildNumber"] = manifest_summary["build"]
                result["manifestStale"] = True
        else:
            try:
                manifest = json.loads(manifest_path.read_text())
            except (OSError, UnicodeError, ValueError):
                result["reason"] = "missing_or_invalid_binary_record"
                return result
            if not isinstance(manifest, dict):
                result["reason"] = "invalid_binary_record"
                return result
            kind = manifest.get("kind", "binary_provenance")
            if kind == "reviewed_compatibility":
                comparison_sha = manifest.get("comparisonBaselineSha")
                reviewed_paths = manifest.get("reviewedMobilePaths")
                if (manifest.get("schemaVersion") != 2 or "sourceSha" in manifest
                        or "binarySourceSha" not in manifest or manifest["binarySourceSha"] is not None
                        or not isinstance(reviewed_paths, dict)
                        or any(not isinstance(pair, dict)
                               or set(pair) != {"baselineBlobSha", "reviewedBlobSha"}
                               or any(value is not None and
                                      (not isinstance(value, str) or not SHA.fullmatch(value))
                                      for value in pair.values())
                               for pair in reviewed_paths.values())):
                    result["reason"] = "invalid_binary_record"
                    return result
            elif kind == "binary_provenance":
                comparison_sha = manifest.get("sourceSha")
                result["binarySourceSha"] = comparison_sha
                if (manifest.get("schemaVersion", 1) != 1
                        or any(key in manifest for key in
                               ("binarySourceSha", "comparisonBaselineSha", "reviewedMobilePaths"))):
                    result["reason"] = "invalid_binary_record"
                    return result
            else:
                result["reason"] = "invalid_binary_record"
                return result
            result["comparisonBaselineSha"] = comparison_sha
            result["runtimeVersion"] = manifest.get("runtimeVersion")
            expected_runtime = manifest.get("runtimeVersion")
            expected_version = manifest.get("appVersion")
            if (not isinstance(comparison_sha, str) or not SHA.fullmatch(comparison_sha)
                    or manifest.get("platform") != "ios"
                    or manifest.get("channel") != "production"
                    or not isinstance(manifest.get("buildNumber"), str)
                    or not manifest["buildNumber"].isdigit()
                    or manifest.get("appleState") not in {"UPLOADED", "IN_BETA_TESTING", "READY_FOR_SALE"}):
                result["reason"] = "invalid_binary_record"
                return result
            evidence = manifest.get("evidence")
            if not isinstance(evidence, str) or not evidence:
                result["reason"] = "missing_binary_evidence"
                return result
            try:
                evidence_path = (repo / evidence).resolve(strict=True)
                evidence_path.relative_to(repo.resolve())
                evidence_text = evidence_path.read_text()
                expected_evidence = (comparison_sha, manifest.get("runtimeVersion"),
                                     manifest.get("appVersion"), manifest["buildNumber"],
                                     manifest["channel"], manifest["appleState"])
                if kind == "reviewed_compatibility":
                    expected_evidence += (kind,)
                if any(not isinstance(value, str) or value not in evidence_text
                       for value in expected_evidence):
                    result["reason"] = "binary_evidence_mismatch"
                    return result
            except (OSError, ValueError, UnicodeError):
                result["reason"] = "missing_binary_evidence"
                return result
            if not is_ancestor(repo, comparison_sha, source_sha):
                result["reason"] = ("comparison_baseline_not_ancestor" if kind == "reviewed_compatibility"
                                    else "binary_source_not_ancestor")
                return result
            result["baselineSource"] = "manifest"
            result["baselineBuildNumber"] = manifest["buildNumber"]

    try:
        changed = git(repo, "diff", "--no-renames", "--name-only", "-z",
                      comparison_sha, source_sha).decode().split("\0")
        mobile = sorted(path for path in changed if path.startswith("apps/mobile/"))
        sources = Sources(repo, comparison_sha, source_sha)
        sources.prefetch(mobile)
        verdicts = {path: classify(sources, path) for path in mobile}
        if reviewed_paths:
            blobs = {}
            for revision in (comparison_sha, source_sha):
                entries = git(repo, "ls-tree", "-r", "-z", revision, "--", *reviewed_paths)
                for entry in entries.decode().split("\0"):
                    if entry:
                        metadata, path = entry.split("\t", 1)
                        blobs[revision, path] = metadata.split()[2]
            if any(pair["baselineBlobSha"] != blobs.get((comparison_sha, path))
                   for path, pair in reviewed_paths.items()):
                result["reason"] = "reviewed_compatibility_blob_mismatch"
                return result
            for path, pair in reviewed_paths.items():
                if (verdicts.get(path, ("",))[0] == "binary"
                        and pair["reviewedBlobSha"] == blobs.get((source_sha, path))):
                    verdicts[path] = ("native", "reviewed compatibility record")
    except (UnicodeError, ValueError, subprocess.CalledProcessError):
        result["reason"] = "cannot_compare_binary_source"
        return result
    result["nonOtaMobilePaths"] = {path: reason for path, (outcome, reason) in verdicts.items()
                                   if outcome == "binary"}
    result["nativeFixesNotDelivered"] = [path for path, (outcome, _) in verdicts.items()
                                         if outcome == "native"]
    result["bundleChanged"] = any(outcome == "ota" for outcome, _ in verdicts.values())
    try:
        app, eas, ios_updates = read_app_configuration(repo)
    except (OSError, UnicodeError, ValueError, KeyError, plistlib.InvalidFileException):
        result["reason"] = "invalid_app_configuration"
        return result
    if result["runtimeVersion"] is None:
        result["runtimeVersion"] = app.get("runtimeVersion")
    if not app_runtime_aligned(app, eas, ios_updates,
                               expected_runtime=expected_runtime,
                               expected_version=expected_version):
        result["reason"] = "binary_runtime_or_channel_mismatch"
        return result
    if result["nonOtaMobilePaths"]:
        result["reason"] = "mobile_native_or_config_changed"
        return result
    result["eligible"] = True
    result["reason"] = "compatible"
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-sha", required=True)
    parser.add_argument("--manifest", default="release/ios-production-binary.json")
    parser.add_argument("--baseline-sha", help="Explicit 40-char shipped binary source commit to compare against.")
    parser.add_argument("--artifacts-dir", type=Path,
                        help="Optional release artifacts directory to auto-discover newer uploaded local builds.")
    args = parser.parse_args()
    repo = Path.cwd().resolve()
    try:
        repo = Path(git(repo, "rev-parse", "--show-toplevel").decode().strip())
        result = check(repo, args.source_sha, repo / args.manifest,
                       baseline_sha=args.baseline_sha, artifacts_dir=args.artifacts_dir)
    except (OSError, UnicodeError, subprocess.CalledProcessError):
        result = {"eligible": False, "reason": "not_a_git_checkout", "runtimeVersion": None,
                  "binarySourceSha": None, "comparisonBaselineSha": None,
                  "nonOtaMobilePaths": {}, "nativeFixesNotDelivered": [], "bundleChanged": False}
    print(json.dumps(result, sort_keys=True))
    return 0 if result["eligible"] else 1


if __name__ == "__main__":
    sys.exit(main())
