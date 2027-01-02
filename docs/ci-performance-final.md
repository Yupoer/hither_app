# Hither CI Performance Final Summary

- **Winning branch**: `perf/tests-jest-oxc`
- **Verified final code/CI SHA**: `ca50348a0940216e11e99965326f38e56088438b`
- **Experiment base SHA**: `94c4c2a870f83b0e7220a8e3e48b8beeb3b4a334` (`origin/master`)
- **Experiment runner script**: `scripts/ci-experiment.ts` (`bun scripts/ci-experiment.ts --runs 3 --no-cache`)
- **Lessons log**: `docs/ci-performance.md`
- **Round cap**: 10 rounds total (all 10 rounds completed and stopped).
- **Target (<60s p50 zero-cache full CI trigger → `ci-required`)**: **NO** (`74.0s` p50 zero-cache, `66.0s` warm on free `ubuntu-latest` runners with 20 concurrent job cap; exact floor breakdown and the change that would break 60s are below).
  - **Final p50 zero-cache full CI (3/3 PASS)**: **`74.0s`** (min **`71.0s`**, max **`80.0s`**) — down from **230.0s** initial Oxc / **229s** Babel baseline (**3.11× faster, -67.8%**), and down from **112.0s** (`89995fd7`) / **90.0s** (`b76ac59a`) (**-33.9% vs `89995fd7`**).
  - **Final warm full CI**: **`66.0s`** (`53290432911`, `ca50348a`) — down from **230.0s** (**3.48× faster, -71.3%**).
  - **`backend` (PGlite + `@electric-sql/pglite-pgtap` + native Ubuntu PG 18, zero Docker/CLI/`apt-get`)**: **`39.0–40.0s`** (`20–24s` step: 58/59 pgTAP files in `13.68s`, `extract pgtap=0s`, 1-shot 143 migrations `1–5s`, `dblink=0s`, `concurrency=1–5s`) — down from **`172.0s`** baseline (**4.3× faster**).
  - **`formal-meta` (full TLA+ replay + `test:meta` + parallel 14-shard partition proof)**: **`35.0s`** zero-cache / **`38.0s`** warm.
  - **`mobile-checks` (Oxc component tests + runtime/Expo/HTTPS checks)**: **`35.0s`** zero-cache (`12s` component step) / **`35.0s`** warm (`11s` run) — vs **`48.0s`** GH Babel component step alone.
  - **`fast-gate` (TS7 + Oxlint type-aware + 2× slim ESLint + contracts)**: **`44.0s`** zero-cache / **`42.0s`** warm (`11s` run) — down from **`117.0s`** baseline.
  - **`workflow-tooling`**: **`31.0s`** zero-cache / **`26.0s`** warm.
  - **`scope`**: **`5.0–8.0s`** (runs at `t=0` in parallel — removed from critical path).
  - **`ci-required` aggregator**: **`2.0s`** (`0.0s` setup, `0.0–1.0s` run, zero checkout — down from `11.0s`).

## Final Verified Runs (`ca50348a0940216e11e99965326f38e56088438b` on `perf/tests-jest-oxc`)

| Mode | Run ID | Result | Wall (trigger → `ci-required`) | Critical Job (wait / setup / run = total) | Slowest Step | Notes |
|---|---|---|---:|---|---|---|
| **Zero-cache #1 (median)** (`full=true, no_cache=true`) | [53289923464](https://github.com/Yupoer/hither_app/actions/runs/53289923464) | `success` | **74.0s** | `node-tests (13)` (2.0s / 16.0s / 41.0s = **60.0s**) | `node-tests (12)`: `Node tests shard 12/14` (46.0s) | `node-tests (11)` waited `22s` (`22+46=68s`); logs prove **496 suites / 4,519 tests / 296 scenario cases**, **14/104 components**, **59 files / 1,076 pgTAP assertions**, full TLA+. |
| **Zero-cache #2** (`full=true, no_cache=true`) | [53290076589](https://github.com/Yupoer/hither_app/actions/runs/53290076589) | `success` | **80.0s** | `node-tests (13)` (2.0s / 10.0s / 47.0s = **59.0s**) | `node-tests (13)`: `Node tests shard 13/14` (47.0s) | 20/20 jobs passed; runner scheduling spread +19s. |
| **Zero-cache #3 (min)** (`full=true, no_cache=true`) | [53290244790](https://github.com/Yupoer/hither_app/actions/runs/53290244790) | `success` | **71.0s** | `node-tests (13)` (1.0s / 13.0s / 46.0s = **62.0s**) | `node-tests (13)`: `Node tests shard 13/14` (46.0s) | All 20 concurrent jobs started with `wait = 1–2s`. |
| **Zero-cache p50 (3 runs)** | `53289923464`, `53290076589`, `53290244790` | **3/3 `success`** | **74.0s** (71.0–80.0s) | `node-tests (13)` (60.0s) | `Node tests shard 12–13/14` (46–47s) | Verified zero-cache p50. |
| **Warm full** (`full=true, no_cache=false`) | [53290432911](https://github.com/Yupoer/hither_app/actions/runs/53290432911) | `success` | **66.0s** | `node-tests (4)` (1.0s / 12.0s / 43.0s = **59.0s**) | `node-tests (13)`: `Node tests shard 13/14` (45.0s) | All 20 jobs `wait = 1–2s`; `fast-gate` run `11s`, `mobile-checks` run `11s`, `backend` `39s`, `ci-required` `2s`. |
| **Branch push** (`push`) | [53289507630](https://github.com/Yupoer/hither_app/actions/runs/53289507630) | `success` | **87.0s** | *(ran while duplicate `v12a` push was cancelling)* | — | Verified push event on `ca50348a`. |

## Critical Path (`53289923464` median zero-cache, `74.0s` & `53290244790` uncontended `71.0s`)

```
t=0s  workflow_dispatch trigger
  ├── [~2–6s]  GitHub workflow dispatch → job creation + runner provisioning (1–2s typical; up to 22s tail when 20 jobs start at t=0)
  ├── [10–16s] node-tests checkout (3s) + setup-mobile (cold bun install + setup-bun + patch-package = 7–13s)
  ├── [41–46s] Critical shard Jest execution (node-tests (12)/(13), --jest-max-workers 1, +0.3s --verify-shard)
  │     (All other jobs finish earlier in parallel: scope 8s, workflow-tooling 31s, formal-meta 35s w/ TLA+, mobile-checks 35s, backend 40s, fast-gate 44s)
  └── [2–4s]   ci-required (inline Python check, zero checkout) → total 71.0s–80.0s (p50 = 74.0s; warm = 66.0s)
```

## Slow-Test Root Cause & Before/After Times

1. **Headless IPC triple-JSON serialization + serial device operations (`apps/mobile/test/headless/{world,actor,tokyo-trip,sqlite}.cjs`)**:
   - **Root causes**:
     - `actor.cjs` and `world.cjs` ran `JSON.parse(JSON.stringify(message))` on every `worker_threads` IPC hop across thousands of ticks/observations. Replaced actor send with direct `postMessage` (falling back to JSON clone only on non-cloneable React events) and host receive with a fast recursive `toRealm()` helper that restores Jest VM-realm `Array`/`Object` prototypes without stringify/parse.
     - `tokyo-trip.cjs` called 3 serial `device.observe()` RPCs inside `capture()` even when `!output && !verify`, and ran initial 3-device boots, overnight dispose/reboot, `enterRestored()`, and `world.advance()` serially. Skipped unused captures and parallelized device boots, disposes, observations, and `world.advance()`.
     - `sqlite.cjs` left default fsync/journal mode enabled on disposable temporary headless SQLite databases; added `PRAGMA synchronous = OFF; PRAGMA journal_mode = MEMORY;`.
   - **Before / After (GitHub CI, `--jest-max-workers 1`, zero-cache)**:
     - `headlessTokyoTripScenario.test.ts`: **`39.87s → 19.591s`** (**-50.9%**; local `54.4s → 28.61s`, `127/127` checks).
     - `headlessTeamSwitchLifecycle.test.ts`: **`31.58s → 24.277s`** (**-23.1%**).
     - `headlessHarnessContract.test.ts`: **`23.64s → 14.467s`** (**-38.8%**).
     - `headlessNotificationJourneyScenario.test.ts`: **`22.69s → 15.700s`** (**-30.8%**).
     - `headlessStoreScenario.test.ts`: **`19.38s → 15.325s`** (**-20.9%**).
     - `headlessJourneyEntriesScenario.test.ts`: **`19.16s → 11.395s`** (**-40.5%**).
     - `headlessLocationSyncScenario.part2.test.ts`: **`19.03s → 12.878s`** (**-32.3%**).
     - `headlessScenario.part2.test.ts`: **`14.50s → 8.545s`** (**-41.1%**).
     - `node-tests` shard 1 (`TokyoTrip` shard) Jest `Time:`: **`48s → 23.525s`**.
2. **Backend Supabase CLI / Docker startup (`172s → 39–40s`)**:
   - **Root cause**: `supabase start` pulled/booted Docker containers (`90s`) and `security_group_command_import_arrival.test.sql` ran 998 O(N²) trigger rebuilds (`30.7s`).
   - **Fix**: Ran 58/59 single-session pgTAP files in-process via `@electric-sql/pglite@0.5.8` + `@electric-sql/pglite-pgtap@0.1.4` (`13.68s` total for 143 migrations + 1,048 assertions, zero Docker/CLI). Extracted pure-SQL `pgtap` extension directly from `@electric-sql/pglite-pgtap/dist/pgtap.tar.gz` into native Ubuntu PG 18 (`0s`, eliminating 27s `apt-get`), applied all 143 migrations in 1-shot `psql` (`1–5s`), ran `daily_accommodations_expiry_leader.test.sql` (`0s`, 28 assertions, with `not ok`/`ok 28` guard) + 2 concurrency `.mjs` tests (`1–5s`), in parallel with Deno + PGlite `.mjs` tests.
3. **ESLint `react-hooks/config` (`fast-gate`: `117s → 42–44s`) & Babel (`mobile-checks` component tests: `48s → 12–17s`)**:
   - Removed unused React Compiler ESLint rules (`react-hooks/config`, `react-hooks/gating`, which accounted for 90.6% of ESLint CPU) while keeping Oxlint + slim ESLint + TS7 parallel; replaced Babel with `oxc-transform` + SWC CJS/hoist + Babel Flow fallback.

## Test Counts, Where `4,520` Came From, and `89995fd7` Dedupe Check

| Suite | Baseline (`94c4c2a8`) | Pre-fix (`89995fd7`) | Final Verified (`ca50348a`, Run `53289923464`) | Proof / Notes |
|---|---:|---:|---:|---|
| **Node tests** | 485 suites, **4,519** tests | 496 suites, 4,520 tests | **496 suites, 4,519 tests** | Exact sum across all 14 shard logs of `53289923464` (`312+394+198+255+316+361+423+272+338+310+267+448+293+332 = 4,519`; suites `34+34+33+35+37+37+39+38+34+37+37+34+33+34 = 496`). Also verified `4,519` on `v11b` Run `53287188201`. |
| **Headless scenarios** | 63/63 families | 296/296 cases | **296/296 cases across 63/63 families** | Verified in-shard (`--verify-shard`) + deterministic 14-shard partition in `formal-meta`. |
| **Component tests** | 14 suites, **104** tests | 14 suites, 104 tests | **14 suites, 104/104 tests** | Verified in `mobile-checks` log of `53289923464`. |
| **pgTAP** | 59 files, **1,076** assertions | 59 files, 1,076 assertions | **59 files, 1,076 assertions** | Verified in `backend` log of `53289923464`: `PGlite pgTAP: 58 passed, 1 skipped (dblink), 0 failed, 1048 TAP assertions` + native PG 18 `daily_accommodations_expiry_leader.test.sql`: `1..28` / `ok 28` = **59 files / 1,076 assertions** (includes explicit trigger-ON assertion in `security_group_command_import_arrival.test.sql`). |
| **Formal (TLA+)** | Full | Full | **Full** | Verified in `formal-meta` log of `53289923464`: `Source replay and scratch mutation passed. Coverage: reviewed-integrated-source.` |

- **Where `4,520` came from**: When `apps/mobile/src/__tests__/headlessScenario.test.ts` was split into 2 files in Round 8 (`2708de48`), the standalone `describe('headless mixed platform scenario', ...)` block (`publishes iOS GPS into an Android peer hook with independent app storage`, which intentionally runs once for mixed iOS+Android) lost its closing `});` separation from `describe.each(['ios', 'android'])`, so it executed **2× instead of 1×** (`35 → 36`, raising total Node tests from `4,519 → 4,520`). Fixed in `e129704a` (folded into `ca50348a`), restoring exact parity **`4,519`**.
- **Dedupe commit `89995fd7` (`112s`) vs `b76ac59a` (`90s`)**: `git show 89995fd7` confirms it only deleted 76 duplicated lines (2 duplicate `it.each` blocks = 8 duplicate test runs that already existed in `headlessJourneyEntriesScenario.test.ts`) and updated `shard-timings.json` (`18.940 → 6.500`). The `90s → 112s` difference was single-run GitHub runner scheduling jitter (`ci-required` wait alone was `13s` on `53283704239`). Final 3-run p50 built on top of `89995fd7` is **`74.0s`** (`71–80s`), decisively faster than `90s` — so `89995fd7` did **not** cause a slowdown and was **not** reverted (reverting it would also re-introduce 8 duplicate tests).

## Rounds 1–10 Summary & Failures

| Round | Focus / Variants | Best / Result | Key Outcome & Failures |
|---|---|---|---|
| **Baseline** | `perf/tests-jest-oxc` (Oxc components only) | `230.0s` (Babel `229s`) | `backend` 172s, `fast-gate` 117s, `node-tests` 76–101s (4 shards) |
| **Round 1** | `v1` slim Docker Supabase, `v2` CLI v3 native | `v1` 141s backend (FAIL D6 flake); `v2` CLI v3 fast (FAIL `gen types`/`loader.cjs`) | Dropped Docker Supabase v2; adopted parallel PGlite, slim ESLint `fast-gate` (37–42s), CLI v3 native |
| **Round 2** | `v3` 8 Oxc shards | 37–63s shards (FAIL 3 contract bugs) | Fixed `storage.buckets`, `check-release-ci`, `headlessLoaderContract` |
| **Round 3** | `v4` 10 shards | 40–59s shards (FAIL step bg kill / `otaUpdates` / `supabaseWiring`) | Fixed step boundaries & CJS/ESM interop |
| **Round 4** | `v4` 12 shards | 12/12 shards PASS (39–64s), `supabase start` 16s | Fixed `gen-database-types` single-line JSON; folded to `perf/tests-jest-oxc` |
| **Round 5** | `va` no-CLI container (136s FAIL), `vb` 4-shard pgTAP (102s FAIL), `vc` change-aware (110s FAIL), `vd` combined (86s FAIL) | All FAIL / OVER | **Dropped container-pull family** (`29–31s` pull); kept change-aware + split `travelModeClassifier` |
| **Round 6** | `v6a` 2-backend 12 shards (178s), `v6b` 14 shards lean (108s) | `108.0s` PASS | 14 shards beat 12 shards; dropped 2-backend split |
| **Round 7** | `v7a` `CI_SKIP_TOOLS` 14 shards (107s), `v7b` 15 shards + single bg backend (180s queued) | `107.0s` PASS | Folded `CI_SKIP_TOOLS` + single bg backend + 15 shards |
| **Round 8** | `v8a` split >20s + zero-checkout `ci-required` (`90s` / `101s` / `112s`), `v8b` GHCR image (`89s` FAIL, `31–37s` pull), `v8c` 8 fat shards × 2w (`110s` FAIL) | **`90.0s`** best single (`112s` on `89995fd7`, `87s` warm) | **Dropped GHCR runner image & 8×2w fat shards**; kept splits, 2s `ci-required`, `installed-cache: false` on shards |
| **Round 9** | `v11a` `bun test` (17s FAIL/cancelled), `v11b` headless root-cause speedup (`99s` push PASS, `TokyoTrip` -51%, `4519` fix), `v11c` 4 fat domain jobs (`>187s` cancelled), `v11d` PGlite pgTAP + native PG 18 (`backend` **44s** PASS) | Winners: **`v11b` + `v11d`** | **Dropped `bun test` family** (64% need Jest) and **4 fat domain jobs family** (>3 min single node job) |
| **Round 10** | Combined `v11b` + `v11d` (1-shot PG + zero-`apt-get` `pgtap.tar.gz`) + `t=0` parallel launch: tried `13×2w` (`461c1e86`: p50 `69s` cold / `63s` warm, **FAIL 1/3** due to `worker_threads` deadline contention) → finalized `14×1w` (`ca50348a`) | **p50 `74.0s` (3/3 PASS)**, min **`71.0s`**, warm **`66.0s`** | **Dropped `--jest-max-workers 2`**; folded `ca50348a` into `perf/tests-jest-oxc` and verified 3/3 zero-cache + warm + push |

## Why Zero-Cache p50 Is Still Over 60s (`74.0s`) — Exact Floor Breakdown & What Breaks 60s

Every non-Node job is now **far below 60s** zero-cache (`scope` 8s, `workflow-tooling` 31s, `formal-meta` w/ TLA+ 35s, `mobile-checks` 35s, `backend` 40s, `fast-gate` 44s, `ci-required` 2s). The remaining **`+14.0s` gap (`74.0s` vs `60.0s`)** sits entirely in `node-tests` on free `ubuntu-latest` runners:

| Floor Component | Measured (`ca50348a` zero-cache) | Notes |
|---|---:|---|
| Workflow dispatch + runner queue (`wait`) | **`6–8s`** median (up to `22s` tail shard) | 20 simultaneous jobs at `t=0` hit GitHub Free's 20-job concurrency cap; any 1 job starting `10–22s` late extends wall time. |
| Cold `checkout` + `setup-mobile` | **`10–16s`** (`12–13s` typical) | `actions/checkout` (3s) + `setup-bun` (1–2s) + `bun install --frozen-lockfile` + Skia/patch-package (6–10s). |
| Slowest `node-tests` shard (`14 × 1w`) | **`41–46s`** (ideal perfect-balance floor `~35s`) | Total Node suite execution across 496 files + 14 Jest boots is `~490 CPU-s` (`490 / 14 = 35s` mathematical floor with `--maxWorkers=1`; actual `41–46s` due to unmeasured timings on the 459 files outside `shard-timings.json`). Running `--maxWorkers=2` failed 2/3 runs on free runners due to headless `worker_threads` deadline starvation. |
| `ci-required` aggregator | **`2s`** | Zero checkout, inline Python. |
| **Total p50 Floor (free `ubuntu-latest`)** | **`71–74s` zero-cache (`66s` warm)** | Even with perfect 496-file shard balancing (`-6s`), free-runner scheduling jitter + cold install + `35s` shard floor yields `~60–65s` p50. |

**Exact change that would break `<60s` p50 zero-cache reliably (zero dropped tests/timeouts)**:
1. **Infrastructure option (single change, zero flake risk)**: Move `node-tests` to **4–8 vCPU paid/dedicated runners** (e.g., Blacksmith 4-vCPU `~$0.008/min` or GitHub 4-core Linux `~$0.016/min`, concurrency > 20). Cold `bun install` drops `12s → ~5s`, Jest + headless `worker_threads` drops `41–46s → ~22–26s` (and safely supports `--maxWorkers=2` without deadline starvation), bringing zero-cache p50 to **`~35–42s`**.
2. **Code-architecture option (staying on free runners)**: **Eliminate per-`it()` `worker_threads` + React app boot overhead in the headless harness** (currently `~339s` of the `~450s` total Node CPU time is spent spawning fresh `worker_threads` + SQLite + full React trees per test case across ~25 headless suites). Reusing a warm worker pool across `it()` cases with deterministic state reset—combined with recording timings for all 496 files in `shard-timings.json`—would cut total Node CPU time from `~450s` to `~180–220s`, dropping `14 × 1w` shard runtime from `41–46s` to **`~18–22s`** and total free-runner zero-cache p50 to **`~45–52s`**.

## All Deleted Experiment Branches & SHAs

| Branch | SHA | Round / Disposition |
|---|---|---|
| `perf/ci-v5-pgtap-fast` | `b45d4717a47a1ad3f05e9737fb2e2c5355e91c88` | Pre-R5 (local only, superseded) |
| `perf/ci-v6-verify-parallel` | `dac9c5c75f472e750bf359d3efe23d00f7f67158` | Pre-R5 (local only, superseded) |
| `perf/ci-va-no-cli` | `15d8f252feeec1334e6d483c0ca990df766c47a8` | R5 loser (`29–31s` container pull + missing `storage.buckets`) |
| `perf/ci-vb-pgtap-matrix` | `d61ce4d8e60cbf73858c92e4e98c27b7a02c641c` | R5 partial winner (superseded by single-job PGlite pgTAP) |
| `perf/ci-vc-change-aware` | `32c3bd063a4fe6c604c7c55f27a516b4562477d5` | R5 winner folded into R6–R7 |
| `perf/ci-vd-combined` | `38bfab1dd23185189f74b9bc9ea680187984c5dd` | R5 container-pull loser; 2× ESLint & `travelModeClassifier` split folded |
| `perf/ci-v6a-2backend-12shards` | `414afdf278cfb444d98f3f3487be2702e91cdc3a` | R6 loser |
| `perf/ci-v6b-14shards-lean` | `a48bb005d8ea1d9963e174dfe5bed90970c42c5a` | R6 winner folded into R7 |
| `perf/ci-v7a-skip-tools-rebalance` | `d1a01ee0d85dc08970e11d612fae370537f86d09` | R7 loser |
| `perf/ci-v7b-15shards-singlebg` | `9838765654ac3ee5193370e9f629778614ecd9e1` | R7 winner folded into `perf/tests-jest-oxc` |
| `perf/ci-image-builder` | `7dc89a309d39d0904e7cc09c9e09b2358c4196b9` | Built `ghcr.io/yupoer/hither-ci-runner:node22-bun144` for R8 test |
| `perf/ci-v8b-ghcr-image` | `c69596bc4c12f37eb974f25b975a112e491ab538` | R8 loser (`31–37s` cold GHCR pull) |
| `perf/ci-v8c-8fat-w2` | `e6da10f573e27cab5ad611be20d047b64ce56cb8` | R8 loser (`8 × 2w` slower than sharding) |
| `perf/ci-v8a-split-lean` | `c59e14863f9d6e48f32426f79684e91d597b9fcc` | R8 winner fast-forward merged into `perf/tests-jest-oxc` |
| `perf/ci-v11a-bun-test` | `2394c094bf6fcb207a118cecff78acfbf21d5e56` | R9 loser (`bun test` runner incompatible with 64% Jest suites) |
| `perf/ci-v11b-headless-fast` | `172ae7a62986c8562830c3d71e1cf1e4723fec85` | R9 winner (headless speedup + `4519` fix), folded into `perf/tests-jest-oxc` |
| `perf/ci-v11c-fat-domain-jobs` | `1609237b11c629764284682869c11756cffb89e3` | R9 loser (single fat `node` job >187s) |
| `perf/ci-v11d-backend-pglite` | `693e9fb0b6ca217fe36125da410c88e68b02afb2` | R9 winner (PGlite pgTAP + native PG 18), folded into `perf/tests-jest-oxc` |
| `perf/ci-v12a-sub60` | `ca50348a0940216e11e99965326f38e56088438b` | R10 final combined winner (fast-forward merged into `perf/tests-jest-oxc`; earlier `13×2w` commits `5ecb37d7`, `461c1e86` preserved in history) |

## Hard-Rule Compliance
- No test or assertion dropped (`4,519` Node, `104` components, `59` pgTAP files / `1,076` assertions, full TLA+ proven on GitHub logs of `53289923464`).
- No retries or wider timeouts.
- No `master` changes or pushes; no PRs; no force push; no paid or self-hosted runners; no `git reset --hard` or `git clean`; no manual `ci-required` or `ci-local-attestation`.
