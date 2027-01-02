import json
import os
import sys

IMMEDIATE_JOBS = {"fast-gate"}
REQUIRED_JOBS = {"formal-meta", "mobile-checks", "backend", "workflow-tooling"}


def check(needs):
    base = frozenset(REQUIRED_JOBS | IMMEDIATE_JOBS | {"scope"})
    allowed = {
        base,
        base | {"node-tests"},
        base | {"node-tests", "coverage-merge"},
    }
    if frozenset(needs) not in allowed:
        raise ValueError("needs must name scope, every immediate job, and every required job")
    if needs["scope"]["result"] != "success":
        raise ValueError("scope must succeed")
    validated = needs["scope"]["outputs"]["validated"]
    if validated not in {"true", "false"}:
        raise ValueError("scope validated must be exactly true or false")
    immediate = {"skipped", "success"} if validated == "true" else {"success"}
    for job in IMMEDIATE_JOBS:
        if needs[job]["result"] not in immediate:
            raise ValueError(f"{job} must be in {immediate}")
    product = needs["scope"]["outputs"]["product"]
    if product not in {"true", "false"}:
        raise ValueError("scope product must be exactly true or false")
    outputs = needs["scope"]["outputs"]
    expected = json.loads(outputs["expected_jobs"])
    if not isinstance(expected, dict) or set(expected) != REQUIRED_JOBS:
        raise ValueError("expected_jobs must name exactly every required job")
    if any(type(value) is not bool for value in expected.values()):
        raise ValueError("expected_jobs values must be booleans")
    mode = outputs["mode"]
    if mode not in {"docs", "full", "selective", "reused"}:
        raise ValueError("scope mode must be docs, full, selective or reused")
    if validated == "true" and mode not in {"reused", "docs"}:
        raise ValueError("a validated tree must be reused or documentation scope")
    if mode == "reused" and validated != "true":
        raise ValueError("reused scope requires a validated tree")
    if mode == "reused":
        if product != "true" or any(expected.values()):
            raise ValueError("reused scope must be product scope with every job skipped")
    elif product == "false":
        if mode != "docs" or any(expected.values()):
            raise ValueError("documentation scope must skip every product job")
    elif mode == "docs" or not expected.get("formal-meta") or (mode == "full" and not all(expected.values())):
        raise ValueError("product scope requires formal-meta and every job in full mode")
    for job, selected in expected.items():
        allowed_r = {"success"} if selected else {"skipped", "success"}
        if needs[job]["result"] not in allowed_r:
            raise ValueError(f"{job} must be in {allowed_r}")
    if "node-tests" in needs:
        node_mode = outputs.get("node_test_mode")
        allowed_node = {"success"} if (mode in {"full", "selective"} and node_mode == "full") else {"skipped", "success"}
        if needs["node-tests"]["result"] not in allowed_node:
            raise ValueError(f"node-tests must be in {allowed_node}")
    if "coverage-merge" in needs:
        has_cov = outputs.get("has_coverage") == "true"
        node_mode = outputs.get("node_test_mode")
        expect_cov = "success" if (has_cov and mode in {"full", "selective"} and node_mode == "full") else "skipped"
        if needs["coverage-merge"]["result"] != expect_cov:
            raise ValueError(f"coverage-merge must be {expect_cov}")


if __name__ == "__main__":
    try:
        check(json.loads(os.environ["CI_NEEDS"]))
    except (KeyError, TypeError, ValueError) as error:
        sys.exit(f"CI required failed: {error}")
    print("CI required passed")
