import copy
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import sys

script = Path(__file__).with_name("check-ci-required.py").resolve()
spec = importlib.util.spec_from_file_location("required", script)
required = importlib.util.module_from_spec(spec)
spec.loader.exec_module(required)
immediate_jobs = ("fast-gate",)
jobs = ("formal-meta", "mobile-checks", "backend", "workflow-tooling")


def outcome(mode, selected, validated=None):
    expected = {job: job in selected for job in jobs}
    validated = mode == "reused" if validated is None else validated
    return {
        "scope": {"result": "success", "outputs": {
            "product": "false" if mode == "docs" else "true", "mode": mode,
            "validated": "true" if validated else "false",
            "expected_jobs": json.dumps(expected),
        }},
        **{job: {"result": "skipped" if validated else "success"} for job in immediate_jobs},
        **{job: {"result": "success" if expected[job] else "skipped"} for job in jobs},
    }


def accepts(payload):
    try:
        required.check(payload)
        return True
    except (KeyError, TypeError, ValueError):
        return False


valid = [outcome("docs", []), outcome("full", jobs), outcome("selective", ["formal-meta", "mobile-checks"]), outcome("reused", []), outcome("docs", [], validated=True)]
for payload in valid:
    assert accepts(payload)
    for job in immediate_jobs:
        expected_set = {"skipped", "success"} if payload["scope"]["outputs"]["validated"] == "true" else {"success"}
        for result in ("success", "skipped", "failure", "cancelled", "unknown", None):
            altered = copy.deepcopy(payload)
            altered[job]["result"] = result
            assert accepts(altered) == (result in expected_set), (job, result)
    for job in jobs:
        sel = json.loads(payload["scope"]["outputs"]["expected_jobs"])[job]
        expected_set = {"success"} if sel else {"skipped", "success"}
        for result in ("success", "skipped", "failure", "cancelled", "unknown", None):
            altered = copy.deepcopy(payload)
            altered[job]["result"] = result
            assert accepts(altered) == (result in expected_set), (job, result)

invalid = [{}, [], None, outcome("full", ["formal-meta"]), outcome("selective", ["mobile-checks"]), outcome("reused", ["formal-meta"]), outcome("reused", jobs)]
invalid += [outcome("full", jobs, validated=True), outcome("selective", ["formal-meta"], validated=True), outcome("reused", [], validated=False)]
for validated in ("", "True", True, None):
    altered = copy.deepcopy(valid[1]); altered["scope"]["outputs"]["validated"] = validated; invalid.append(altered)
for product in ("", "True", "unknown", True, None):
    altered = copy.deepcopy(valid[1]); altered["scope"]["outputs"]["product"] = product; invalid.append(altered)
for expected in ("not json", "null", "[]", "{}", json.dumps({job: 1 for job in jobs}), json.dumps({**{job: True for job in jobs}, "unknown": True})):
    altered = copy.deepcopy(valid[1]); altered["scope"]["outputs"]["expected_jobs"] = expected; invalid.append(altered)
for job in ("scope", *immediate_jobs, *jobs):
    altered = copy.deepcopy(valid[1]); del altered[job]; invalid.append(altered)
joint_omissions = []
for payload in valid:
    altered = copy.deepcopy(payload)
    del altered["backend"]
    expected = json.loads(altered["scope"]["outputs"]["expected_jobs"])
    del expected["backend"]
    altered["scope"]["outputs"]["expected_jobs"] = json.dumps(expected)
    joint_omissions.append(altered)
invalid.extend(joint_omissions)
altered = copy.deepcopy(valid[3]); altered["scope"]["outputs"]["product"] = "false"; invalid.append(altered)
for result in ("failure", "cancelled", "skipped", None):
    altered = copy.deepcopy(valid[1]); altered["scope"]["result"] = result; invalid.append(altered)
for mode in ("unknown", "docs", None):
    altered = copy.deepcopy(valid[1]); altered["scope"]["outputs"]["mode"] = mode; invalid.append(altered)
for payload in invalid:
    assert not accepts(payload), payload
for payload, expected in [(valid[1], 0), (invalid[3], 1), (joint_omissions[1], 1)]:
    result = subprocess.run([sys.executable, "-B", str(script)], env={**os.environ, "CI_NEEDS": json.dumps(payload)}, capture_output=True)
    assert (result.returncode != 0) == bool(expected), result

planner = json.loads(subprocess.check_output([
    "node", "--input-type=module", "--eval",
    "import { JOB_GROUPS, IMMEDIATE_JOBS } from './scripts/ci-shadow-plan.mjs'; console.log(JSON.stringify({ required: Object.keys(JOB_GROUPS), immediate: Object.keys(IMMEDIATE_JOBS) }));",
], cwd=script.parents[1], text=True))
assert required.REQUIRED_JOBS == set(planner["required"]), "aggregate jobs must match planner JOB_GROUPS"
assert required.IMMEDIATE_JOBS == set(planner["immediate"]), "immediate jobs must match planner IMMEDIATE_JOBS"

workflow = script.parents[1].joinpath('.github/workflows/ci.yml').read_text(encoding='utf-8')
backend = re.search(r'(?ms)^  backend:\n(.*?)(?=^  \S|\Z)', workflow).group(1)
commands = {line.strip() for line in backend.splitlines()}
for command in (
    'node --test supabase/scripts/function-source-of-truth.test.mjs',
    'node supabase/scripts/function-source-of-truth.mjs --check',
    'node supabase/tests/promo_redemption_concurrency.mjs',
    'node supabase/tests/trip_storekit_refund_concurrency.mjs',
):
    assert command in commands, f'required backend gate missing: {command}'
gate = re.search(r'(?ms)^  fast-gate:\n(.*?)(?=^  \S|\Z)', workflow).group(1)
assert '        run: node scripts/test-ci-meta.mjs' in gate.splitlines(), 'CI metadata self-check missing'
print("CI required checks passed")
