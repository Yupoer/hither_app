#!/usr/bin/env python3
"""Choose the iOS release route from a clean, pinned checkout."""

import argparse
import json
import subprocess
import sys

sys.dont_write_bytecode = True
from ios_release import (
    ROOT,
    UNSET,
    add_baseline_arguments,
    add_source_arguments,
    main_guard,
    release_plan,
    require_pinned_checkout,
    resolve_baseline_args,
)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    add_source_arguments(parser, release_dir_required=False)
    add_baseline_arguments(parser)
    parser.add_argument("--execute", action="store_true", help="Start the route selected by the plan.")
    parser.add_argument("--submit", action="store_true", help="Upload a fresh Mac build once its startup evidence passes.")
    parser.add_argument("--simulator", help="Booted simulator UDID for the Mac route.")
    parser.add_argument("--actions", action="store_true", help="Use GitHub Actions for OTA instead of local Mac OTA.")
    args = parser.parse_args(argv)
    require_pinned_checkout(args.source_sha)
    baseline_sha, artifacts_dir = resolve_baseline_args(args)
    if baseline_sha is None and artifacts_dir is UNSET:
        plan = release_plan(args.source_sha)
    else:
        plan = release_plan(args.source_sha, baseline_sha=baseline_sha, artifacts_dir=artifacts_dir)
    print(json.dumps(plan, indent=2, sort_keys=True), flush=True)
    route = plan["route"]
    if args.submit and (not args.execute or route != "local" or not args.backend_verified):
        parser.error("--submit requires --execute, --backend-verified, and a local release route")
    if not args.execute or route == "none":
        return 0
    if args.release_dir is None:
        parser.error("--execute requires --release-dir")
    command = [sys.executable, "-B", f"scripts/ios-release-{route}.py", "--source-sha", args.source_sha,
               "--release-dir", str(args.release_dir)]
    if route == "ota":
        if args.backend_verified:
            command.append("--backend-verified")
        if args.baseline_sha:
            command.extend(("--baseline-sha", args.baseline_sha))
        if args.artifacts_dir is not None:
            command.extend(("--artifacts-dir", str(args.artifacts_dir)))
        if args.no_local_baseline:
            command.append("--no-local-baseline")
        if args.actions:
            command.append("--actions")
    if args.submit:
        command.extend(("--submit", "--backend-verified"))
    if route == "local" and args.simulator:
        command.extend(("--simulator", args.simulator))
    return subprocess.run(command, cwd=ROOT).returncode


if __name__ == "__main__":
    sys.exit(main_guard(main))
