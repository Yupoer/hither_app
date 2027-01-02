import json
import importlib.util
import os
from pathlib import Path
import subprocess
import sys
import tempfile


scope_path = Path(__file__).resolve().with_name("check-workflow-scope.py")
spec = importlib.util.spec_from_file_location("scope", scope_path)
scope = importlib.util.module_from_spec(spec)
spec.loader.exec_module(scope)
assert not scope.product_required(["AGENTS.md", "docs/process.md"])
assert scope.product_required(["AGENTS.md", "apps/mobile/src/auth.ts"])
assert scope.product_required([".github/workflows/ci.yml"])
assert scope.product_required(["old_list.tsx"])
assert scope.product_required(["supabase/migrations/20260907.sql"])
assert scope.product_required(["scripts/check-workflow-scope.py"])
assert scope.product_required(["scripts/test_workflow_scope.py"])
assert scope.product_required(["scripts/install-git-hooks.sh"])
assert scope.product_required(["scripts/ota-auto-ship.sh"])
assert scope.product_required(["scripts/task-end-ship.sh"])
assert scope.product_required(["docs/sample.ts"])
assert scope.product_required(["scripts/unknown.sh"])


def git(repo, *args):
    hooks = repo / "empty-hooks"
    return subprocess.run(
        [
            "git",
            "-C",
            str(repo),
            "-c",
            f"core.hooksPath={hooks}",
            "-c",
            "user.name=workflow-scope-test",
            "-c",
            "user.email=workflow-scope-test@example.invalid",
            *args,
        ],
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()


def run_scope(repo, event_name, base_sha, validated_tree=False, ref=""):
    output = repo / ".git" / f"github-output-{event_name}-{base_sha}-{validated_tree}.txt"
    environment = os.environ.copy()
    environment.update(
        EVENT_NAME=event_name,
        BASE_SHA=base_sha,
        GITHUB_OUTPUT=str(output),
    )
    if ref:
        environment["REF"] = ref
    else:
        environment.pop("REF", None)
    environment.pop("TREE_VALIDATED", None)
    if validated_tree:
        environment["TREE_VALIDATED"] = "true"
    subprocess.run(
        [
            sys.executable,
            "-B",
            str(scope_path),
        ],
        check=True,
        cwd=repo,
        env=environment,
        capture_output=True,
        text=True,
    )
    return dict(line.split("=", 1) for line in output.read_text(encoding="utf-8").splitlines())


with tempfile.TemporaryDirectory(prefix="workflow-scope-") as temp_dir:
    repo = Path(temp_dir)
    (repo / "empty-hooks").mkdir()
    git(repo, "init")
    (repo / "README.md").write_text("base\n", encoding="utf-8")
    product = repo / "apps/mobile/src/auth.ts"
    product.parent.mkdir(parents=True)
    product.write_text("export const auth = 1;\n", encoding="utf-8")
    registry = repo / "scripts/ci-module-contracts.json"
    registry.parent.mkdir()
    registry.write_bytes(scope_path.with_name("ci-module-contracts.json").read_bytes())
    formal_entries = [
        ".cursor/skills/verify-location-sync-formally/SKILL.md",
        ".agents/skills/verify-location-sync-formally/SKILL.md",
    ]
    for entry in formal_entries:
        path = repo / entry
        path.parent.mkdir(parents=True)
        path.write_text("formal base\n", encoding="utf-8")
    git(repo, "add", "--all")
    git(repo, "commit", "-m", "base")
    base_sha = git(repo, "rev-parse", "HEAD")

    (repo / "README.md").write_text("docs\n", encoding="utf-8")
    git(repo, "add", "--all")
    git(repo, "commit", "-m", "docs")
    docs_sha = git(repo, "rev-parse", "HEAD")
    docs = run_scope(repo, "pull_request", base_sha)
    assert docs["product"] == "false"
    assert json.loads(docs["groups"]) == []
    assert run_scope(repo, "push", base_sha)["product"] == "false"
    assert run_scope(repo, "push", base_sha, validated_tree=True)["mode"] == "docs"

    product.write_text("export const auth = 2;\n", encoding="utf-8")
    git(repo, "add", "--all")
    git(repo, "commit", "-m", "product")
    product_sha = git(repo, "rev-parse", "HEAD")
    selective = run_scope(repo, "pull_request", docs_sha)
    assert selective["mode"] == "selective", selective
    assert selective["node_test_mode"] == "related", selective
    assert {job for job, value in json.loads(selective["expected_jobs"]).items() if value} == {"formal-meta", "mobile-checks"}
    assert "location-sync-formal" not in json.loads(selective["groups"])
    master_push = run_scope(repo, "push", docs_sha, ref="refs/heads/master")
    assert master_push["mode"] == "full"
    assert master_push["node_test_mode"] == "full"
    branch_push = run_scope(repo, "push", docs_sha, ref="refs/heads/feature/small")
    assert branch_push["mode"] == "selective", branch_push
    assert branch_push["node_test_mode"] == "related", branch_push
    assert branch_push["component_test_mode"] == "related", branch_push
    assert json.loads(branch_push["expected_jobs"])["backend"] is False, branch_push
    assert run_scope(repo, "pull_request", "missing-ref")["mode"] == "full"
    assert run_scope(repo, "pull_request", docs_sha)["product"] == "true"
    assert run_scope(repo, "push", docs_sha)["product"] == "true"
    reused = run_scope(repo, "push", docs_sha, validated_tree=True)
    assert reused["mode"] == "reused", reused
    assert reused["product"] == "true"
    assert not any(json.loads(reused["expected_jobs"]).values())
    assert run_scope(repo, "pull_request", docs_sha, validated_tree=True)["mode"] == "selective"
    assert run_scope(repo, "workflow_dispatch", docs_sha, validated_tree=True)["mode"] == "reused"

    git(repo, "mv", "apps/mobile/src/auth.ts", "docs-auth.md")
    git(repo, "commit", "-m", "rename-product-to-doc")
    rename_sha = git(repo, "rev-parse", "HEAD")
    assert run_scope(repo, "pull_request", product_sha)["product"] == "true"
    assert run_scope(repo, "workflow_dispatch", rename_sha)["product"] == "true"
    assert run_scope(repo, "push", "0" * 40)["product"] == "true"

    for entry in formal_entries:
        previous_sha = git(repo, "rev-parse", "HEAD")
        (repo / entry).write_text("formal changed\n", encoding="utf-8")
        git(repo, "add", "--all")
        git(repo, "commit", "-m", "formal-entry")
        selected = run_scope(repo, "pull_request", previous_sha)
        assert selected["mode"] == "selective", selected
        assert selected["product"] == "true", selected
        assert "location-sync-formal" in json.loads(selected["groups"]), selected
        assert {job for job, value in json.loads(selected["expected_jobs"]).items() if value} == {"formal-meta", "workflow-tooling"}

    previous_sha = git(repo, "rev-parse", "HEAD")
    git(repo, "mv", formal_entries[0], "formal-moved.md")
    git(repo, "commit", "-m", "rename-formal-entry")
    renamed = run_scope(repo, "pull_request", previous_sha)
    assert renamed["product"] == "true", renamed
    assert "location-sync-formal" in json.loads(renamed["groups"]), renamed

    previous_sha = git(repo, "rev-parse", "HEAD")
    git(repo, "rm", formal_entries[1])
    git(repo, "commit", "-m", "delete-formal-wrapper")
    deleted = run_scope(repo, "pull_request", previous_sha)
    assert deleted["product"] == "true", deleted
    assert "location-sync-formal" in json.loads(deleted["groups"]), deleted

    # Negative (hidden-change) tests: SQL/config changes must never be skipped even when bundled with docs/mobile.
    previous_sha = git(repo, "rev-parse", "HEAD")
    hidden_sql = repo / "supabase/migrations/20270102000000_hidden.sql"
    hidden_sql.parent.mkdir(parents=True, exist_ok=True)
    hidden_sql.write_text("-- hidden SQL change\n", encoding="utf-8")
    (repo / "README.md").write_text("docs hiding sql\n", encoding="utf-8")
    git(repo, "add", "--all")
    git(repo, "commit", "-m", "docs-hiding-sql")
    hidden = run_scope(repo, "pull_request", previous_sha)
    assert hidden["product"] == "true", hidden
    assert json.loads(hidden["expected_jobs"])["backend"] is True, hidden

    previous_sha = git(repo, "rev-parse", "HEAD")
    jest_cfg = repo / "apps/mobile/jest.transformer.oxc.js"
    jest_cfg.write_text("module.exports = {};\n", encoding="utf-8")
    (repo / "README.md").write_text("docs hiding transformer config\n", encoding="utf-8")
    git(repo, "add", "--all")
    git(repo, "commit", "-m", "docs-hiding-oxc-config")
    hidden_cfg = run_scope(repo, "pull_request", previous_sha)
    assert hidden_cfg["mode"] == "full", hidden_cfg
    assert all(json.loads(hidden_cfg["expected_jobs"]).values()), hidden_cfg

print("workflow scope checks passed")
