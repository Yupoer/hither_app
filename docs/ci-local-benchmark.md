# Local CI Benchmark on Windows Host (`hither_app`)

Benchmark conducted on branch `Yupoer/ci-speedup` after completing Step A (fast gate), Step B (4-shard rebalance + PR related tests), and Step C (Supabase `Database` types + ESLint ratchet). No GitHub Actions workflows were deleted or disabled; `master` CI success continues to gate `cd-ios-auto-ota.yml` and TestFlight releases.

## 1. Host Environment & Baseline

- **Host**: Microsoft Windows 11 (`NT 10.0.26300`), Intel Core Ultra 5 225U (12 cores / 14 threads), 15.5 GB RAM
- **Local runtimes**: `node v24.21.0`, `bun 1.4.5`, `Python 3.15.2`, `gh 2.106.0`, `docker 29.9.3` (Docker Desktop installed, `docker-desktop` WSL2 distro **stopped** during benchmark), `supabase 2.109.1` (via `bunx`); `deno` **not installed** on host
- **GitHub Actions baseline** (from last 19 runs before this branch): median **280s**, P90 **327s**; step medians: `scope` 41.5s (~29.5s tooling self-tests), node shards 145/151/92s, ESLint 89.5s, pgTAP 85s, component tests 48.5s, PGlite 22s, `tsc` 19.5s.

> **Measured vs Estimated**: Every number tagged **[Measured]** was timed directly on this Windows host against this repository. Numbers tagged **[Estimated]** could not be timed end-to-end because Docker Engine was stopped or the tool refuses/cannot run `ubuntu-latest` workflows directly on Windows.

---

## 2. Linter Benchmark: Oxlint (Type-Aware `tsrs` & `tsgolint`) vs ESLint

### Measured Wall Times (`apps/mobile`, 478 files under `src/`, `App.tsx`, `index.ts`)

| Tool & Mode | Version | Cold [Measured] | Warm [Measured] | Exit | Diagnostics | Exact Command |
|---|---|---:|---:|---:|---|---|
| **ESLint (content cache)** | `eslint@9.39.5` | **123.6s** | **6.6s** | 0 | 0 errors (legacy warnings unchanged) | `node node_modules/eslint/bin/eslint.js src App.tsx index.ts --cache --cache-strategy content --cache-location .expo/cache/eslint/.eslintcache` |
| **Oxlint (plain)** | `oxlint@1.100.0` | **0.14s** (38ms internal) | **0.15s** | 0 | 67 warnings, 0 errors (96 rules, 14 threads) | `oxlint src App.tsx index.ts --ignore-pattern "src/__tests__/**"` |
| **Oxlint `--type-aware` (`tsgolint`)** | `oxlint@1.100.0` + `oxlint-tsgolint@7.1.2000` | **1.75s** | **1.34s** | 0 | 206 warnings, 0 errors (111 rules, 14 threads) | `oxlint --type-aware --tsconfig tsconfig.json src App.tsx index.ts --ignore-pattern "src/__tests__/**"` |
| **Oxlint `--type-aware` (`tsrs`)** | `oxlint@1.100.0` + `tsrs@7.1.0` | **1.14s** | **0.76s** | 0 | 206 warnings, 0 errors (111 rules, 14 threads) | `oxlint --type-aware --tsconfig tsconfig.json src App.tsx index.ts --ignore-pattern "src/__tests__/**"` |
| **Oxlint `--type-aware --type-check` (`tsrs`)** | `oxlint@1.100.0` + `tsrs@7.1.0` | **0.85s** | — | 0 | 206 warnings, 0 errors | `oxlint --type-aware --type-check --tsconfig tsconfig.json src App.tsx index.ts --ignore-pattern "src/__tests__/**"` |

### Rule-by-Rule Migration Audit (`apps/mobile/eslint.config.js` + `eslint-config-expo/flat`)

Resolved via `ESLint.calculateConfigForFile()` on `src/api/supabase.ts` and `src/screens/MapScreen.tsx` and diffed against `oxlint --rules --format json`:

- **Total active ESLint rules**: **82**
- **Supported natively in Oxlint 1.100.0**: **66** (including `@typescript-eslint/*`, `import/*`, `react/*`, `react-hooks/*` React Compiler rules like `refs`, `immutability`, `purity`, `set-state-in-effect`, `static-components`, `preserve-manual-memoization`, `no-restricted-imports`, `no-warning-comments`)
- **Cannot migrate natively to Oxlint**: **16 rules — ALL 16 are `ERROR`-severity**:

| Category | Rules That Cannot Migrate Natively | Impact on `hither_app` Correctness |
|---|---|---|
| **Expo plugin (`eslint-plugin-expo`)** | `expo/no-dynamic-env-var`, `expo/no-env-var-destructuring`, `expo/use-dom-exports` | **High** — catches broken Metro/Babel `EXPO_PUBLIC_*` env inlining that causes runtime crashes in OTA/TestFlight builds. |
| **Custom `hither/*` guardrails** | `hither/no-react-effects`, `hither/no-fading-glass`, `hither/no-square-shadow`, `hither/no-double-assertion`, `hither/no-unvalidated-json-parse` | **High** — encodes iOS 26 glass rendering bugs, React mount-effect architecture, and the Step C type-safety ratchet. |
| **`no-restricted-syntax` (12 AST selectors)** | `no-restricted-syntax` | **Critical** — enforces fixed location accuracy cap (`Highest`/`BestForNavigation`), `NativeD6SlotView` testID safety, single glass surface, single OIDC/nonce auth entry points (`identityProviders.ts` / `googleSignIn.ts`), auth error-code mapping, and `TranslationKey` cast ban. |
| **Module resolution** | `import/no-unresolved` | **Low-Medium** — mostly covered by `tsc`/`tsgo`, except Expo/Metro non-TS asset imports. |
| **React Compiler extras** | `react-hooks/config`, `react-hooks/gating` | **Low** — config/gating directive checks. |
| **Legacy JS/React** | `no-dupe-args`, `react/jsx-uses-react`, `react/jsx-uses-vars`, `react/no-deprecated` | **Low** — superseded by TypeScript and React 19 automatic JSX transform. |

**Verdict on Oxlint**: Oxlint + `tsrs` is **~108x faster cold** (1.14s vs 123.6s) and **~8.7x faster warm** (0.76s vs 6.6s) than ESLint, **but cannot replace ESLint alone** without losing the 3 Expo rules, 5 custom `hither/*` rules, and 12 `no-restricted-syntax` product/security guardrails. It can be adopted either (a) alongside a thin ESLint pass that only runs those 16 rules, or (b) once Oxlint's JS-plugin API covers all custom rules + `no-restricted-syntax` selectors with verified parity. With Step A's `--cache --cache-strategy content`, warm ESLint is already **6.6s** locally.

---

## 3. Typecheck Benchmark: TypeScript 7 (`tsgo`) vs `tsc 6.0.3`

### Measured Wall Times (`apps/mobile/tsconfig.json`, 2,463 files checked including generated `database.types.ts`)

| Tool | Version | Run 1 [Measured] | Run 2 [Measured] | Speedup | Exit | Compatibility Errors | Exact Command |
|---|---|---:|---:|---:|---:|---|---|
| **`tsc` (current)** | `typescript@6.0.3` | **25.56s** | **26.56s** | 1.0x | 0 | 0 | `node node_modules/typescript/bin/tsc --noEmit` |
| **`tsgo` (TypeScript 7)** | `@typescript/native-preview@7.0.0-dev.20260707.2` | **4.06s** | **3.98s** | **~6.5x** | 0 | **0** | `tsgo --noEmit` (cwd: `apps/mobile`) |

**Verdict on `tsgo`**: Clean drop-in pass across all **2,463 files** (including the 3,236-line generated `database.types.ts` and Expo/React Native 0.86 types) with **zero compatibility errors** and a **6.5x speedup** (26.1s → 4.0s). Because `@typescript/native-preview` is still a preview release, the safest path is to keep `tsc` as the authoritative merge gate on `master` (or run `tsgo` as a fast local/PR pre-check) until TypeScript 7 GA.

---

## 4. Direct Local Workload Baselines on This Windows Machine [Measured]

To ground the local CI runner estimates below, each core CI workload was timed natively on this Windows host (with `apps/mobile/node_modules` already installed):

| CI Workload | GitHub Median | Windows Host [Measured] | Status / Caveats on Windows Host | Exact Command |
|---|---:|---:|---|---|
| `tsc --noEmit` | 19.5s | **25.56s** | Pass (0 errors) | `bun run typecheck` |
| `tsgo --noEmit` | — | **4.06s** | Pass (0 errors, 2,463 files) | `tsgo --noEmit` |
| `eslint` (cold / warm content-cache) | 89.5s (cold) | **123.6s / 6.6s** | Pass (0 errors) | `node node_modules/eslint/bin/eslint.js src App.tsx index.ts --cache --cache-strategy content --cache-location .expo/cache/eslint/.eslintcache` |
| `oxlint --type-aware` (`tsrs`, cold/warm) | — | **1.14s / 0.76s** | Pass, but **missing 16 ERROR rules** | `oxlint --type-aware --tsconfig tsconfig.json src App.tsx index.ts --ignore-pattern "src/__tests__/**"` |
| Component tests (`jest-expo --runInBand`) | 48.5s | **36.52s** | Pass (14/14 suites, 104/104 tests); `--maxWorkers=2` flaked on `useGroupStateRecoveryRace.test.tsx` (5s timeout) | `NODE_OPTIONS=--experimental-vm-modules node node_modules/jest/bin/jest.js --config jest.config.components.js --runInBand --silent` |
| Node tests: Core smoke set (12 suites) | — | **6.10s** | Pass (12/12 suites, 265 tests) | `node node_modules/jest/bin/jest.js --silent --runTestsByPath <12 smoke suites>` |
| Node tests: Step C related+smoke (225 suites + coverage) | — | **58.91s** | Pass (225/225 suites, 2,189 tests, 85.84% fn cov) | `jest --silent --runTestsByPath <225 suites> --coverage ...` |
| Node tests: Shard 1/4 (121 suites) | 145–151s (old 3 shards) | **87.20s** | Pass (121/121 suites, 1,137 tests; dominated by `headlessMapScenario.test.ts` at 85.27s) | `node node_modules/jest/bin/jest.js --silent --shard=1/4` |
| PGlite isolated SQL regressions + upgrade | 22s | **26.87s** | **7/8 passed, 1 failed** (`durable_reorder_optional_fields_regression.mjs` expects LF `\n$$;`, fails on Windows CRLF) | `node supabase/tests/run-security-local.mjs ...` + loop over `supabase/tests/*.mjs` |
| `test:meta` + `verify:runtime` | — | **~3s** | Pass | `bun run test:meta && bun run verify:runtime` |
| Workflow tooling self-tests (Python + Node) | ~29.5s | **~60s** (partial) | Node tests 82/83 pass (1 skipped); `check-quick.test.mjs` and `test_ios_cd_attempt.py` fail on Windows (POSIX mock `gh` / WSL `/bin/bash`) | Python + `node --test` scripts |
| Deno Edge fixture tests | ~10s | **Skipped** | `deno` not installed on Windows host | `deno test ...` |
| `supabase db start` + pgTAP + concurrency | 85s | **Skipped** | Requires running Docker Engine (`docker-desktop` WSL2 distro stopped) | `supabase db start && supabase test db --local ...` |

---

## 5. Full CI Workflow Runners: `localci` vs `nektos/act` vs `Dagger`

Evaluated strictly by PLO's priority order: **(1) Completeness of migrating `.github/workflows/ci.yml`**, **(2) Broadest support (Windows host, Node/Expo/RN, Supabase/Postgres pgTAP, PGlite)**, **(3) Free & open source**, **(4) Speed**.

### Measured Tool Probes on This Windows Host

| Runner | Version & License | Exact Command Tested | Measured Result on This Windows Host |
|---|---|---|---|
| **`localci`** (`github.com/peters/localci`) | `v0.3.1`, MIT (Rust) | `localci check`; `localci list`; `localci run typecheck` | **`localci check` failed with 9 errors** (`fromJSON: EOF while parsing a value` on all `fromJSON(needs.scope.outputs.*)` expressions). **`localci list` marked all 21 legs `✗ (needs ubuntu-latest)`**. **`localci run typecheck` exited 2** (`localci: typecheck need another OS than Windows`). **0/13 jobs ran.** |
| **`nektos/act`** (`github.com/nektos/act`) | `v0.2.99`, MIT (Go) | `act --list -W .github/workflows/ci.yml`; `act pull_request -W .github/workflows/ci.yml -P ubuntu-latest=catthehacker/ubuntu:act-latest --dryrun`; `act pull_request -W .github/workflows/ci.yml -j typecheck -P ubuntu-latest=-self-hosted` | `act --list` parsed all 13 jobs across 5 stages cleanly. Container mode failed immediately because Docker Engine is stopped (`open //./pipe/docker_engine: The system cannot find the file specified`). Host mode (`-self-hosted`) ran `actions/checkout` (6.45s), entered `./.github/actions/setup-mobile`, ran `actions/setup-node` (12.68s), then **failed at `oven-sh/setup-bun`** with Windows symlink `EPERM` (`bun.exe -> bunx.exe`, **120.35s wall** including action clones). |
| **`Dagger`** (`github.com/dagger/dagger`) | `v1.0.1`, Apache 2.0 (Go + BuildKit) | `dagger version`; `dagger core version` | `dagger version` succeeded (`windows/amd64`, engine image `v1.0.1`). `dagger core version` **exited 1** because Docker Engine is stopped. **Does not parse `.github/workflows/ci.yml`** — requires rewriting all CI jobs in a Dagger module (`dagger.json` + TypeScript/Go/Python SDK). |

### Job-by-Job Migration Completeness Matrix

Legend: **Full** = runs unmodified or with minor CLI flags; **Partial** = needs workarounds/shims; **No** = unsupported or blocked.

| `.github/workflows/ci.yml` Job | `localci` v0.3.1 (Windows Host) | `localci` v0.3.1 (inside WSL2 Linux) | `nektos/act` v0.2.99 (Docker / Linux containers) | `Dagger` v1.0.1 (Docker / BuildKit) |
|---|---|---|---|---|
| `scope` (`find-validated-tree`, `check-workflow-scope`) | **No** (OS mismatch) | **Partial** (no `GITHUB_TOKEN` / Actions API; `fromJSON` outputs broken in `localci check`) | **Partial** (needs `--eventpath` PR JSON + `GITHUB_TOKEN` for `find-validated-tree`) | **Full** (rewritten as Dagger function) |
| `typecheck` (`tsc` + contract checks) | **No** (OS mismatch) | **Partial** (skips `./.github/actions/setup-mobile`; needs host tools preinstalled) | **Full** (with Docker running) | **Full** (rewritten; native BuildKit cache volumes) |
| `lint` (`eslint` + content cache) | **No** (OS mismatch) | **Partial** (skips `actions/cache`; reuses host `.expo/cache/eslint`) | **Full** (with `--cache-server-path` or host volume) | **Full** (rewritten; BuildKit cache volume) |
| `workflow-tooling` (17 Python + 15 Node + `bash -n`) | **No** (OS mismatch; also Windows CRLF/WSL bash failures) | **Full** (with `python3`, `node`, `bun` in WSL2) | **Full** (Linux container) | **Full** (rewritten) |
| `node-tests` (4 parallel shards + artifact upload) | **No** (OS mismatch) | **No** (`actions/upload-artifact` skipped; `fromJSON` gate error) | **Partial** (requires `--artifact-server-path`; running 4 shards concurrently on 15.5 GB RAM risks OOM — needs serial or 2-way cap) | **Full** (rewritten; DAG passes shard dirs directly without artifact server, cap concurrency for 15.5 GB RAM) |
| `verify` (`META_PARENT`, `test:meta`, shard merge, coverage, TLA+) | **No** (OS mismatch) | **No** (`actions/github-script`, `download-artifact`, `setup-java` skipped) | **Partial** (`actions/github-script` needs `GITHUB_TOKEN` + real PR; works with `--artifact-server-path`) | **Partial** (rewritten; `META_PARENT` PR lookup still needs `GITHUB_TOKEN` or local override) |
| `mobile-checks` (component tests, runtime, expo check/doctor, auth-web) | **No** (OS mismatch) | **Partial** (with host Node/Bun; `expo-doctor` needs network) | **Full** (Linux container) | **Full** (rewritten) |
| `backend` (Deno fixtures, PGlite, `supabase db start` pgTAP, concurrency) | **No** (OS mismatch; no `deno`, no Docker, CRLF PGlite failure) | **Partial** (needs `deno` + `supabase` CLI + Docker in WSL2; skips `setup-deno`/`setup-cli`) | **Partial** (requires Docker-in-Docker socket mount `--container-daemon-socket` for `supabase db start`, fragile on Docker Desktop Windows named pipe) | **Full** (rewritten; can run Postgres+pgTAP directly as a Dagger Service Container without DinD, or via DinD for `supabase db start`) |
| `ci-required` + `record-validated-tree` + OTA trigger | **No** | **No** | **Partial** (`ci-required` runs locally, but **cannot** emit GitHub commit status or trigger `cd-ios-auto-ota.yml`) | **No** (separate CLI; **cannot** trigger GitHub `workflow_run` / `cd-ios-auto-ota.yml`) |

### Total Wall Time (Cold vs Warm) & Setup Cost Summary

| Dimension | GitHub Actions (Post Steps A+B, **Estimated**) | `localci` v0.3.1 (Windows Host) | `nektos/act` v0.2.99 (Docker Linux, **Estimated**) | `Dagger` v1.0.1 (Docker BuildKit, **Estimated**) | Self-Hosted `actions/runner` in WSL2 Linux (**Estimated**) |
|---|---|---|---|---|---|
| **Priority 1: Migration completeness** | **100%** (native) | **0%** on Windows host (**[Measured]**); ~45% in WSL2 | **~75%** (needs artifact server, DinD for Supabase, PR token shims) | **~90%** runtime coverage, but **0% YAML reuse** (full rewrite + dual maintenance) | **100%** (runs exact `.github/workflows/ci.yml` + triggers `cd-ios-auto-ota.yml`) |
| **Priority 2: Support (Win/RN/Supabase/PGlite)** | Full Ubuntu + Docker + Supabase | Windows host blocked on `ubuntu-latest` workflows | Good on Docker Desktop, except `supabase db start` DinD friction on Windows | Strongest container/service isolation (Postgres+pgTAP service container avoids DinD) | Full Linux in WSL2 + Docker Desktop integration; native GitHub status checks |
| **Priority 3: Free & OSS** | Free tier / paid minutes (proprietary runner infra) | MIT (100% free & OSS) | MIT (100% free & OSS) | Apache 2.0 (100% free & OSS local engine) | MIT (`actions/runner`, free on private/public repos using own machine) |
| **Priority 4: Total wall time — Cold** | **~180–210s** (full 4-shard) / **~90–120s** (PR related) **[Estimated]** | **N/A** (refused to run **[Measured]**) | **~10–15 min** first run (500MB–17GB image pull + Bun/Deno/Supabase images + sequentialized shards) **[Estimated]** | **~8–12 min** first run (Dagger engine image + base layers + Supabase/Postgres pull) **[Estimated]** | **~240–300s** first run (tool caches cold, 15.5 GB RAM limits parallel jobs) **[Estimated]** |
| **Priority 4: Total wall time — Warm** | **~120–150s** (full 4-shard, cached) / **~70–95s** (PR related, cached) **[Estimated]** | **N/A** on Windows host **[Measured]** | **~220–300s** full / **~90–130s** PR-related (15.5 GB RAM forces capping shard parallelism to 2; plus Docker volume I/O overhead on Windows) **[Estimated]** | **~180–250s** full / **~70–110s** PR-related (BuildKit cache mounts eliminate reinstall; 15.5 GB RAM still caps 4-shard parallelism) **[Estimated]** | **~180–240s** full / **~65–100s** PR-related (warm caches, zero image-pull overhead; single-machine CPU/RAM contention caps simultaneous shards) **[Estimated]** |
| **Setup & Maintenance Cost** | Zero (already live) | **Low** install (800 KB binary), **Blocked** on Windows unless all jobs changed to Windows/WSL2 + `fromJSON` removed | **Medium** (Docker Desktop always on + `.actrc` + artifact server + DinD socket + PR event fixtures) | **High** (rewrite 660-line `ci.yml` into Dagger SDK + maintain two pipelines while GitHub Actions gates OTA/TestFlight) | **Low-Medium** (install `actions/runner` in WSL2 Ubuntu + enable Docker Desktop WSL2 backend + keep laptop awake/plugged in) |

---

## 6. Recommendation for PLO

Ranked by PLO's stated priorities (**completeness → broadest support → free & OSS → speed**):

1. **Do NOT replace GitHub Actions with `localci`, `act`, or `Dagger` on this 15.5 GB Windows laptop.**
   - **`localci`** cannot run `ubuntu-latest` workflows on Windows (**0/21 legs**, **[Measured]**) and fails static checks on `fromJSON(needs.scope.outputs.*)` (**9 errors**, **[Measured]**).
   - **`act`** requires Docker Desktop running continuously, struggles with Docker-in-Docker for `supabase db start` on Windows named pipes, and cannot trigger `cd-ios-auto-ota.yml` or GitHub PR checks.
   - **`Dagger`** requires rewriting and dual-maintaining the entire 660-line pipeline while GitHub Actions still owns OTA/TestFlight gating.
   - **Hardware bottleneck**: Running 4 Node Jest shards + Docker Desktop + Supabase Postgres containers simultaneously on a **15.5 GB RAM** Windows laptop cannot match GitHub's **7+ independent 4-core / 16 GB runners executing in parallel** (where a single Node shard already takes **87.2s** locally on 14 threads **[Measured]** because `headlessMapScenario.test.ts` alone is **85.3s** single-threaded).
2. **Best path if PLO wants faster CI without sacrificing completeness**:
   - **Keep GitHub Actions** with Steps A + B + C from this branch (estimated PR critical path drops from **280s median** to **~70–110s** warm, and `master` full 4-shard runs drop to **~120–150s** warm, while preserving `cd-ios-auto-ota.yml` and TestFlight gates).
   - **Optionally adopt `tsgo`** once TypeScript 7 reaches GA (or as a local pre-check now: **4.0s vs 26.1s**, 0 compatibility errors **[Measured]**).
   - **Keep ESLint with `--cache --cache-strategy content`** (**6.6s warm** **[Measured]**) rather than dropping the 16 ERROR-severity Expo/custom/`no-restricted-syntax` rules for Oxlint; revisit Oxlint only if/when JS plugins cover all 16 rules cleanly.
   - **If PLO still wants local Windows-host execution for GitHub Actions jobs** (e.g., to save GitHub minutes rather than beat parallel wall time), a **free, open-source GitHub Actions self-hosted runner inside WSL2 Ubuntu** is strictly superior to `localci`/`act`/`Dagger` on Priority #1 (100% workflow + OTA trigger fidelity) and Priority #2 (real Linux + Docker Desktop WSL2 Postgres/pgTAP + PGlite without CRLF bugs), though constrained by this laptop's 15.5 GB RAM and uptime.

---

## 7. Implemented changes: before and after

Measured on the same Windows host on 2026-12-31, after the fast gate, pre-push hook and test fixes landed. Sections 1 to 6 are the earlier evaluation; where they recommend keeping `tsc` and full ESLint as gates, this section records what replaced them.

### Gate tools [Measured]

| Step | Before | After | Note |
| --- | ---: | ---: | --- |
| Typecheck | `tsc` 6.0.3: 14.3s, 14.3s | TypeScript 7.1.2: 1.7s, 1.6s | GA release, installed in `tools/ci`; `typescript` 6 stays for ts-jest and typescript-eslint |
| Lint, cold cache | full ESLint: 60.1s | Oxlint 1.7s + slim ESLint 43.2s | `react-hooks/config` was 93% of slim ESLint rule time in a `TIMING=1` run |
| Lint, warm cache | full ESLint: 1.9s | Oxlint 1.7s + slim ESLint 1.8s | no warm-cache gain |
| Whole fast gate, warm | — | 6.7s, 7.0s | `node scripts/fast-gate.mjs` |

Wall times on this host vary with load: the same cold full ESLint took 123.6s in section 2.

Oxlint type-aware uses the `tsgolint` backend. `tsrs` 7.1.0 is published, but the Oxlint documentation still introduces it with "To try".

`.oxlintrc.json` is generated from `apps/mobile/eslint.config.js` by `apps/mobile/scripts/gen-oxlintrc.mjs`; the fast gate fails when it is out of date. A probe with deliberate violations produced 42 ESLint error rule and file pairs, and Oxlint plus slim ESLint reported all of them. Oxlint is stricter than ESLint in nine existing file and rule pairs, which the generator keeps at `warn`.

### Test speedups

| Candidate | Before [Measured] | After [Measured] | Kept |
| --- | --- | --- | --- |
| `@swc/jest` for node tests | ts-jest: 204.9s | 216.9s, 41 suites failed on `jest.mock` hoisting | No |
| `pg_prove -j` for pgTAP (59 files, local Supabase) | `-j1`: 30.3s | `-j4`: 29.2s with a `40P01` deadlock; `-j8`: 29.6s | No: `security_group_command_import_arrival.test.sql` alone takes 26s |
| Component tests, cold cache, five pairs | `--runInBand`: median 71s | `--maxWorkers=2`: median 58s, 104/104 | Yes; pairs ranged from 17s slower to 41s faster |

The component timeout was `useGroupStateRecoveryRace.test.tsx` cold-loading the telemetry module graph inside a test. The suite now mocks it.

### Verification commands

| Command | Result |
| --- | --- |
| `node scripts/fast-gate.mjs` | pass |
| `COVERAGE_BASE=origin/master node scripts/check-changed-coverage.mjs --full-node-tests --jest-max-workers 7` (in `apps/mobile`) | 485/485 suites, 4514 tests, changed functions 85.84%, 198s (before the auth fix; see the branch CI run for the final tree) |
| `node node_modules/jest/bin/jest.js --config jest.config.components.js --maxWorkers=2` | 14/14 suites, 104/104 tests |
| `node scripts/test-ci-meta.mjs` | pass; fails for each of nine removed rules, triggers, jobs or hook entries |
| PGlite SQL regressions | 7/7 pass on Windows CRLF checkout |
| Workflow tooling tests in a `node:22-bookworm` container | pass; on Windows the POSIX-only iOS and `check-quick` tests fail |

GitHub Actions timings for this change are recorded on the branch and `master` CI runs, not here: editing this file after the branch run would change the tested commit.
