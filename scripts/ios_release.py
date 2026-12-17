"""Shared source admission, dynamic toolchain helpers, and release dispatch for iOS release scripts."""

import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
MOBILE = ROOT / "apps/mobile"
REPOSITORY = "Yupoer/hither_app"
WORKFLOW = "cd-ios-testflight.yml"
MANIFEST = "release/ios-production-binary.json"
DEFAULT_ARTIFACTS_DIR = Path("/Volumes/1T/MacData/Desktop/Hither/release-artifacts")
ACTIONS_MODES = ("inspect-release", "preflight", "validate-release", "build-only", "submit")
UNSET = object()


def capture(*command, **kwargs):
    return subprocess.run(command, cwd=ROOT, text=True, stdout=subprocess.PIPE,
                          check=True, **kwargs).stdout


def resolve_artifacts_dir(artifacts_dir=UNSET):
    """Resolve the local release-artifacts directory for uploaded binary discovery."""
    if artifacts_dir is None:
        return None
    if artifacts_dir is not UNSET:
        return Path(artifacts_dir)
    env_dir = os.environ.get("HITHER_RELEASE_ARTIFACTS_DIR")
    if env_dir is not None:
        return Path(env_dir) if env_dir.strip() else None
    return DEFAULT_ARTIFACTS_DIR if DEFAULT_ARTIFACTS_DIR.is_dir() else None


def eas_command():
    """Resolve the EAS CLI invocation dynamically without hardcoding stale versions."""
    override = os.environ.get("HITHER_EAS_CLI", "").strip()
    if override:
        if "/" in override or Path(override).is_file():
            return [override]
        if override == "eas" and shutil.which("eas"):
            return [shutil.which("eas")]
        npx = shutil.which("npx")
        if npx is None:
            raise ValueError("npx is required when HITHER_EAS_CLI specifies an npm package")
        return [npx, "--yes", override]
    installed = shutil.which("eas")
    if installed:
        return [installed]
    npx = shutil.which("npx")
    if npx is None:
        raise ValueError("eas or npx is required for EAS commands")
    return [npx, "--yes", "eas-cli"]


def eas_cli_version(command=None, *, cwd=MOBILE, env=None):
    """Read the actual installed/resolved EAS CLI version instead of hardcoding it."""
    cmd = list(command) if command is not None else eas_command()
    try:
        output = subprocess.check_output([*cmd, "--version"], cwd=cwd, env=env, text=True,
                                         stderr=subprocess.STDOUT, timeout=60).strip()
    except (OSError, subprocess.SubprocessError):
        return "unknown"
    match = re.search(r"eas-cli/(\d+\.\d+\.\d+(?:-[^\s]+)?)", output) or re.search(r"(\d+\.\d+\.\d+)", output)
    return match.group(1) if match else "unknown"


def _semver_tuple(text):
    match = re.search(r"(\d+)\.(\d+)\.(\d+)", text or "")
    if not match:
        return None
    return tuple(int(part) for part in match.groups())


def require_node_version(node_version_output, package_json_path=MOBILE / "package.json"):
    """Verify Node satisfies apps/mobile/package.json engines.node instead of hardcoding a major version."""
    actual = _semver_tuple(node_version_output)
    if actual is None:
        raise ValueError(f"Unable to parse Node version: {node_version_output!r}")
    required_spec = None
    try:
        pkg = json.loads(Path(package_json_path).read_text(encoding="utf-8"))
        if isinstance(pkg, dict) and isinstance(pkg.get("engines"), dict):
            required_spec = pkg["engines"].get("node")
    except (OSError, UnicodeError, ValueError):
        required_spec = None
    minimum = _semver_tuple(required_spec) if isinstance(required_spec, str) else (22, 0, 0)
    if minimum is None:
        minimum = (22, 0, 0)
    if actual < minimum:
        req_text = required_spec or f">={'.'.join(map(str, minimum))}"
        raise ValueError(f"Node {req_text} is required for local production builds (found {node_version_output})")
    return node_version_output


def require_pinned_checkout(source_sha):
    if not re.fullmatch(r"[0-9a-f]{40}", source_sha) or capture("git", "rev-parse", "HEAD").strip() != source_sha:
        raise ValueError("Use a checkout pinned to the full --source-sha.")
    if capture("git", "status", "--porcelain", "--untracked-files=normal"):
        raise ValueError("Use a clean checkout for release decisions and execution.")


def require_master_ci(source_sha):
    """Verify the reviewed SHA against the same CI policy used by CD."""
    repository_id = capture("gh", "api", f"repos/{REPOSITORY}", "--jq", ".id").strip()
    token = capture("gh", "auth", "token", "--hostname", "github.com").strip()
    return json.loads(capture(
        "node", "scripts/check-release-ci.mjs",
        env={**os.environ, "GITHUB_REPOSITORY": REPOSITORY, "GITHUB_REPOSITORY_ID": repository_id,
             "SOURCE_SHA": source_sha, "GITHUB_TOKEN": token},
    ))


def compatibility(source_sha, *, baseline_sha=None, artifacts_dir=UNSET):
    command = [sys.executable, "-B", "scripts/check-ios-ota-compatibility.py", "--source-sha", source_sha,
               "--manifest", MANIFEST]
    if baseline_sha is not None:
        command.extend(("--baseline-sha", baseline_sha))
    else:
        resolved_artifacts = resolve_artifacts_dir(artifacts_dir)
        if resolved_artifacts is not None:
            command.extend(("--artifacts-dir", str(resolved_artifacts)))
    response = subprocess.run(command, cwd=ROOT, text=True, stdout=subprocess.PIPE)
    if response.returncode not in (0, 1):
        raise RuntimeError("The OTA compatibility check did not produce a decision.")
    result = json.loads(response.stdout)
    if type(result.get("eligible")) is not bool or result["eligible"] != (response.returncode == 0):
        raise RuntimeError("Invalid OTA compatibility result.")
    return result


def release_plan(source_sha, *, baseline_sha=None, artifacts_dir=UNSET):
    if baseline_sha is None and artifacts_dir is UNSET:
        result = compatibility(source_sha)
    else:
        result = compatibility(source_sha, baseline_sha=baseline_sha, artifacts_dir=artifacts_dir)
    if result["reason"] in {"invalid_source_sha", "invalid_baseline_sha", "not_a_git_checkout",
                            "checkout_not_pinned_source", "cannot_compare_binary_source",
                            "invalid_app_configuration"}:
        raise ValueError(f"Unable to evaluate release source: {result['reason']}")
    if not result["eligible"]:
        route, reason = "local", result["reason"]
    elif result["bundleChanged"]:
        route, reason = "ota", "compatible"
    elif result["nativeFixesNotDelivered"]:
        route, reason = "local", "native_fixes_need_binary"
    else:
        route, reason = "none", "no_mobile_product_changes"

    advisory = []
    if result.get("manifestStale"):
        advisory.append(
            f"Checked-in {MANIFEST} (build {result.get('manifestBuildNumber')}) lags behind uploaded "
            f"local build {result.get('baselineBuildNumber')}; evaluated against the newer uploaded binary."
        )
    if route == "ota" and result.get("nativeFixesNotDelivered"):
        advisory.append(
            "OTA ships the JS bundle while leaving API-compatible native fixes for the next binary build: "
            + ", ".join(result["nativeFixesNotDelivered"])
        )
    if route == "local" and result.get("nonOtaMobilePaths"):
        advisory.append(
            "Review nonOtaMobilePaths and verify the latest shipped binary before paying for a full native build."
        )

    plan = {
        "sourceSha": source_sha,
        "route": route,
        "reason": reason,
        "baseline": {
            "source": result.get("baselineSource", "manifest"),
            "sha": result.get("comparisonBaselineSha"),
            "buildNumber": result.get("baselineBuildNumber"),
            "manifestStale": bool(result.get("manifestStale", False)),
        },
        "otaCompatibility": result,
    }
    if advisory:
        plan["advisory"] = advisory
    return plan


def release_directory(directory):
    if not directory.is_absolute() or directory.resolve().is_relative_to(ROOT):
        raise ValueError("--release-dir must be an absolute path outside the source checkout.")
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if directory.stat().st_mode & 0o077:
        raise ValueError("Use a private release directory (chmod 700).")
    return directory.resolve()


def _parse_eas_update_json(output):
    """Extract the JSON payload from `eas update --json` even if wrapper output precedes it."""
    text = output.strip()
    if not text:
        raise RuntimeError("eas update produced no output.")
    for index, char in enumerate(text):
        if char in "[{":
            try:
                parsed = json.loads(text[index:])
                if isinstance(parsed, list):
                    return parsed
                if isinstance(parsed, dict):
                    return [parsed]
            except ValueError:
                continue
    raise RuntimeError("Unable to parse JSON response from eas update.")


def publish_local_ota(source_sha, directory, *, baseline_sha=None, artifacts_dir=UNSET,
                      backend_verified=False, message=None):
    """Publish an eligible iOS production OTA directly from the Mac without stale-manifest deadlock."""
    require_pinned_checkout(source_sha)
    if not backend_verified:
        raise ValueError("Pass --backend-verified after verifying any required production backend change.")
    plan = release_plan(source_sha, baseline_sha=baseline_sha, artifacts_dir=artifacts_dir)
    if plan["route"] != "ota":
        raise ValueError(f"The selected source is not eligible for an OTA release ({plan['reason']}).")
    directory = release_directory(directory)
    ci_evidence = require_master_ci(source_sha)
    (directory / "ci-admission.json").write_text(json.dumps(ci_evidence, indent=2, sort_keys=True) + "\n")

    app_config = json.loads((MOBILE / "app.json").read_text(encoding="utf-8"))["expo"]
    expected_runtime = app_config["runtimeVersion"]
    eas_cmd = eas_command()
    cli_version = eas_cli_version(eas_cmd, cwd=MOBILE)
    update_message = message or f"hither release {source_sha}"

    env = dict(os.environ)
    env.pop("EAS_BUILD_PROFILE", None)
    env.update(CI="1", EXPO_NO_TELEMETRY="1")

    if (MOBILE / "node_modules").is_dir():
        subprocess.run(["npm", "run", "verify:runtime"], cwd=MOBILE, env=env, check=True)

    inner = "EAS_BUILD_PROFILE=production " + shlex.join([
        *eas_cmd, "update", "--channel", "production", "--platform", "ios",
        "--environment", "production", "--message", update_message,
        "--non-interactive", "--json",
    ])
    log_path = directory / "eas-update.log"
    completed = subprocess.run(
        [*eas_cmd, "env:exec", "production", inner, "--non-interactive"],
        cwd=MOBILE, env=env, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    log_path.write_text(completed.stdout + ("\n--- STDERR ---\n" + completed.stderr if completed.stderr else ""),
                        encoding="utf-8")
    if completed.returncode != 0:
        raise RuntimeError(f"Local OTA publication failed ({completed.returncode}); see {log_path}")

    updates = _parse_eas_update_json(completed.stdout)
    ios_updates = [item for item in updates if isinstance(item, dict) and item.get("platform") == "ios"]
    if len(ios_updates) != 1:
        raise RuntimeError(f"Expected exactly one iOS update in eas update output; see {log_path}")
    published = ios_updates[0]
    if published.get("runtimeVersion") != expected_runtime:
        raise RuntimeError(
            f"Published runtimeVersion {published.get('runtimeVersion')!r} does not match {expected_runtime!r}"
        )

    receipt = {
        "schemaVersion": 1,
        "mode": "local_ota",
        "sourceSha": source_sha,
        "baseline": plan["baseline"],
        "channel": "production",
        "platform": "ios",
        "appVersion": app_config.get("version"),
        "runtimeVersion": expected_runtime,
        "group": published.get("group"),
        "updateId": published.get("id"),
        "message": published.get("message", update_message),
        "easCliVersion": cli_version,
        "nativeFixesNotDelivered": plan["otaCompatibility"].get("nativeFixesNotDelivered", []),
        "logPath": str(log_path),
    }
    receipt_path = directory / "ota-publish.json"
    receipt_path.write_text(json.dumps(receipt, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps(receipt, indent=2, sort_keys=True), flush=True)
    return receipt


def watch_dispatch(run_id, mode, source_sha, directory):
    run = json.loads(capture("gh", "run", "view", run_id, "--repo", REPOSITORY,
                             "--json", "attempt,databaseId,event,headBranch,workflowName,url"))
    link = f"https://github.com/{REPOSITORY}/actions/runs/{run_id}"
    if (str(run.get("databaseId")) != run_id or run.get("url") != link
            or run.get("workflowName") != "CD iOS TestFlight"
            or run.get("event") != "workflow_dispatch" or run.get("headBranch") != "master"):
        raise RuntimeError("GitHub did not return the expected release workflow run.")
    print(link, flush=True)
    watched = subprocess.run(["gh", "run", "watch", run_id, "--repo", REPOSITORY,
                              "--exit-status", "--interval", "15"], cwd=ROOT)
    attempt = run["attempt"]
    name = f"hither-ios-cd-outcome-{run_id}-{attempt}"
    artifacts = directory / name
    subprocess.run(["gh", "run", "download", run_id, "--repo", REPOSITORY, "--name", name,
                    "--dir", str(artifacts)], cwd=ROOT, check=True)
    outcome = json.loads((artifacts / "hither-ios-cd-outcome.json").read_text())
    identity = {"sourceSha": source_sha, "mode": mode, "runId": run_id, "runAttempt": attempt}
    if any(outcome.get(key) != value for key, value in identity.items()):
        raise RuntimeError("The GitHub release receipt does not match the selected source and mode.")
    if watched.returncode or outcome.get("status") != "passed":
        raise RuntimeError(f"Review the release outcome at {artifacts} before another dispatch.")
    if mode == "ota":
        subprocess.run(["gh", "run", "download", run_id, "--repo", REPOSITORY,
                        "--name", f"hither-ios-ota-receipt-{run_id}-{attempt}", "--dir", str(artifacts)],
                       cwd=ROOT, check=True)
        receipt = json.loads((artifacts / "hither-ota-receipt.json").read_text())
        if receipt.get("sourceSha") != source_sha:
            raise RuntimeError("The OTA receipt does not match the selected source.")
    print(json.dumps({**identity, "url": link, "artifacts": str(artifacts)}), flush=True)


def dispatch(mode, source_sha, directory, backend_verified=False):
    require_pinned_checkout(source_sha)
    if mode in {"ota", "submit"} and not backend_verified:
        raise ValueError("Pass --backend-verified after verifying any required production backend change.")
    if mode == "ota" and release_plan(source_sha)["route"] != "ota":
        raise ValueError("The selected source is not eligible for an OTA release.")
    directory = release_directory(directory)
    dispatch_path = directory / f"actions-{mode}.json"
    identity = {"sourceSha": source_sha, "mode": mode}
    request = {"source_sha": source_sha, "mode": mode, "backend_verified": str(backend_verified).lower()}
    if not dispatch_path.exists():
        with dispatch_path.open("x") as journal:
            json.dump(identity, journal)
            journal.flush()
            os.fsync(journal.fileno())
        dispatched = capture("gh", "workflow", "run", WORKFLOW, "--repo", REPOSITORY,
                             "--ref", "master", "--json", input=json.dumps(request)).strip()
        prefix = f"https://github.com/{REPOSITORY}/actions/runs/"
        match = re.search(re.escape(prefix) + r"([1-9][0-9]*)\b", dispatched)
        if not match:
            raise RuntimeError(f"GitHub did not return a run URL. Reconcile the dispatch recorded in {dispatch_path}.")
        pending = dispatch_path.with_suffix(".tmp")
        pending.write_text(json.dumps({**identity, "runId": match[1]}) + "\n")
        pending.replace(dispatch_path)
    prior = json.loads(dispatch_path.read_text())
    run_id = prior.get("runId", "")
    if any(prior.get(key) != value for key, value in identity.items()) or not re.fullmatch(r"[1-9][0-9]*", run_id):
        raise RuntimeError(f"Resolve the existing dispatch recorded in {dispatch_path} before retrying.")
    watch_dispatch(run_id, mode, source_sha, directory)


def add_source_arguments(parser, *, release_dir_required=True):
    parser.add_argument("--source-sha", required=True)
    parser.add_argument("--release-dir", type=Path, required=release_dir_required)
    parser.add_argument("--backend-verified", action="store_true")


def add_baseline_arguments(parser):
    parser.add_argument("--baseline-sha", help="Explicit shipped binary source commit to compare against.")
    parser.add_argument("--artifacts-dir", type=Path,
                        help="Release artifacts directory to auto-discover newer uploaded local builds.")
    parser.add_argument("--no-local-baseline", action="store_true",
                        help="Compare strictly against release/ios-production-binary.json without local receipts.")


def resolve_baseline_args(args):
    if getattr(args, "no_local_baseline", False):
        return args.baseline_sha, None
    artifacts_dir = getattr(args, "artifacts_dir", None)
    return args.baseline_sha, (artifacts_dir if artifacts_dir is not None else UNSET)


def main_guard(main):
    try:
        return main()
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        print(f"iOS release: {error}", file=sys.stderr)
        return 1
