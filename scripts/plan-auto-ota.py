#!/usr/bin/env python3
"""Decide whether a master commit that passed CI publishes a production iOS OTA without an operator."""

import argparse
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys

sys.dont_write_bytecode = True
from ios_release import ROOT, capture, compatibility

BACKEND_PATHS = ("supabase/migrations", "supabase/functions")
VERIFIER_SPEC = importlib.util.spec_from_file_location(
    "ota_verifier", Path(__file__).with_name("verify-ios-ota-publication.py"))
VERIFIER = importlib.util.module_from_spec(VERIFIER_SPEC)
VERIFIER_SPEC.loader.exec_module(VERIFIER)


def is_ancestor(ancestor, descendant):
    return subprocess.run(["git", "merge-base", "--is-ancestor", ancestor, descendant],
                          cwd=ROOT, stderr=subprocess.DEVNULL).returncode == 0


def delivered_source(binary_sha, live_sha):
    """Return the newer bundle source that devices already run: the live OTA or the one embedded in the binary."""
    if live_sha and is_ancestor(binary_sha, live_sha):
        return live_sha
    if live_sha and is_ancestor(live_sha, binary_sha):
        return binary_sha
    return None


def decide(source_sha, live_sha):
    binary = compatibility(source_sha, artifacts_dir=None)
    if not binary["eligible"]:
        return "needs_binary", binary["reason"]
    delivered = delivered_source(binary["comparisonBaselineSha"], live_sha)
    if delivered is None or not is_ancestor(delivered, source_sha):
        return "needs_operator", "live_update_not_on_master"
    if not compatibility(source_sha, baseline_sha=delivered, artifacts_dir=None)["bundleChanged"]:
        return "none", "bundle_already_delivered"
    backend = capture("git", "diff", "--name-only", delivered, source_sha, "--", *BACKEND_PATHS).split()
    if backend:
        return "needs_operator", "backend_changed: " + ", ".join(backend)
    return "publish", "compatible"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source-sha", required=True)
    parser.add_argument("--channel", required=True, help="Output of eas channel:view production --json.")
    args = parser.parse_args()
    live = VERIFIER.latest_channel_ios_update(VERIFIER.production_branch(VERIFIER.read_json(args.channel)))
    decision, reason = decide(args.source_sha, live.get("gitCommitHash"))
    print(json.dumps({"sourceSha": args.source_sha, "liveOtaSha": live.get("gitCommitHash"),
                      "decision": decision, "reason": reason}))
    if decision.startswith("needs_"):
        print(f"::warning title=OTA not published::{decision}: {reason}")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        output.write(f"decision={decision}\n")


if __name__ == "__main__":
    main()
