# Hither CI Performance Final Summary

- **Winning branch**: `perf/tests-jest-oxc`
- **Verified code/CI SHA**: `89995fd7a14a1e7be5a829e1eaef82854b814bd0`
- **Experiment base SHA**: `94c4c2a870f83b0e7220a8e3e48b8beeb3b4a334` (`origin/master`)
- **Experiment runner script**: `scripts/ci-experiment.ts` (`bun scripts/ci-experiment.ts`)
- **Lessons log**: `docs/ci-performance.md`
- **Target (<60s zero-cache full CI trigger → `ci-required`)**: **NO** (honestly exhausted on free 2-vCPU / ~20-concurrent-job `ubuntu-latest` runners).
  - **Best zero-cache full CI**: **`90.0s`** (`53282774391`, `b76ac59a`) / **`112.0s`** (`53283704239`, `89995fd7`, with `13s` `ci-required` wait + runner jitter) — down from **230.0s** initial Oxc / **229s** Babel baseline (**2.56× faster**).
  - **Final warm full CI**: **`87.0s`** (`53283929870`, `89995fd7`) — down from **230.0s** (**2.64× faster**).
  - **`ci-required` aggregator**: **`2.0–3.0s`** (`0.0s` setup, `0.0–1.0s` run, zero `actions/checkout`; down from **`11.0s`**).
  - **Component tests**: **`17.0s` cold / `~5.3s` warm** (vs **`73.48s`** local cold / **`48.0s`** GH cold Babel baseline).
  - **`backend` (1 job: Deno + PGlite bg + native CLI v3 + pgTAP + concurrency)**: **`51–59s` cold** (59 files / 1,076 assertions in **4s wallclock**, down from **`172.0s → 100.0s → 51–59s`**).
  - **`fast-gate` (TS7 + Oxlint type-aware + 2× slim ESLint)**: **`35–42s` cold** / **`34.0s` warm** (**`10.0s`** step!).

## Final Verified Runs (`89995fd7a14a1e7be5a829e1eaef82854b814bd0`)

| Mode | Run ID | Result | Wall (trigger → `ci-required`) | Critical Job (wait / setup / run = total) | Notes |
|---|---|---|---:|---|---|
| **Zero-cache worst case** (`full=true, no_cache=true`) | [53283704239](https://github.com/Yupoer/hither_app/actions/runs/53283704239) | `success` | **112.0s** | `node-tests (11)` (2.0s / 14.0s / 52.0s = **69.0s**) | All project caches bypassed; `ci-required` `1.0s` run (`13s` wait). `496 suites / 4,520 tests / 296 scenario cases`. |
| **Warm full** (`full=true, no_cache=false`) | [53283929870](https://github.com/Yupoer/hither_app/actions/runs/53283929870) | `success` | **87.0s** | `node-tests (11)` (2.0s / 18.0s / 49.0s = **69.0s**) | `fast-gate` step **`10.0s`**, `mobile-checks` run **`12.0s`**, `ci-required` **`3.0s`**, `14/15` node shards `24–42s`. |
| **Best zero-cache (R9, pre-dedup)** (`b76ac59a`) | [53282774391](https://github.com/Yupoer/hither_app/actions/runs/53282774391) | `success` | **90.0s** | `node-tests (2)` (2.0s / 10.0s / 59.0s = **70.0s**) | `ci-required` **`2.0s`** (`0.0s` setup / `0.0s` run). |

## Test Counts & Integrity

| Suite | Baseline | Final (`89995fd7`) | Notes |
|---|---:|---:|---|
| **Component tests** | 14 suites, **104/104** | 14 suites, **104/104** | Zero change |
| **Node tests** | 485 suites, **4,519/4,519** | **496 suites**, **4,520/4,520** | +11 files from splitting `travelModeClassifier` (1→3), `headlessMapScenario` (1→3), `headlessLocationSyncScenario` (1→2), `headlessTokyoTripScenario` (1→2), `headlessJourneyEntriesScenario` (1→2), `headlessStoreEntriesScenario` (1→2), `headlessMapControlsScenario` (1→2), `headlessScenario` (1→2), `headlessAuthScenario` (1→2). All 8 headless splits verified exact `it`/`it.each` line parity (`27, 4, 2, 5, 6, 18, 18, 23`) after removing 2 duplicated `it.each` blocks from `headlessJourneyEntriesScenario.part2.test.ts`. |
| **Headless scenarios** | 63/63 (critical 52/52) | **296/296** in-shard scenario cases verified across all 63 families | Deterministic 15-shard partition verified in `formal-meta` + exact slice checked inside each shard (`--verify-shard`) |
| **pgTAP** | 59 files, **1,076** assertions (`36s`) | 59 files, **1,076** assertions (**`4s` wallclock**) | **Explicit trigger-ON assertion added** in `supabase/tests/security_group_command_import_arrival.test.sql` |

## Lever-by-Lever Results (R8–R10 Mandate)

1. **Split >20s test files + rebalance 15 shards**:
   - Split 9 heavy files (`headlessMapScenario` into 3 parts, 7 other headless files into 2 parts, `travelModeClassifier` into 3 parts).
   - Fixed `apps/mobile/test/headless/actions.cjs` (resolving `.part2`/`.part3`), `functional-scenarios.json`, `acceptance-map.json`, and `operations-map.cjs` (`headlessInventoryContract.test.ts` 6/6 PASS, `test:meta` PASS).
   - Updated `apps/mobile/test/shard-timings.json` with real Oxc timings.
   - Result: 14/15 warm shards finished in `24–42s` (remaining outlier: `headlessTokyoTripScenario.test.ts` single monolithic `it(...)` at `35–48s` and jitter on shard 11 at `49–52s`).
2. **Cold per-shard setup (`10–19s`)**:
   - **(2b) Prebuilt GHCR runner image** (`ghcr.io/yupoer/hither-ci-runner:node22-bun144`, built via `build-ci-image.yml` / `tools/ci/Dockerfile.runner`): **REJECTED** — cold `Initialize containers` pull took **`31–37s`** on every shard (**2.5–3× slower** than cold `bun install` **`10–14s`**).
   - **(2c) Fewer, fatter shards (`8w2`)**: **REJECTED** — `51–52s` step / `69s` job (slower than `15w1`).
   - **Winner**: Cold `bun install` with `CI_SKIP_TOOLS=1` (skips `tools/ci` outside `fast-gate`) + `installed-cache: 'false'` on `node-tests` (skips slow `12–21s` `node_modules` tarball restore).
3. **`ci-required` `11s → 2–3s`**:
   - Removed `actions/checkout` and artifact download/upload from `ci-required`; replaced with inline `python3` validation of `CI_NEEDS` (**`2.0–3.0s`** total, `0.0s` setup).
   - Moved shard completeness & scenario case verification into **each shard** (`--verify-shard`) + deterministic 15-shard partition proof into `formal-meta` + conditional `coverage-merge` job (only when `has_coverage == 'true'`).
   - `ci-required` still fails if any required job fails, is cancelled, or is skipped when scope required it.
4. **Change-aware selection on plain non-`master` branch pushes**:
   - Updated `scripts/check-workflow-scope.py` (passes `REF`) and `scripts/ci-shadow-plan.mjs` so plain non-`master` branch pushes (`refs/heads/*` except `master`) use `selective` mode + `related` node/component tests and skip `backend`/`workflow-tooling` when not impacted.
   - `full` mode stays enforced on `workflow_dispatch full=true`, `refs/heads/master`, `fullFallbackPaths`, unknown paths, deletes/renames.
   - Proven in `scripts/test_workflow_scope.py` (branch push selective + hidden SQL/config negative tests) and `scripts/ci-shadow-plan.test.mjs`.
   - Note: an actual small-change push branch branched off `perf/tests-jest-oxc` cannot demonstrate selective skipping against `origin/master` because the branch diff vs `origin/master` includes `.github/workflows/ci.yml` (`fullFallbackPaths`).
5. **pgTAP `hither.core_operation_v2` trigger coverage check**:
   - Prior coverage checked `bump_core_itinerary_version()` via stub `core_itinerary_state` returning `{}` in `supabase/tests/member_location_sync.mjs` and checked `nullif(current_setting('hither.core_operation_v2', true), '') is null` in `core_operation_outbox_durable.test.sql`.
   - **Added explicit trigger-ON assertion** in `supabase/tests/security_group_command_import_arrival.test.sql` (immediately before the 998-row seed) asserting `core_entity_versions` exists with `entity_version >= 1` and real recomputed `state::text like '%Pool%'`. Verified passing on CI (`53282126799`, `53282774391`, `53283074936`, `53283320798`, `53283704239`, `53283929870`).

## All Deleted Experiment Branches & SHAs

| Branch | SHA | Disposition |
|---|---|---|
| `perf/ci-v5-pgtap-fast` | `b45d4717a47a1ad3f05e9737fb2e2c5355e91c88` | Superseded by R5 mandate (local only) |
| `perf/ci-v6-verify-parallel` | `dac9c5c75f472e750bf359d3efe23d00f7f67158` | Superseded by R5 mandate (local only) |
| `perf/ci-va-no-cli` | `15d8f252feeec1334e6d483c0ca990df766c47a8` | Loser (`29–31s` container pull + missing `storage.buckets`) |
| `perf/ci-vb-pgtap-matrix` | `d61ce4d8e60cbf73858c92e4e98c27b7a02c641c` | Partial winner (4-shard only saved `5s` over 1-job `6s` pgTAP) |
| `perf/ci-vc-change-aware` | `32c3bd063a4fe6c604c7c55f27a516b4562477d5` | Winner folded into R6–R7 |
| `perf/ci-vd-combined` | `38bfab1dd23185189f74b9bc9ea680187984c5dd` | Container-pull loser; 2× ESLint & split `travelModeClassifier` folded |
| `perf/ci-v6a-2backend-12shards` | `414afdf278cfb444d98f3f3487be2702e91cdc3a` | Loser (12 shards slower than 14/15) |
| `perf/ci-v6b-14shards-lean` | `a48bb005d8ea1d9963e174dfe5bed90970c42c5a` | R6 winner, folded into R7 |
| `perf/ci-v7a-skip-tools-rebalance` | `d1a01ee0d85dc08970e11d612fae370537f86d09` | R7 loser |
| `perf/ci-v7b-15shards-singlebg` | `9838765654ac3ee5193370e9f629778614ecd9e1` | R7 winner, folded into `perf/tests-jest-oxc` |
| `perf/ci-image-builder` | `7dc89a309d39d0904e7cc09c9e09b2358c4196b9` | Built `ghcr.io/yupoer/hither-ci-runner:node22-bun144` for R8 test |
| `perf/ci-v8b-ghcr-image` | `c69596bc4c12f37eb974f25b975a112e491ab538` | R8 loser (`31–37s` cold GHCR pull vs `10–14s` `bun install`) |
| `perf/ci-v8c-8fat-w2` | `e6da10f573e27cab5ad611be20d047b64ce56cb8` | R8 loser (`51–52s` step / `69s` job vs `15w1`) |
| `perf/ci-v8a-split-lean` | `c59e14863f9d6e48f32426f79684e91d597b9fcc` | R8–R10 winner, fast-forward merged into `perf/tests-jest-oxc` |

## Remaining Bottlenecks & Notes

- **GitHub Free 2-vCPU + ~20 concurrent job cap**: `workflow_dispatch` scheduling jitter alone varied `10–27s`, and each cold `ubuntu-latest` shard spends `10–17s` in setup + `25–52s` running tests (`headlessTokyoTripScenario.test.ts` is one monolithic `it(...)`).
- **Paid runner reference (not enabled)**: exact monthly cost unknown without monthly minutes; rough rate reference Blacksmith 4-vCPU ~$0.008/min, GitHub 4-core Linux ~$0.016/min.
- **No PR, no `master` edits, no force push, no `git reset --hard`, no `git clean`, no paid/self-hosted runners.**
