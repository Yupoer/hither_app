"""Check the release modes execute only their intended CD actions."""

from pathlib import Path
import re


workflow = Path(__file__).resolve().parents[1] / ".github/workflows/cd-ios-testflight.yml"
source = workflow.read_text(encoding="utf-8")
triggers = re.search(r"^on:\n((?: +[^\n]+\n)+)", source, re.MULTILINE)[1]
assert re.findall(r"^  ([\w-]+):", triggers, re.MULTILINE) == ["workflow_dispatch"]
assert re.search(r"^      mode:\n(?:        [^\n]+\n)*?        default: (\S+)$",
                 triggers, re.MULTILINE)[1] == "inspect-release"
steps = {}
for block in re.split(r"(?=^      - (?:name:|uses:))", source, flags=re.MULTILINE):
    name = re.search(r"^      - name: (.+)$", block, flags=re.MULTILINE)
    if name:
        condition = re.search(r"^        if: (.+)$", block, flags=re.MULTILINE)
        steps[name.group(1)] = {"if": condition.group(1) if condition else None, "body": block}


assert re.findall(r"^          - (\S+)$", triggers, re.MULTILINE) == ["inspect-release", "ota"]
assert not re.search(r"macos|xcode|simctl", source, re.IGNORECASE), "binaries are built on the local Mac"
for job, mode in (("inventory", "inspect-release"), ("ios", "ota")):
    block = re.search(rf"(?ms)^  {job}:\n(.*?)(?=^  \S|\Z)", source)[1]
    assert block.startswith(f"    if: inputs.mode == '{mode}'\n    runs-on: ubuntu-latest\n"), job

ota_publish = steps["Publish and verify production iOS OTA"]["body"]
assert "env:exec production" in ota_publish
assert "EAS_BUILD_PROFILE=production bunx --package eas-cli@21.0.2 eas update" in ota_publish
assert "          EAS_BUILD_PROFILE: production" not in ota_publish

expo_steps = ("Read EAS production iOS metadata", "Prepare production iOS OTA intent",
              "Publish and verify production iOS OTA")
for name in expo_steps:
    assert "EXPO_TOKEN: ${{ secrets.HITHER_GITHUB_ACTIONS }}" in steps[name]["body"], name
assert "secrets.EXPO_TOKEN" not in source

expected_group = "${{ inputs.mode == 'ota' && 'cd-ios-production' || format('cd-ios-diagnostic-{0}-{1}', github.run_id, github.run_attempt) }}"
assert re.search(r"^  group: (.+)$", source, flags=re.MULTILINE)[1] == expected_group

for prepare, upload, mutate, phase, step_id in (
        ("Prepare production iOS OTA intent", "Upload OTA mutation intent", "Publish and verify production iOS OTA", "ota_publication", "ota_intent_upload"),):
    assert source.index(f"- name: {prepare}") < source.index(f"- name: {upload}") < source.index(f"- name: {mutate}")
    body = steps[upload]["body"]
    assert re.search(r"^[ \t]*uses: actions/upload-artifact@[0-9a-f]{40}(?:[ \t]+#.*)?$", body, re.MULTILINE)
    assert f"hither-ios-cd-intent-${{{{ github.run_id }}}}-${{{{ github.run_attempt }}}}-{phase}" in body
    assert f"path: ${{{{ runner.temp }}}}/hither-ios-cd-intent-{phase}.json" in body
    assert "if-no-files-found: error" in body and "overwrite:" not in body
    assert f"INTENT_RETAINED: ${{{{ steps.{step_id}.outcome }}}}" in steps[mutate]["body"]

for name in ("Finalize inventory attempt outcome", "Finalize iOS attempt outcome",
             "Upload inventory attempt outcome", "Upload iOS attempt outcome", "Upload sanitized inventory receipt"):
    assert steps[name]["if"] == "always()", name
for guard, initialize, finalize in (
        ("Verify pinned inventory source", "Initialize inventory attempt journal", "Finalize inventory attempt outcome"),
        ("Verify pinned master source", "Initialize iOS attempt journal", "Finalize iOS attempt outcome")):
    assert source.index(f"- name: {guard}") < source.index(f"- name: {initialize}")
    assert "id: trusted_source" in steps[guard]["body"]
    assert steps[initialize]["if"] is None
    assert "SOURCE_TRUSTED: ${{ steps.trusted_source.outcome }}" in steps[finalize]["body"]
assert "continue-on-error" not in source

print("iOS CD route isolation checks passed")
