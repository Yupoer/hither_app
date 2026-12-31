import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.request

API_ORIGIN = "https://api.github.com"
WORKFLOW_PATH = ".github/workflows/ci.yml"
ARTIFACT_PREFIX = "ci-validated-tree-"
TRUSTED_EVENTS = {"pull_request", "workflow_dispatch"}
DEFAULT_REF = "refs/heads/master"
TREE = re.compile(r"[0-9a-f]{40}")
ATTESTATION_CONTEXT = "ci-local-attestation"
ATTESTED_TREE = re.compile(r"tree=([0-9a-f]{40}) ")
TIMEOUT_SECONDS = 30


def trusted_run(run, repository_id):
    if not isinstance(run, dict):
        return False
    repositories = (run.get("repository"), run.get("head_repository"))
    event = run.get("event")
    trusted_event = (
        event in TRUSTED_EVENTS
        or (event == "push" and run.get("head_branch") not in (None, "", "master"))
    )
    return (
        str(run.get("path", "")).split("@", 1)[0] == WORKFLOW_PATH
        and trusted_event
        and run.get("status") == "completed"
        and run.get("conclusion") == "success"
        and all(isinstance(item, dict) and item.get("id") == repository_id for item in repositories)
    )


def find_validated_run(tree, repository, repository_id, get_json):
    """Return the CI run that passed every product gate on this exact tree, or None.

    Any API failure or unexpected shape answers None, so CI then runs in full.
    """
    if not TREE.fullmatch(tree):
        return None
    try:
        listing = get_json(f"/repos/{repository}/actions/artifacts?name={ARTIFACT_PREFIX}{tree}&per_page=100")
        for artifact in listing["artifacts"]:
            run_reference = artifact["workflow_run"]
            if artifact["name"] != ARTIFACT_PREFIX + tree or artifact["expired"] is not False:
                continue
            if run_reference["head_repository_id"] != repository_id:
                continue
            run = get_json(f"/repos/{repository}/actions/runs/{run_reference['id']}")
            if trusted_run(run, repository_id):
                return run["id"]
    except (KeyError, TypeError, ValueError, OSError):
        return None
    return None


def locally_attested(sha, tree, repository, owner_id, get_json):
    """True when the newest local CI attestation on this commit is the repository owner's success for this tree.

    Any API failure or unexpected shape answers False, so CI then runs in full.
    """
    try:
        for status in get_json(f"/repos/{repository}/commits/{sha}/statuses?per_page=100"):
            if status["context"] == ATTESTATION_CONTEXT:
                named = ATTESTED_TREE.search(status["description"])
                return (status["state"] == "success" and status["creator"]["id"] == owner_id
                        and named is not None and named[1] == tree)
    except (KeyError, TypeError, ValueError, OSError):
        return False
    return False


def may_reuse(event_name, ref, benchmark, full):
    """Master pushes and manual branch runs may reuse; a manual run on master always runs in full."""
    if event_name == "push":
        return True
    return event_name == "workflow_dispatch" and ref != DEFAULT_REF and benchmark != "true" and full != "true"


def github_getter(token):
    def get_json(path):
        request = urllib.request.Request(API_ORIGIN + path, headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
        })
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            return json.load(response)
    return get_json


if __name__ == "__main__":
    tree = subprocess.check_output(["git", "rev-parse", "--verify", "HEAD^{tree}"], text=True).strip()
    reason = None
    if may_reuse(os.environ.get("EVENT_NAME"), os.environ.get("REF"), os.environ.get("BENCHMARK"),
                 os.environ.get("FULL")):
        repository = os.environ["REPOSITORY"]
        get_json = github_getter(os.environ["GITHUB_TOKEN"])
        if locally_attested(os.environ["SHA"], tree, repository, int(os.environ["OWNER_ID"]), get_json):
            reason = "attested by a local CI run"
        else:
            run_id = find_validated_run(tree, repository, int(os.environ["REPOSITORY_ID"]), get_json)
            if run_id:
                reason = f"already validated by CI run {run_id}"
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
        out.write(f"validated={'true' if reason else 'false'}\n")
    print(f"tree {tree}: " + (reason or "no local attestation or validated run"))
    sys.exit(0)
