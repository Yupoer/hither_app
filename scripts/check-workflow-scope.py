import json
import os
import subprocess
from pathlib import Path


def product_required(paths):
    return any(not p.endswith(".md") or p.startswith(".cursor/skills/verify-location-sync-formally/") or
               p == ".agents/skills/verify-location-sync-formally/SKILL.md" for p in paths)


EXCLUDE_DIR_MARKERS = ("/assets/", "/__tests__/", "/__mocks__/", "/types/", "/constants/", "/i18n/", "/theme/", "/styles/")


def has_eligible_coverage_source(paths):
    for p in paths:
        if not p.startswith("apps/mobile/src/") or not p.endswith((".ts", ".tsx")):
            continue
        if "__tests__" in p or p.endswith((".d.ts", ".style.ts", ".styles.ts", ".style.tsx", ".styles.tsx")):
            continue
        if any(m in p for m in EXCLUDE_DIR_MARKERS):
            continue
        if p.endswith(".tsx") and "/hooks/" not in p and "/services/" not in p:
            continue
        return True
    return False


def classify(event_name, base, validated_tree=False, ref=""):
    identity = None
    required = True
    has_coverage = False
    if event_name in {"pull_request", "push"} and base.strip("0"):
        try:
            changed = subprocess.check_output(
                ["git", "diff", "--no-renames", "--name-only", "-z", base, "HEAD"]
            ).decode("utf-8").split("\0")
            changed_list = [p for p in changed if p]
            required = product_required(changed_list)
            has_coverage = has_eligible_coverage_source(changed_list)
            identity = dict(zip(("baseSha", "headSha", "treeSha"), [
                subprocess.check_output(["git", "rev-parse", "--verify", ref_name], text=True).strip()
                for ref_name in (f"{base}^{{commit}}", "HEAD", "HEAD^{tree}")
            ]), diffMode="endpoints")
        except subprocess.CalledProcessError:
            required = True
    planner = Path(__file__).with_name("ci-shadow-plan.mjs")
    decision = json.loads(subprocess.check_output(
        ["node", str(planner)], input=json.dumps({"eventName": event_name, "ref": ref, "product": required, "validatedTree": validated_tree, "identity": identity}), text=True
    ))
    decision["hasCoverage"] = has_coverage
    return decision


if __name__ == "__main__":
    decision = classify(os.environ.get("EVENT_NAME", ""), os.environ.get("BASE_SHA", ""),
                        os.environ.get("TREE_VALIDATED") == "true", os.environ.get("REF", ""))
    with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as out:
        for key, value in (("product", decision["product"]), ("mode", decision["mode"]), ("node_test_mode", decision["nodeTestMode"]),
                           ("component_test_mode", decision.get("componentTestMode", decision["nodeTestMode"])),
                           ("has_coverage", decision.get("hasCoverage", False)),
                           ("groups", decision["groups"]), ("expected_jobs", decision["expectedJobs"]), ("reasons", decision["reasons"])):
            out.write(f"{key}={json.dumps(value, separators=(',', ':')) if not isinstance(value, str) else value}\n")
