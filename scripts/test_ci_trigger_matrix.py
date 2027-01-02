"""Check which GitHub events run the full Hither CI workflow."""

from pathlib import Path
import re


workflow = Path(__file__).resolve().parents[1] / ".github/workflows/ci.yml"
source = workflow.read_text(encoding="utf-8")
match = re.search(r"(?ms)^on:\n(.*?)(?=^\S|\Z)", source)
assert match, "CI event triggers are missing"
events = match.group(1)
push = re.search(r"(?m)^  push:\n    branches: \[([^\n]+)\]$", events)
assert push, "CI push branch filter is missing"
branches = re.findall(r'"([^"]+)"', push.group(1))
assert branches == ["**"], f"all branch pushes must run CI so branch protection accepts push checks: {branches}"
assert re.search(r"(?m)^  pull_request:$", events), "PR merge-result CI is required"
assert re.search(r"(?m)^  workflow_dispatch:$", events), "manual direct-delivery CI is required"

matrix = {
    ("push", "master"): True,
    ("push", "deliver/example"): True,
    ("push", "feature/example"): True,
    ("push", "refs/tags/v1.2.3"): False,
    ("pull_request", "deliver/example"): True,
    ("pull_request", "feature/example"): True,
    ("workflow_dispatch", "deliver/example"): True,
    ("workflow_dispatch", "master"): True,
}
for (event, ref), expected in matrix.items():
    actual = (not ref.startswith("refs/tags/") if event == "push" and branches == ["**"] else
              bool(re.search(rf"(?m)^  {event}:$", events)))
    assert actual is expected, (event, ref, expected, actual)

assert "  ci-required:" in source, "required aggregate status is missing"
record = re.search(r"(?ms)^  record-validated-tree:\n(.*?)(?=^  \S|^\s*#|\Z)", source)
assert record, "validated tree recording is missing"
assert "continue-on-error: true" in record.group(1), "recording must never fail the CI run"
assert "needs: [scope, formal-meta, ci-required]" in record.group(1), "recording must follow the aggregate gate"
assert "needs.scope.outputs.mode == 'full'" in record.group(1), "only full gate runs may be reused"
assert "needs.formal-meta.outputs.meta_covers_whole_map == 'true'" in record.group(1), "only whole-map acceptance runs may be reused"
assert "github.event.pull_request.head.repo.full_name == github.repository" in record.group(1), "fork runs must not be recorded"
aggregate_needs = re.search(r"(?m)^  ci-required:\n    needs: \[([^\]]+)\]", source).group(1)
assert "record-validated-tree" not in aggregate_needs, "aggregate must not wait for recording"
branch_base = "github.event_name != 'pull_request' && github.ref != 'refs/heads/master' && 'origin/master'"
assert source.count(branch_base) == 2, "non-master branch coverage shards and their merge must compare against master"
assert "    if: failure() && github.event_name == 'push' && github.ref == 'refs/heads/master'" in source, (
    "master failure reporting must stay limited to master pushes")

upgrade = re.search(
    r"(?ms)^      - name: Scheduled navigation pre-migration upgrade regression\n(.*?)(?=^      - |\Z)",
    source,
)
assert upgrade, "scheduled navigation upgrade requires its own pre-migration replay"
assert "@electric-sql/pglite@0.5.8" in upgrade.group(1), "upgrade replay runtime must be pinned"
assert 'mkdir -p "$RUNNER_TEMP/hither-scheduled-upgrade"' in upgrade.group(1)
assert 'bun install --cwd "$RUNNER_TEMP/hither-scheduled-upgrade" --no-save --ignore-scripts' in upgrade.group(1)
assert "node supabase/tests/run-security-local.mjs" in upgrade.group(1)
assert '"$RUNNER_TEMP/hither-scheduled-upgrade/node_modules/@electric-sql/pglite/dist/index.js"' in upgrade.group(1)
assert "--before-migration=20261102152223_scheduled_navigation_start.sql:../verification-probes/scheduled_navigation_upgrade.seed.sql" in upgrade.group(1)
assert "../verification-probes/scheduled_navigation_upgrade.sql" in upgrade.group(1)
probe = workflow.parents[2] / "supabase/verification-probes/scheduled_navigation_upgrade.sql"
assert probe.is_file(), "pre-migration upgrade assertions are missing"
assert probe.with_name("scheduled_navigation_upgrade.seed.sql").is_file(), "pre-migration seed is missing"
assert not list((probe.parents[1] / "tests").rglob("scheduled_navigation_upgrade*.sql")), (
    "upgrade assertions and seed must stay outside recursive supabase/tests discovery")
assert "find supabase/tests -type f -name '*.test.sql' -print0 | sort -z" in source or "run-pgtap-psql.sh" in source
assert 'supabase test db --local "${tests[@]}"' in source or "run-pgtap-psql.sh" in source, "all ordinary SQL regressions must still run"
print("CI trigger matrix checks passed")
