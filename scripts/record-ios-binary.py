#!/usr/bin/env python3
"""Record an uploaded production binary as the OTA baseline through a PR that merges once CI passes."""

import argparse
import json
from pathlib import Path
import subprocess
import sys
import time

sys.dont_write_bytecode = True
from ios_release import MANIFEST, REPOSITORY, ROOT, capture, main_guard

MERGE_WAIT_SECONDS = 3600
POLL_SECONDS = 30


def record_files(build):
    if build.get("channel") != "production" or "uploaded" not in (build.get("easUpload"), build.get("appleUpload")):
        raise ValueError("Only an uploaded production build can become the OTA baseline.")
    number, source = build["build"], build["sourceSha"]
    evidence = f"docs/ios-production-build-{number}.md"
    manifest = {"schemaVersion": 1, "kind": "binary_provenance", "platform": "ios", "channel": "production",
                "sourceSha": source, "runtimeVersion": build["runtimeVersion"], "appVersion": build["appVersion"],
                "buildNumber": number, "appleState": "UPLOADED", "evidence": evidence}
    document = (f"# iOS production build {number}\n\n"
                f"Built from `{source}`. Version `{build['appVersion']}`, build `{number}`, "
                f"runtime `{build['runtimeVersion']}`, channel `production`.\n\n"
                f"State `UPLOADED` comes from the upload receipt of IPA SHA-256 `{build['ipaSha256']}`. "
                "Apple processing was not queried.\n")
    return {MANIFEST: json.dumps(manifest, indent=2) + "\n", evidence: document}


def api(path, body):
    return json.loads(capture("gh", "api", "--method", "POST", f"repos/{REPOSITORY}/{path}", "--input", "-",
                              input=json.dumps(body)))


def push_branch(files, branch, title):
    refs = json.loads(capture("gh", "api", f"repos/{REPOSITORY}/git/matching-refs/heads/{branch}"))
    if any(ref["ref"] == f"refs/heads/{branch}" for ref in refs):
        return
    head = json.loads(capture("gh", "api", f"repos/{REPOSITORY}/git/ref/heads/master"))["object"]["sha"]
    base_tree = json.loads(capture("gh", "api", f"repos/{REPOSITORY}/git/commits/{head}"))["tree"]["sha"]
    tree = api("git/trees", {"base_tree": base_tree, "tree": [
        {"path": path, "mode": "100644", "type": "blob", "content": content} for path, content in files.items()]})
    commit = api("git/commits", {"message": title, "tree": tree["sha"], "parents": [head]})
    api("git/refs", {"ref": f"refs/heads/{branch}", "sha": commit["sha"]})


def merge_when_green(branch):
    deadline = time.monotonic() + MERGE_WAIT_SECONDS
    while time.monotonic() < deadline:
        view = json.loads(capture("gh", "pr", "view", branch, "--repo", REPOSITORY,
                                  "--json", "state,mergeStateStatus,url"))
        if view["state"] == "MERGED":
            return view["url"]
        if view["state"] != "OPEN":
            break
        command = {"BEHIND": "update-branch", "CLEAN": "merge", "UNSTABLE": "merge"}.get(view["mergeStateStatus"])
        if command:
            subprocess.run(["gh", "pr", command, branch, "--repo", REPOSITORY,
                            *(["--merge"] if command == "merge" else [])], cwd=ROOT)
        time.sleep(POLL_SECONDS)
    raise RuntimeError(f"The binary record PR did not merge. Finish {view['url']} so later OTAs can publish.")


def record(build):
    """Safe to rerun: an existing branch or PR for this build is reused."""
    files = record_files(build)
    branch = f"release/ios-build-{build['build']}"
    title = f"chore(release): record iOS production build {build['build']}"
    if not json.loads(capture("gh", "pr", "list", "--repo", REPOSITORY, "--head", branch, "--state", "all",
                              "--json", "url")):
        push_branch(files, branch, title)
        capture("gh", "pr", "create", "--repo", REPOSITORY, "--base", "master", "--head", branch, "--title", title,
                "--body", "Written by the Mac submit flow after the upload.\n\n<!-- hither-test-meta parent: pure-chore -->\n")
    print(merge_when_green(branch), flush=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release-dir", type=Path, required=True)
    args = parser.parse_args(argv)
    record(json.loads((args.release_dir / "local-build.json").read_text(encoding="utf-8")))
    return 0


if __name__ == "__main__":
    sys.exit(main_guard(main))
