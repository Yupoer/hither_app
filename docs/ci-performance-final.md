# Hither CI Performance Final Summary

- **Winning branch**: `perf/tests-jest-oxc`
- **Verified code/CI SHA**: `e7812c357c718796459e03f1877f5f19b218d643`
- **Experiment base SHA**: `94c4c2a870f83b0e7220a8e3e48b8beeb3b4a334` (`origin/master`)
- **Experiment runner script**: `scripts/ci-experiment.ts` (`bun scripts/ci-experiment.ts`)
- **Ongoing lessons log**: `docs/ci-performance.md`
- **Target (<60s full CI cold / zero cache)**: **NO** (honestly exhausted on free 2-vCPU / ~20-concurrent-job `ubuntu-latest` runners).
  - Full **zero-cache** CI (trigger → `ci-required`): **99.0s** (down from **230.0s** initial Oxc run / **229s** Babel baseline — **2.32× faster**)
  - Full **100% warm cache** CI (trigger → `ci-required`): **105.0s** (run `53280746455`, *all* caches hit; note `node_modules` tarball restore was slower than cold `bun install`), **99.0s** (run `53280494757`, ESLint/Jest/Deno/PGlite warm + cold `bun install`)
  - Component tests (`mobile-checks`): **17.982s cold** / **5.335s warm** (vs **73.48s** local cold / **48.0s** GH cold Babel baseline — **13.5× faster warm**)
  - `backend` (all SQL/Deno/PGlite/pgTAP/concurrency in 1 job): **55.0s cold** (`pgTAP` 59 files / 1,076 assertions in **4 wallclock secs**, down from **172.0s → 100.0s → 55.0s** — **3.1× faster**)
  - `fast-gate` (TS7 + Oxlint type-aware + 2× slim ESLint): **46.0s cold** (**23.0s** step) / **29.0s warm** (**9.0s** step!)

## Final Verified Runs on `e7812c357c718796459e03f1877f5f19b218d643`

| Mode | Run ID / URL | Result | Wall (trigger → `ci-required`) | Critical Job (wait / setup / run = total) | Cache Verification |
|---|---|---|---:|---|---|
| **Zero-cache worst case** (`full=true, no_cache=true`) | [53280274275](https://github.com/Yupoer/hither_app/actions/runs/53280274275) | `success` | **99.0s** | `node-tests (2)` (3.0s / 17.0s / 45.0s = **64.0s**) | All project caches bypassed (`installed-cache: false`, `Cache component test transforms` skipped, `Cache ESLint results` skipped, `Cache Deno` skipped, `Cache PGlite` skipped). Note: `oven-sh/setup-bun` internal Bun binary cache (`bun-vyrKTwhw...`) is built into the upstream action. |
| **Warm typical (ESLint/Jest/Deno/PGlite hit)** (`full=true, no_cache=false`) | [53280494757](https://github.com/Yupoer/hither_app/actions/runs/53280494757) | `success` | **99.0s** | `node-tests (8)` (2.0s / 21.0s / 46.0s = **70.0s**) | `jest-components-oxc-v1` hit (**5.435s**), `eslint-slim-v2` hit (**18.3s**), `deno-v2` hit, `pglite-0.5.8` hit; `mobile-installed-v2` miss (seeded). |
| **100% Warm (incl. `mobile-installed-v2` primary hit)** (`full=true, no_cache=false`) | [53280746455](https://github.com/Yupoer/hither_app/actions/runs/53280746455) | `success` | **105.0s** | `node-tests (2)` (2.0s / 18.0s / 49.0s = **69.0s**) | Exact primary key hits on `mobile-installed-v2`, `jest-components-oxc-v1` (**5.335s**), `eslint-slim-v2` (**7.1s** shard 1/2, `fast-gate` step **9.0s**!). |

### Per-Job Breakdown (Zero-Cache Run `53280274275`)

| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |
|---|---|---:|---:|---:|---:|---|
| `scope` | `success` | 2.0s | 4.0s | 0.0s | 5.0s | `actions/checkout` (2.0s) |
| `workflow-tooling` | `success` | 2.0s | 5.0s | 17.0s | 25.0s | Verify workflow tooling (17.0s) |
| `formal-meta` | `success` | 2.0s | 19.0s | 18.0s | 38.0s | Verify location sync model and real source replay (14.0s) |
| `mobile-checks` | `success` | 2.0s | 15.0s | 24.0s | 40.0s | Component tests (`jest-expo`) (19.0s; Jest `17.982s`) |
| `fast-gate` | `success` | 2.0s | 17.0s | 26.0s | 46.0s | Fast gate (23.0s: `gen-oxlintrc` 10.4s, `oxlint` 10.6s, `tsgo` 12.2s, 2× ESLint 22.8s/22.7s) |
| `backend` | `success` | 2.0s | 18.0s | 32.0s | 55.0s | All Supabase SQL regressions (pgTAP) (29.0s: `supabase start` 22s, `gen types` 0s, `pgTAP` 6s / 4s wallclock, `concurrency` 1s; Deno+PGlite in background) |
| `node-tests` (15 shards) | 15/15 `success` | 2.0–17.0s | 10.0–19.0s | 26.0–45.0s | 40.0–64.0s | `node-tests (2)` (`Node tests shard 2/15` 45.0s) |
| `ci-required` | `success` | 2.0s | 8.0s | 1.0s | 11.0s | `actions/checkout` (4.0s) + shard merge (`1.0s`) |
| `record-validated-tree` | `success` | 2.0s | 4.0s | 1.0s | 7.0s | `actions/checkout` (2.0s) |

- **Max concurrent jobs**: **20** (`15 node-tests + 1 backend + fast-gate + formal-meta + mobile-checks + workflow-tooling = 20`), within GitHub's ~20-job plan limit.
- **Parallel start**: 18 of 20 parallel jobs had only `2.0–3.0s` queue wait (`node-tests (1)` 11s, `node-tests (6)` 17s).

## Test Counts (Before → After)

| Suite | Before (Babel / `ts-jest`) | After (`perf/tests-jest-oxc` @ `e7812c35`) | Notes |
|---|---:|---:|---|
| **Component tests** | 14 suites, **104/104** | 14 suites, **104/104** | `17.982s` cold, `5.335s` warm (vs `73.48s` local cold / `48.0s` GH cold) |
| **Node tests** | 485 suites, **4,519/4,519** | 487 suites, **4,519/4,519** | +2 suites only from splitting `travelModeClassifier.test.ts` (1 → 3 files, 43/43 tests unchanged) |
| **Headless scenarios** | 63/63 (critical 52/52) | **63/63** (critical **52/52**) | `accepted=true` |
| **pgTAP** | 59 files, **1,076** assertions (`36s`) | 59 files, **1,076** assertions (**`4s` wallclock**) | Fixed O(N²) trigger overhead on 998-row fixture seed in `security_group_command_import_arrival.test.sql` |

## Where Every Former `verify` Check Moved (No Trailing `verify` Stage)

| Original `verify` Check | New Location | Rationale |
|---|---|---|
| Set up Java / Download TLA / Verify location sync / Upload formal evidence | `formal-meta` (parallel after `scope`) | Independent of `node-tests` |
| Resolve `META_PARENT` + `Test meta (L1 map + L2 anti-fake)` | `formal-meta` (parallel after `scope`) | Independent of `node-tests` |
| `node --test scripts/check-changed-coverage.shards.test.mjs` | `formal-meta` (parallel after `scope`) | Unit test of shard merger; does not need shard outputs |
| `node test/headless/scenario-coverage.test.cjs` | `formal-meta` (parallel after `scope`) | Unit test of scenario evaluator |
| `jest --listTests --json` (`expected-suites.json` artifact) | `formal-meta` (parallel after `scope`) | Avoids `setup-mobile` inside `ci-required` |
| `Related node tests and changed functions ≥85%` (PR-only) | `formal-meta` (conditional on `node_test_mode == 'related'`) | Reuses `formal-meta`'s `setup-mobile` |
| Collect shards + `--merge-shards` + `scenario-coverage.cjs` + `check-ci-evidence.mjs` + upload `hither-ci-evidence` | `ci-required` (thin pure-Node step after `check-ci-required.py`) | Zero `setup-mobile` on `full-plain` (`1–4s` total) |
| `record-validated-tree` gate input | Reads `needs.formal-meta.outputs.meta_covers_whole_map == 'true'` | Direct dependency, no `verify` hop |

## Oxc Coverage & Non-Oxc Steps

- **JS/TS transform + lint steps using Oxc**: **3 / 3 (100%)** (`mobile-checks` component tests, `node-tests` 15 shards + headless loader, `fast-gate` Oxlint type-aware).
- **All active CI `run:` steps** (excluding manual `benchmark-*` and failure-only `open-issue`): **4 / 24 (`16.7%`)** counting conditional `Related node tests`, or **3 / 24 (`12.5%`)** unconditional.
- **Residual non-Oxc tools & why**:
  - `SWC` (`@swc/core`): CJS + `jest.mock()` hoist follow-up after `oxc-transform` (`oxc-transform` emits ESM).
  - `typescript` (`ts.transpileModule` for Node `*.test.ts(x)` with `jest.mock` + `import`): preserves `ts-jest` in-place `require()` order across 126 test files.
  - `babel-jest` fallback: ONLY for `node_modules` Flow files and `node_modules` `const/let` shadowing Jest CJS wrapper params.
  - Slim `ESLint` (2 parallel shards): runs residual `expo/*`, `hither/*`, `import/no-unresolved`, `no-restricted-syntax`, `no-dupe-args`, `react/jsx-uses-*`, `react/no-deprecated` (Oxlint does not ship native equivalents yet). Skipped unused React Compiler rules `react-hooks/config` and `react-hooks/gating`.
  - Non-JS tools: `python3` (`scope`, `ci-required`, workflow tests), `bash` contracts, Java `TLA+`, `bun run test:meta`, `expo install --check` / `expo-doctor`, Playwright/browser recovery check, Deno Edge tests, PGlite WASM SQL, Supabase CLI v3 native Postgres + pgTAP.

## TypeScript 7 (`tsgo`) vs TypeScript 6.0.3 (`tsc`) Side-by-Side

- **TS 6.0.3** (`node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json`, local): `exit=0`, **0 diagnostics**, `25.38s` wall.
- **TS 7.1.2 (`tsgo`)** (`tools/ci/node_modules/typescript/bin/tsc --noEmit -p tsconfig.json`, CI `53280274275` / `53280746455`): `exit=0`, **0 diagnostics**, **`7.1s` warm / `12.2s` cold** (on parallel 2-vCPU runner with Oxlint + 2× ESLint).
- **Missed diagnostics**: **None** (0 vs 0).

## Change-Aware Selection, Full Fallback Inputs & Negative Test

- **Mechanism**: `scripts/ci-shadow-plan.mjs` + `scripts/ci-module-contracts.json` + `scripts/check-workflow-scope.py` decide `mode` (`docs` / `reused` / `selective` / `full`), `expected_jobs`, `node_test_mode`, and `component_test_mode`.
  - `backend` (pgTAP / PGlite / Deno) runs ONLY when `supabase/**`, SQL, or `apps/mobile/src/types/database.types.ts` change, or in `full` mode.
  - `node-tests` and `mobile-checks` component tests use `--findRelatedTests` (+ 12 core smoke suites) on eligible selective PRs.
  - `fast-gate` (TS7 + Oxlint + slim ESLint) always runs on non-reused commits.
- **Inputs forcing a full rerun** (`fullFallbackPaths` in `scripts/ci-module-contracts.json`):
  `.github/workflows/ci.yml`, `.github/actions/`, `.oxlintrc.json`, `apps/mobile/package.json`, `apps/mobile/package-lock.json`, `apps/mobile/babel.config.js`, `apps/mobile/jest.config.js`, `apps/mobile/jest.config.components.js`, `apps/mobile/jest.transformer.oxc.js`, `apps/mobile/tsconfig.json`, `scripts/check-ci-required.py`, `scripts/check-workflow-scope.py`, `scripts/ci-module-contracts.json`, `scripts/ci-shadow-plan.mjs`, `scripts/find-validated-tree.py`, `scripts/install-mobile-dependencies.sh`, `tools/ci/`.
  Also `workflow_dispatch full=true`, pushes to `master`, deletes/renames on PRs, and any unknown/unclassifiable path force `full`.
- **Hidden-change negative test** (in `scripts/test_workflow_scope.py`, passing):
  1. Docs commit hiding `supabase/migrations/20270102000000_hidden.sql` → `product=true`, `expected_jobs.backend=true`.
  2. Docs commit hiding `apps/mobile/jest.transformer.oxc.js` → `mode=full`, all jobs `true`.
- **Typical small-change measurement**:
  - `jest --findRelatedTests src/utils/travelModeClassifier.ts` locally: **11 related suites** (+ 12 core smoke = **23 / 487 suites**, `4.7%`, discovery **1.41s**).
  - Estimated selective PR wall (no PR opened per constraints): `scope` (5s) + `formal-meta` w/ related node tests (~25–30s) + `fast-gate` (~29s warm / 46s cold) + `mobile-checks` related (~25s warm) + `ci-required` (5s) ≈ **~35–45s warm / ~55–60s cold** (`backend` and `workflow-tooling` skipped).

## Experiment Rounds Summary

| Round | Variants | Winner | Best Wall (zero-cache) | Key Finding |
|---|---|---|---:|---|
| R1–R4 | `perf/tests-jest-swc`, `perf/tests-jest-oxc`, `perf/tests-vitest-native`, `perf/tests-hermes-test`, `perf/ci-v1..v4` | `perf/tests-jest-oxc` (`dac9c5c7`) | **164.0s** (`53276243426`) | Oxc won component tests (`17s` cold vs `48s` Babel); Supabase CLI v3 native started in `16s`; `security_group_command_import_arrival.test.sql` found at `31.7s` of `36s` pgTAP |
| R5 | `v-a` (no CLI / `supabase/postgres`), `v-b` (4-shard CLI pgTAP matrix), `v-c` (1-job CLI + change-aware), `v-d` (combined + 2× ESLint + split `travelModeClassifier`) | `v-c` + `v-d`'s 2× ESLint & split `travelModeClassifier` | **86.0s** (`53278758536`, `node-tests` skipped bug) | 998-row seed fix cut pgTAP **36s → 6s** (1,076/1,076); `supabase/postgres` service container pull (`29–31s`) was ~2× slower than CLI v3 native (`17s`) and lacked `storage.buckets`; 2× ESLint beat 1× (`19.0s` vs `26.5s`) |
| R6 | `v6a` (12 shards + 2-job backend), `v6b` (14 shards + drop `setup-node` in `scope` + 3× ESLint) | `v6b` (`a48bb005`, 14 shards + lean `scope`) | **108.0s** (`53279237197`) | Fixed `node-tests` `if:` bug (all green); 3× ESLint (`23.9s`) was *slower* than 2× ESLint (`19.0s`) on 2-vCPU; extracted real Oxc timings (`headlessMapScenario` 41.8s) |
| R7 | `v7a` (`CI_SKIP_TOOLS=1`, 14 shards, 2× ESLint, 2-job backend), `v7b` (15 shards + 1-job backend w/ Deno+PGlite bg) | `v7b` (`98387656`) | **107.0s** (`53279787767`) / `v7b` uncontended **99.0s** (`53280274275`) | `v7b` keeps exact **20 concurrent jobs** (`15 + 1 + 4`); single-job bg `backend` finished in **46–55s** |
| Final | `perf/tests-jest-oxc` (`e7812c35`) | — | **99.0s** cold / **99.0s** warm-1 / **105.0s** warm-2 | 100% green across all checks & tests |

## Deleted Experiment Branches & SHAs

| Branch | SHA | Disposition |
|---|---|---|
| `perf/ci-v5-pgtap-fast` | `b45d4717a47a1ad3f05e9737fb2e2c5355e91c88` | Superseded by R5 mandate (local only) |
| `perf/ci-v6-verify-parallel` | `dac9c5c75f472e750bf359d3efe23d00f7f67158` | Superseded by R5 mandate (local only) |
| `perf/ci-va-no-cli` | `15d8f252feeec1334e6d483c0ca990df766c47a8` | Loser (`29s` container pull + missing `storage.buckets`) |
| `perf/ci-vb-pgtap-matrix` | `d61ce4d8e60cbf73858c92e4e98c27b7a02c641c` | Partial winner (4-shard only saved `5s` over 1-job `6s` pgTAP) |
| `perf/ci-vc-change-aware` | `32c3bd063a4fe6c604c7c55f27a516b4562477d5` | Winner folded into R6–R7 |
| `perf/ci-vd-combined` | `38bfab1dd23185189f74b9bc9ea680187984c5dd` | Container-pull loser; 2× ESLint & split `travelModeClassifier` folded |
| `perf/ci-v6a-2backend-12shards` | `414afdf278cfb444d98f3f3487be2702e91cdc3a` | Loser (12 shards slower than 14/15) |
| `perf/ci-v6b-14shards-lean` | `a48bb005d8ea1d9963e174dfe5bed90970c42c5a` | R6 winner, folded into R7 |
| `perf/ci-v7a-skip-tools-rebalance` | `d1a01ee0d85dc08970e11d612fae370537f86d09` | R7 loser (14 shards + 2 backend jobs) |
| `perf/ci-v7b-15shards-singlebg` | `9838765654ac3ee5193370e9f629778614ecd9e1` | R7 winner, fast-forward merged into `perf/tests-jest-oxc` |

## Remaining Bottlenecks & Paid Runner Estimate

1. **GitHub Free 2-vCPU runner + ~20 concurrent job cap**:
   - Sum of all 15 `node-tests` shard execution steps is **~470–500s**. Across 15 shards + **10–19s** cold `setup-mobile` + **5s** `scope` + **11s** `ci-required` + **2–17s** queue wait, the **hard physical floor** on `ubuntu-latest` is **~68–80s** runtime (**~99s** trigger→`ci-required`).
2. **Slowest single test files** (single Jest worker per shard to avoid headless actor starvation):
   - `headlessMapScenario.test.ts` (`37.5s`) — referenced in `acceptance-map.json`, `functional-scenarios.json`, `operations-map.cjs`
   - `headlessTokyoTripScenario.test.ts` (`30.1s`), `headlessLocationSyncScenario.test.ts` (`29.1s`), `headlessTeamSwitchLifecycle.test.ts` (`26.6s`)
3. **`mobile-installed-v2` cache restore overhead**:
   - Restoring the `node_modules` tarball took **12–21s** vs **7–11s** for cold `bun install` on `ubuntu-latest`. Disabling `installed-cache` on `node-tests` (while keeping `eslint`, `jest-components`, `deno`, `pglite` caches) is an easy follow-up win (~5–10s warmer).
4. **Paid runner cost estimate (not enabled, for reference only)**:
   - GitHub Larger Runners (4-core Linux) or Blacksmith / Depot (4–8 vCPU): **exact monthly cost unknown** without the repo's monthly CI minute volume and org billing tier (Blacksmith typically bills ~$0.004/min per 2-vCPU or ~$0.008/min per 4-vCPU; GitHub 4-core Linux bills ~$0.016/min — on e.g. 500 full runs/month at ~15 runner-min/run ≈ 7,500 min/month, rough order of magnitude would be ~$60–120/mo). Not tested or enabled per constraints.
5. **Local `ci:local` attestation**: Not run (Docker Desktop not running locally; Windows Bun 1.4.2 differs from CI Bun 1.4.4).
