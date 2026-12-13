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
NATIVE_SOURCE = re.compile(r"(apps/mobile/modules/[^/]+/(?:ios|android))/.+\.(?:swift|kt|m|mm)")
POD_SOURCE = re.compile(r':path: "\.\./node_modules/((?:@[^/"]+/)?[^/"]+)')
IMPORT = re.compile(
    r"""(?:^|[^\w$.])(?:import|export)\s+(?!type\b)[^;'"]*?\bfrom\s*["']([^"']+)["']"""
    r"""|(?:^|[^\w$.])import\s*["']([^"']+)["']"""
    r"""|(?:^|[^\w$.])(?:require|import)\s*\(\s*["']([^"']+)["']\s*\)""")
API_CALL = re.compile(
    r"(?<![\w.])(?:Name|Function|AsyncFunction|StaticFunction|StaticAsyncFunction|Property|Prop|Events"
    r"|View|Constant|Constants|Class|Constructor|OnStartObserving|OnStopObserving|RCT_[A-Z_]+)\s*\(")
SIGNATURE_END = {".swift": r"\bin\b", ".kt": r"->"}
BRIDGE_KEY = re.compile(r'@?"(\w+)"\s*(?::|to\b)|\[\s*@?"(\w+)"\s*\]')
DECLARED_API = re.compile(r"@Field\b[^\n]*|\b\w+\s*(?:=|by)\s*EventDispatcher\b")
COMMENT = re.compile(r"/\*.*?\*/|(?<!:)//[^\n]*", re.S)
TOOLING_PACKAGE_FIELDS = {"scripts", "devDependencies", "engines"}
NATIVE_PACKAGE_MARKERS = ("ios", "android", "cpp", "expo-module.config.json", "react-native.config.js",
                          "app.plugin.js")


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


PATH_KINDS = (
    ("bundle_irrelevant", re.compile(
        r"apps/mobile/(?:(?:src/(?:.+/)?)?__tests__/.*|test/.*|docs/.*|scripts/.*|.*\.md|eslint\.config\.js"
        r"|jest\.(?:config|setup)(?:\.[\w-]+)?\.js|tsconfig\.json|\.env\.example|\.gitignore)"),
     lambda sources, path: ("ignored", "not bundled")),
    ("js", re.compile(r"apps/mobile/(?:App\.tsx|index\.ts|src/.+\.(?:js|jsx|ts|tsx|json))"), judge_js),
    ("package_manifest", re.compile(r"apps/mobile/package\.json"), judge_package_manifest),
    ("package_lock", re.compile(r"apps/mobile/package-lock\.json"), judge_package_lock),
    ("native_module_source", NATIVE_SOURCE, judge_native_source),
    ("native_config", re.compile(r"apps/mobile/(?:(?:ios|targets|plugins|patches|modules)/.*"
                                 r"|app\.json|app\.config\.ts|eas\.json)"),
     lambda sources, path: ("binary", "native build input")),
)
UNCLASSIFIED = ("unclassified", None, lambda sources, path: ("binary", "no registry entry"))


def classify(sources, path):
    kind, _, judge = next((entry for entry in PATH_KINDS if entry[1].fullmatch(path)), UNCLASSIFIED)
    outcome, reason = judge(sources, path)
    return outcome, f"{kind}: {reason}"


def check(repo, source_sha, manifest_path):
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
        manifest = json.loads(manifest_path.read_text())
    except (OSError, UnicodeError, ValueError, subprocess.CalledProcessError):
        result["reason"] = "missing_or_invalid_binary_record"
        return result

    if not isinstance(manifest, dict):
        result["reason"] = "invalid_binary_record"
        return result
    kind = manifest.get("kind", "binary_provenance")
    reviewed_paths = {}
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
    if (not isinstance(comparison_sha, str) or not SHA.fullmatch(comparison_sha)
            or manifest.get("platform") != "ios"
            or manifest.get("channel") != "production"
            or not isinstance(manifest.get("buildNumber"), str)
            or not manifest["buildNumber"].isdigit()
            or manifest.get("appleState") not in {"IN_BETA_TESTING", "READY_FOR_SALE"}):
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
    try:
        git(repo, "merge-base", "--is-ancestor", comparison_sha, source_sha)
    except subprocess.CalledProcessError:
        result["reason"] = ("comparison_baseline_not_ancestor" if kind == "reviewed_compatibility"
                            else "binary_source_not_ancestor")
        return result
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
        app = json.loads((repo / "apps/mobile/app.json").read_text())["expo"]
        eas = json.loads((repo / "apps/mobile/eas.json").read_text())
        with (repo / "apps/mobile/ios/Hither/Supporting/Expo.plist").open("rb") as handle:
            ios_updates = plistlib.load(handle)
    except (OSError, UnicodeError, ValueError, KeyError, plistlib.InvalidFileException):
        result["reason"] = "invalid_app_configuration"
        return result
    runtime = manifest.get("runtimeVersion")
    if (not isinstance(runtime, str) or not runtime
            or app.get("runtimeVersion") != runtime
            or app.get("version") != manifest.get("appVersion")
            or ios_updates.get("EXUpdatesRuntimeVersion") != runtime
            or ios_updates.get("EXUpdatesEnabled") is not True
            or ios_updates.get("EXUpdatesURL") != app.get("updates", {}).get("url")
            or eas.get("build", {}).get("production", {}).get("channel") != "production"):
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
    args = parser.parse_args()
    repo = Path.cwd().resolve()
    try:
        repo = Path(git(repo, "rev-parse", "--show-toplevel").decode().strip())
        result = check(repo, args.source_sha, repo / args.manifest)
    except (OSError, UnicodeError, subprocess.CalledProcessError):
        result = {"eligible": False, "reason": "not_a_git_checkout", "runtimeVersion": None,
                  "binarySourceSha": None, "comparisonBaselineSha": None,
                  "nonOtaMobilePaths": {}, "nativeFixesNotDelivered": [], "bundleChanged": False}
    print(json.dumps(result, sort_keys=True))
    return 0 if result["eligible"] else 1


if __name__ == "__main__":
    sys.exit(main())
