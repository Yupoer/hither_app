# CI Performance Lessons

記錄 `hither_app` CI 加速實驗的實測數據、瓶頸原因與決策，避免未來重複嘗試無效方案。

## 元件測試 Transformer 比較（零快取、14 suites / 104 tests）

| 方案 | 本地冷啟動 (w=2 / w=4) | GitHub CI 冷啟動 (step / Jest) | 結果 | 決策 |
| --- | --- | --- | --- | --- |
| Babel baseline (`94c4c2a8`) | 73.48s (71.85s Jest) | 48.0s (47.68s Jest) | 104/104 PASS | 基準 |
| `@swc/jest` + Babel Flow fallback | 28.74s / 23.90s | 20.0s (18.55s Jest) | 104/104 PASS | 淘汰（單次 microbenchmark 較快但 GH Oxc 勝出，且 PLO 指定 Oxc） |
| `oxc-transform` + SWC CJS/hoist + Babel Flow fallback | 29.07s / 28.26s | **17.0s (16.77s Jest)** | 104/104 PASS | **採用（`perf/tests-jest-oxc`）** |
| `@swc/jest` + `flow-remove-types` | 29.16s / 24.45s | 未上 GH | 104/104 PASS | 淘汰（無顯著加速，且 RN 0.86 有 12 個 Flow 檔解析失敗回退 Babel） |
| `vitest-native` (`engine: 'native'`, `projectBabel: 'never'`, `hotRuntime: 'auto'`) | 33.81s / 29.47s | 25.0s (17.86s Vitest) | 94/104 FAIL | 淘汰（真實 RN host 名稱 `RCTView` / `ScrollView` / SafeArea insets 與既有 jest-expo 測試不相容） |
| `hermes-test@1.5.5` | N/A（`win32-x64` 不支援） | 0.0s FAIL (`libicuuc.so.74` missing, exit 127) | 0/104 FAIL | 淘汰（無 Windows 二進位檔、無 Jest/RNTL 相容層、缺 Linux `libicuuc.so.74`） |

### Transformer 關鍵踩坑
- **純 `oxc-transform`**：50 個大型 TSX/TS 檔僅 **~76ms**（vs SWC 單 pass **240.4ms**、vs `babel-preset-expo` **70,437ms**），但 `oxc-transform@0.165.1` 僅輸出 ESM 且無 `jest.mock` hoisting，需接 SWC CJS/hoist pass（兩 pass 293.5ms）。
- **`jest.setup.components.js` 與 `expo-notifications/build/TopicSubscriptionModule.js`**：`const { jest }` / `const module =` 在 ES2022 輸出會撞 Jest CJS wrapper 參數；`jest.setup.components.js` 移除冗餘解構，`node_modules` 內撞名檔案回退 `babel-jest`。
- **Node 測試與 `src/`**：`JEST_PARAM_SHADOW_RE` **只限 `node_modules`**，否則函式內區域 `const module = require(...)`（如 `supabaseWiringBehavior.test.ts`）會誤判回退 `babel-jest` 並被改寫成 ESM `expo/virtual/env`。
- **SWC `_export` 不可重定義**：`jest.spyOn` 需 `configurable: true`，在 `makeExportsConfigurable()` 補上。
- **ts-jest import 順序相容**：126 個 Node 測試檔在 `jest.mock()` 前宣告 `const mockX` 並於之後 `import` SUT；對 Node config 的 `*.test.ts(x)` 含 `jest.mock`/`import` 走 `ts.transpileModule`（保留原位 `require()`）+ SWC `hidden: { jest: true }`（只 hoist `jest.mock` 不重排 `require`）。
- **`otaUpdates.test.ts` namespace import**：`jest.mock('expo-updates', ...)` 需 `__esModule: true`，否則 SWC `_interop_require_wildcard` 會建立靜態快照而非 live binding。
- **`headless/loader.cjs`**：需用 `path.join(__dirname, '../../jest.transformer.oxc.js')`（而非 `mobileRoot`，避免暫存測試目錄找不到 transformer），並追蹤 `tsconfig.json` `extends` 鏈的 `useDefineForClassFields`。

## 全管線 CI 實驗輪次（零快取 `full=true`）

| 輪次 | 分支 / 變體 | 最長 job / 關鍵改動 | 狀態 | 決策 |
| --- | --- | --- | --- | --- |
| Baseline (`53267110023`) | `perf/tests-jest-oxc` (Oxc 僅元件) | `backend` 172s (`pgTAP` 124s, `PGlite` 24s), `fast-gate` 117s (`eslint` 74s), `node-tests` 76–101s (4 shards), `verify` 49s, `workflow-tooling` 43s, `mobile-checks` 41s (comp 17s) | PASS | 基準 |
| Round 1 v1 (`53274220716`) | `perf/ci-v1-supabase-slim` | `backend` 141s (`pgTAP` 90s, 平行 `PGlite` 14s), `fast-gate` 42s, `workflow-tooling` 38s, `mobile-checks` 37s | FAIL (`node-tests` D6 flake) | 採用平行 `PGlite` 與 `fast-gate`；淘汰 Docker Supabase v2 |
| Round 1 v2 (`53274258898`) | `perf/ci-v2-supabase-v3` | `supabase@3.8.0` native runtime (`SUPABASE_EXPERIMENTAL_STACK_ENABLED=1`) 啟動大幅加速，`fast-gate` 37s | FAIL (`gen types` 格式差異、`loader.cjs` 路徑) | **採用 Supabase CLI v3 native stack** |
| Round 2 v3 (`53274825676`) | `perf/ci-v3-all-8shards` | 8 Oxc shards (37–63s), `fast-gate` 41s, `workflow-tooling` 28s, `mobile-checks` 43s | FAIL (`storage.buckets` 被排除、`check-release-ci` 正則、`headlessLoaderContract`) | 修復 3 項並升為 12 shards |
| Round 3 v4 (`53275118685`) | `perf/ci-v4-sub60` (10 shards) | 14 個 job 全於 `08:56:48Z` 同秒啟動，`fast-gate` 35s, `workflow-tooling` 30s, `mobile-checks` 36s, `node-tests` 40–59s | FAIL (step 邊界砍掉背景 `supabase start`、`supabaseWiringBehavior`、`otaUpdates`) | 修復 3 項並升為 12 shards |
| Round 4 v4 (`53275558236`) | `perf/ci-v4-sub60` (12 shards) | **12/12 node shards PASS (39–64s)**、`verify` PASS、`fast-gate` 40s、`mobile-checks` 45s、`workflow-tooling` 30s、**`supabase start` 僅 16s** | FAIL (`gen-database-types.mjs` 單行 JSON 格式) | 修正 `topLevelKeys` 解析並合回 `perf/tests-jest-oxc` |

### 關鍵瓶頸發現
1. **`fast-gate` ESLint 74s → 15.26s**：`TIMING=10` 顯示 `react-hooks/config` 佔 **90.6% (120.5 CPU-s)**，因本專案未啟用 React Compiler 且 Oxlint 已執行所有 React Compiler lint 規則；在 `eslint.slim.config.js` 跳過 `react-hooks/config` 與 `react-hooks/gating` 後，加上 `fast-gate.mjs` 平行執行 `gen-oxlintrc` / `tsgo` (TS7) / `oxlint --type-aware` / `eslint --concurrency=auto`，整個 `fast-gate` job 由 117s 降至 **35–42s**（含冷 `setup-mobile`）。
2. **`backend` `supabase start` 90s → 16s**：`supabase/setup-cli@v3.2.0` (`3.8.0`) + `SUPABASE_EXPERIMENTAL_STACK_ENABLED=1` + `supabase start -x rest,functions,studio,mail,analytics,pooler` 跳過不必要服務映像拉取（仍保留 `storage`、`auth`、`realtime` 供 migration 使用）。
3. **`pgTAP` 單檔瓶頸**：59 個 `.test.sql` 中，`security_group_command_import_arrival.test.sql` 單檔佔 **30.7s / 35s**（因 998 筆 `itinerary_items` insert 觸發 `bump_core_itinerary_version()` O(N²) 重建快照）；其餘 58 檔合計僅 4.3s。
4. **`node-tests` 平衡瓶頸**：既有 `test/shard-timings.json` 為 `ts-jest` 時期紀錄（例：`travelModeClassifier.test.ts` 87s、`headlessAuthScenario.test.ts` 63s）。提升至 **12 Oxc shards** 後可將所有 shard 壓至 **39–64s**（含冷 `setup-mobile` 11–21s），總併發 16 jobs（低於 GitHub ~20 上限）。
5. **Prettier / TypeScript 7**：本 repo 未使用 Prettier（無需 `oxfmt` 取代）；`tools/ci/package.json` 已使用 TypeScript 7 (`typescript@7.1.2` native `tsc`，2.5s)。
6. **Paid runners / self-hosted runner**：依指示未啟用（Blacksmith 等付費 runner 需帳號與費用，預估月費依用量約數十至百美元級；self-hosted runner 需核准）。
7. **快取策略**：正常執行（`no_cache=false`）保留 `node_modules`、ESLint、Deno、PGlite 與元件測試快取；零快取驗證透過 `workflow_dispatch -f full=true -f no_cache=true` 徹底繞過。

### Round 5 (bold structural, zero-cache) (budget: 60s, no_cache: true)

| Rank | Variant | SHA | Run | Result | Wall (trigger→ci-required) | Budget | Critical Job (wait/setup/run = total) | Slowest Step | Parallel Jobs / Start Spread |
|---:|---|---|---|---|---:|---|---|---|---|
| 1 | `perf/ci-vd-combined` | `38bfab1d` | [53278758536](https://github.com/Yupoer/hither_app/actions/runs/53278758536) | failure | **86.0s** | OVER (+26.0s) | `backend (2)` (2.0s/7.0s/48.0s = **57.0s**) | backend (2): `Initialize containers` (31.0s) | 10 jobs / 67.0s |
| 2 | `perf/ci-vb-pgtap-matrix` | `d61ce4d8` | [53278758115](https://github.com/Yupoer/hither_app/actions/runs/53278758115) | failure | **102.0s** | OVER (+42.0s) | `backend (2)` (2.0s/19.0s/30.0s = **53.0s**) | backend (3): `All Supabase SQL regressions (pgTAP)` (26.0s) | 10 jobs / 84.0s |
| 3 | `perf/ci-vc-change-aware` | `32c3bd06` | [53278758274](https://github.com/Yupoer/hither_app/actions/runs/53278758274) | failure | **110.0s** | OVER (+50.0s) | `backend` (4.0s/16.0s/57.0s = **77.0s**) | backend: `All Supabase SQL regressions (pgTAP)` (27.0s) | 7 jobs / 90.0s |
| 4 | `perf/ci-va-no-cli` | `15d8f252` | [53278758407](https://github.com/Yupoer/hither_app/actions/runs/53278758407) | failure | **136.0s** | OVER (+76.0s) | `backend` (30.0s/7.0s/65.0s = **74.0s**) | backend: `Initialize containers` (29.0s) | 7 jobs / 114.0s |

<details><summary>perf/ci-vd-combined (53278758536) per-job split</summary>

| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |
|---|---|---:|---:|---:|---:|---|
| `backend (2)` | cancelled | 2.0s | 7.0s | 48.0s | 57.0s | Initialize containers (31.0s) |
| `backend (4)` | cancelled | 2.0s | 5.0s | 45.0s | 53.0s | Initialize containers (28.0s) |
| `backend (3)` | cancelled | 2.0s | 8.0s | 37.0s | 48.0s | Initialize containers (22.0s) |
| `fast-gate` | success | 2.0s | 20.0s | 21.0s | 45.0s | Fast gate (TypeScript 7, Oxlint type-aware, ESLint rules Oxlint lacks) (19.0s) |
| `backend (1)` | failure | 2.0s | 4.0s | 39.0s | 45.0s | Initialize containers (29.0s) |
| `mobile-checks` | success | 2.0s | 17.0s | 24.0s | 44.0s | Component tests (jest-expo) (19.0s) |
| `formal-meta` | success | 2.0s | 15.0s | 16.0s | 32.0s | Run ./.github/actions/setup-mobile (11.0s) |
| `workflow-tooling` | success | 2.0s | 7.0s | 15.0s | 24.0s | Verify workflow tooling (15.0s) |
| `scope` | success | 2.0s | 4.0s | 0.0s | 7.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (3.0s) |
| `ci-required` | failure | 2.0s | 4.0s | 0.0s | 6.0s | Set up job (2.0s) |

</details>
<details><summary>perf/ci-vb-pgtap-matrix (53278758115) per-job split</summary>

| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |
|---|---|---:|---:|---:|---:|---|
| `backend (2)` | success | 2.0s | 19.0s | 30.0s | 53.0s | All Supabase SQL regressions (pgTAP) (25.0s) |
| `backend (3)` | success | 2.0s | 14.0s | 31.0s | 48.0s | All Supabase SQL regressions (pgTAP) (26.0s) |
| `backend (4)` | success | 2.0s | 9.0s | 33.0s | 45.0s | All Supabase SQL regressions (pgTAP) (18.0s) |
| `mobile-checks` | success | 2.0s | 16.0s | 26.0s | 44.0s | Component tests (jest-expo) (20.0s) |
| `backend (1)` | success | 2.0s | 11.0s | 26.0s | 39.0s | All Supabase SQL regressions (pgTAP) (25.0s) |
| `fast-gate` | success | 14.0s | 17.0s | 19.0s | 39.0s | Fast gate (TypeScript 7, Oxlint type-aware, ESLint rules Oxlint lacks) (17.0s) |
| `formal-meta` | success | 2.0s | 15.0s | 18.0s | 35.0s | Verify location sync model and real source replay (13.0s) |
| `workflow-tooling` | success | 2.0s | 7.0s | 18.0s | 27.0s | Verify workflow tooling (18.0s) |
| `ci-required` | failure | 19.0s | 6.0s | 0.0s | 9.0s | Set up job (3.0s) |
| `scope` | success | 1.0s | 4.0s | 0.0s | 7.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (3.0s) |

</details>
<details><summary>perf/ci-vc-change-aware (53278758274) per-job split</summary>

| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |
|---|---|---:|---:|---:|---:|---|
| `backend` | success | 4.0s | 16.0s | 57.0s | 77.0s | All Supabase SQL regressions (pgTAP) (27.0s) |
| `mobile-checks` | success | 2.0s | 14.0s | 23.0s | 40.0s | Component tests (jest-expo) (18.0s) |
| `fast-gate` | success | 2.0s | 12.0s | 21.0s | 35.0s | Fast gate (TypeScript 7, Oxlint type-aware, ESLint rules Oxlint lacks) (19.0s) |
| `formal-meta` | success | 26.0s | 16.0s | 14.0s | 32.0s | Run ./.github/actions/setup-mobile (11.0s) |
| `workflow-tooling` | success | 2.0s | 8.0s | 18.0s | 29.0s | Verify workflow tooling (18.0s) |
| `scope` | success | 1.0s | 7.0s | 0.0s | 9.0s | Run actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38 (4.0s) |
| `ci-required` | failure | 1.0s | 3.0s | 0.0s | 6.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (2.0s) |

</details>
<details><summary>perf/ci-va-no-cli (53278758407) per-job split</summary>

| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |
|---|---|---:|---:|---:|---:|---|
| `backend` | failure | 30.0s | 7.0s | 65.0s | 74.0s | Initialize containers (29.0s) |
| `fast-gate` | success | 34.0s | 16.0s | 27.0s | 46.0s | Fast gate (TypeScript 7, Oxlint type-aware, ESLint rules Oxlint lacks) (25.0s) |
| `mobile-checks` | success | 32.0s | 11.0s | 26.0s | 39.0s | Component tests (jest-expo) (20.0s) |
| `formal-meta` | success | 44.0s | 15.0s | 15.0s | 33.0s | Run ./.github/actions/setup-mobile (10.0s) |
| `workflow-tooling` | success | 36.0s | 6.0s | 16.0s | 23.0s | Verify workflow tooling (16.0s) |
| `scope` | success | 2.0s | 5.0s | 0.0s | 8.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (4.0s) |
| `ci-required` | failure | 2.0s | 4.0s | 1.0s | 8.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (3.0s) |

</details>

### Round 6 (node-tests fixed, 2-job native backend, 12 vs 14 shards, zero-cache) (budget: 60s, no_cache: true)

| Rank | Variant | SHA | Run | Result | Wall (trigger→ci-required) | Budget | Critical Job (wait/setup/run = total) | Slowest Step | Parallel Jobs / Start Spread |
|---:|---|---|---|---|---:|---|---|---|---|
| 1 | `perf/ci-v6b-14shards-lean` | `a48bb005` | [53279237197](https://github.com/Yupoer/hither_app/actions/runs/53279237197) | success | **108.0s** | OVER (+48.0s) | `node-tests (8)` (1.0s/15.0s/48.0s = **65.0s**) | node-tests (8): `Node tests shard 8/14` (48.0s) | 23 jobs / 82.0s |
| 2 | `perf/ci-v6a-2backend-12shards` | `414afdf2` | [53279237082](https://github.com/Yupoer/hither_app/actions/runs/53279237082) | success | **178.0s** | OVER (+118.0s) | `node-tests (8)` (58.0s/12.0s/62.0s = **77.0s**) | node-tests (8): `Node tests shard 8/12` (62.0s) | 21 jobs / 148.0s |

<details><summary>perf/ci-v6b-14shards-lean (53279237197) per-job split</summary>

| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |
|---|---|---:|---:|---:|---:|---|
| `node-tests (8)` | success | 1.0s | 15.0s | 48.0s | 65.0s | Node tests shard 8/14 (48.0s) |
| `node-tests (7)` | success | 2.0s | 15.0s | 46.0s | 65.0s | Node tests shard 7/14 (46.0s) |
| `node-tests (4)` | success | 2.0s | 12.0s | 47.0s | 60.0s | Node tests shard 4/14 (47.0s) |
| `node-tests (9)` | success | 2.0s | 14.0s | 43.0s | 60.0s | Node tests shard 9/14 (43.0s) |
| `node-tests (10)` | success | 2.0s | 17.0s | 40.0s | 60.0s | Node tests shard 10/14 (40.0s) |
| `node-tests (14)` | success | 5.0s | 18.0s | 41.0s | 60.0s | Node tests shard 14/14 (41.0s) |
| `node-tests (13)` | success | 2.0s | 15.0s | 40.0s | 59.0s | Node tests shard 13/14 (40.0s) |
| `node-tests (1)` | success | 2.0s | 15.0s | 36.0s | 53.0s | Node tests shard 1/14 (36.0s) |
| `node-tests (5)` | success | 2.0s | 15.0s | 34.0s | 53.0s | Node tests shard 5/14 (34.0s) |
| `node-tests (12)` | success | 1.0s | 13.0s | 38.0s | 53.0s | Node tests shard 12/14 (38.0s) |
| `node-tests (3)` | success | 2.0s | 13.0s | 36.0s | 51.0s | Node tests shard 3/14 (36.0s) |
| `fast-gate` | success | 2.0s | 17.0s | 26.0s | 47.0s | Fast gate (TypeScript 7, Oxlint type-aware, ESLint rules Oxlint lacks) (24.0s) |
| `node-tests (2)` | success | 2.0s | 15.0s | 30.0s | 47.0s | Node tests shard 2/14 (30.0s) |
| `backend-fast` | success | 2.0s | 12.0s | 29.0s | 45.0s | Isolated PGlite SQL regressions (16.0s) |
| `node-tests (6)` | success | 1.0s | 14.0s | 29.0s | 45.0s | Node tests shard 6/14 (29.0s) |
| `node-tests (11)` | success | 16.0s | 14.0s | 27.0s | 44.0s | Node tests shard 11/14 (27.0s) |
| `mobile-checks` | success | 2.0s | 15.0s | 22.0s | 40.0s | Component tests (jest-expo) (16.0s) |
| `backend` | success | 1.0s | 9.0s | 24.0s | 36.0s | All Supabase SQL regressions (pgTAP) (23.0s) |
| `formal-meta` | success | 2.0s | 17.0s | 16.0s | 36.0s | Run ./.github/actions/setup-mobile (11.0s) |
| `workflow-tooling` | success | 2.0s | 7.0s | 21.0s | 29.0s | Verify workflow tooling (21.0s) |
| `ci-required` | success | 2.0s | 8.0s | 2.0s | 12.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (3.0s) |
| `record-validated-tree` | success | 1.0s | 3.0s | 2.0s | 8.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (2.0s) |
| `scope` | success | 9.0s | 4.0s | 1.0s | 7.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (2.0s) |

</details>
<details><summary>perf/ci-v6a-2backend-12shards (53279237082) per-job split</summary>

| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |
|---|---|---:|---:|---:|---:|---|
| `node-tests (8)` | success | 58.0s | 12.0s | 62.0s | 77.0s | Node tests shard 8/12 (62.0s) |
| `node-tests (4)` | success | 50.0s | 11.0s | 59.0s | 73.0s | Node tests shard 4/12 (59.0s) |
| `node-tests (9)` | success | 52.0s | 18.0s | 48.0s | 69.0s | Node tests shard 9/12 (48.0s) |
| `node-tests (5)` | success | 62.0s | 15.0s | 46.0s | 63.0s | Node tests shard 5/12 (46.0s) |
| `node-tests (12)` | success | 51.0s | 13.0s | 45.0s | 60.0s | Node tests shard 12/12 (45.0s) |
| `node-tests (1)` | success | 59.0s | 14.0s | 42.0s | 59.0s | Node tests shard 1/12 (42.0s) |
| `node-tests (10)` | success | 76.0s | 17.0s | 37.0s | 57.0s | Node tests shard 10/12 (37.0s) |
| `node-tests (3)` | success | 78.0s | 19.0s | 34.0s | 55.0s | Node tests shard 3/12 (34.0s) |
| `node-tests (11)` | success | 46.0s | 13.0s | 39.0s | 54.0s | Node tests shard 11/12 (39.0s) |
| `node-tests (2)` | success | 60.0s | 16.0s | 35.0s | 53.0s | Node tests shard 2/12 (35.0s) |
| `node-tests (6)` | success | 57.0s | 14.0s | 33.0s | 50.0s | Node tests shard 6/12 (33.0s) |
| `backend` | success | 47.0s | 15.0s | 30.0s | 49.0s | All Supabase SQL regressions (pgTAP) (29.0s) |
| `fast-gate` | success | 40.0s | 14.0s | 30.0s | 45.0s | Fast gate (TypeScript 7, Oxlint type-aware, ESLint rules Oxlint lacks) (27.0s) |
| `node-tests (7)` | success | 46.0s | 11.0s | 28.0s | 40.0s | Node tests shard 7/12 (28.0s) |
| `formal-meta` | success | 28.0s | 17.0s | 17.0s | 37.0s | Verify location sync model and real source replay (12.0s) |
| `backend-fast` | success | 44.0s | 9.0s | 22.0s | 33.0s | Isolated PGlite SQL regressions (14.0s) |
| `mobile-checks` | success | 44.0s | 12.0s | 18.0s | 33.0s | Component tests (jest-expo) (12.0s) |
| `workflow-tooling` | success | 34.0s | 6.0s | 21.0s | 29.0s | Verify workflow tooling (21.0s) |
| `ci-required` | success | 2.0s | 7.0s | 1.0s | 10.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (3.0s) |
| `scope` | success | 11.0s | 8.0s | 0.0s | 9.0s | Run actions/setup-node@249970729cb0ef3589644e2896645e5dc5ba9c38 (3.0s) |
| `record-validated-tree` | success | 2.0s | 3.0s | 1.0s | 5.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (2.0s) |

</details>

### Round 7 (CI_SKIP_TOOLS, exact v6b Oxc timings, 2x eslint, 14 vs 15 shards + bg backend, zero-cache) (budget: 60s, no_cache: true)

| Rank | Variant | SHA | Run | Result | Wall (trigger→ci-required) | Budget | Critical Job (wait/setup/run = total) | Slowest Step | Parallel Jobs / Start Spread |
|---:|---|---|---|---|---:|---|---|---|---|
| 1 | `perf/ci-v7a-skip-tools-rebalance` | `d1a01ee0` | [53279787767](https://github.com/Yupoer/hither_app/actions/runs/53279787767) | success | **107.0s** | OVER (+47.0s) | `node-tests (10)` (2.0s/19.0s/51.0s = **73.0s**) | node-tests (10): `Node tests shard 10/14` (51.0s) | 23 jobs / 89.0s |
| 2 | `perf/ci-v7b-15shards-singlebg` | `98387656` | [53279787809](https://github.com/Yupoer/hither_app/actions/runs/53279787809) | success | **180.0s** | OVER (+120.0s) | `node-tests (2)` (63.0s/17.0s/41.0s = **61.0s**) | node-tests (11): `Node tests shard 11/15` (42.0s) | 23 jobs / 152.0s |

<details><summary>perf/ci-v7a-skip-tools-rebalance (53279787767) per-job split</summary>

| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |
|---|---|---:|---:|---:|---:|---|
| `node-tests (10)` | success | 2.0s | 19.0s | 51.0s | 73.0s | Node tests shard 10/14 (51.0s) |
| `node-tests (2)` | success | 2.0s | 17.0s | 43.0s | 63.0s | Node tests shard 2/14 (43.0s) |
| `node-tests (7)` | success | 7.0s | 14.0s | 45.0s | 63.0s | Node tests shard 7/14 (45.0s) |
| `node-tests (9)` | success | 2.0s | 12.0s | 47.0s | 62.0s | Node tests shard 9/14 (47.0s) |
| `node-tests (4)` | success | 3.0s | 20.0s | 39.0s | 61.0s | Node tests shard 4/14 (39.0s) |
| `node-tests (8)` | success | 2.0s | 18.0s | 36.0s | 58.0s | Node tests shard 8/14 (36.0s) |
| `node-tests (13)` | success | 2.0s | 16.0s | 41.0s | 58.0s | Node tests shard 13/14 (41.0s) |
| `node-tests (1)` | success | 11.0s | 11.0s | 45.0s | 58.0s | Node tests shard 1/14 (45.0s) |
| `node-tests (11)` | success | 2.0s | 13.0s | 40.0s | 55.0s | Node tests shard 11/14 (40.0s) |
| `node-tests (3)` | success | 10.0s | 17.0s | 32.0s | 53.0s | Node tests shard 3/14 (32.0s) |
| `node-tests (5)` | success | 18.0s | 18.0s | 25.0s | 46.0s | Node tests shard 5/14 (25.0s) |
| `backend-fast` | success | 3.0s | 10.0s | 29.0s | 43.0s | Isolated PGlite SQL regressions (16.0s) |
| `backend` | success | 2.0s | 8.0s | 31.0s | 43.0s | All Supabase SQL regressions (pgTAP) (31.0s) |
| `node-tests (12)` | success | 6.0s | 10.0s | 31.0s | 43.0s | Node tests shard 12/14 (31.0s) |
| `fast-gate` | success | 2.0s | 15.0s | 24.0s | 41.0s | Fast gate (TypeScript 7, Oxlint type-aware, ESLint rules Oxlint lacks) (21.0s) |
| `node-tests (14)` | success | 13.0s | 12.0s | 28.0s | 41.0s | Node tests shard 14/14 (28.0s) |
| `node-tests (6)` | success | 2.0s | 12.0s | 25.0s | 38.0s | Node tests shard 6/14 (25.0s) |
| `mobile-checks` | success | 2.0s | 12.0s | 24.0s | 37.0s | Component tests (jest-expo) (18.0s) |
| `workflow-tooling` | success | 2.0s | 8.0s | 17.0s | 29.0s | Verify workflow tooling (17.0s) |
| `formal-meta` | success | 2.0s | 12.0s | 14.0s | 28.0s | Verify location sync model and real source replay (9.0s) |
| `ci-required` | success | 2.0s | 6.0s | 4.0s | 12.0s | Merge shards and verify evidence (4.0s) |
| `scope` | success | 1.0s | 3.0s | 1.0s | 7.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (2.0s) |
| `record-validated-tree` | success | 2.0s | 2.0s | 1.0s | 5.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (2.0s) |

</details>
<details><summary>perf/ci-v7b-15shards-singlebg (53279787809) per-job split</summary>

| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |
|---|---|---:|---:|---:|---:|---|
| `node-tests (2)` | success | 63.0s | 17.0s | 41.0s | 61.0s | Node tests shard 2/15 (41.0s) |
| `node-tests (11)` | success | 56.0s | 16.0s | 42.0s | 60.0s | Node tests shard 11/15 (42.0s) |
| `node-tests (1)` | success | 62.0s | 13.0s | 41.0s | 57.0s | Node tests shard 1/15 (41.0s) |
| `node-tests (13)` | success | 45.0s | 13.0s | 37.0s | 53.0s | Node tests shard 13/15 (37.0s) |
| `node-tests (10)` | success | 60.0s | 16.0s | 35.0s | 53.0s | Node tests shard 10/15 (35.0s) |
| `node-tests (12)` | success | 55.0s | 18.0s | 32.0s | 52.0s | Node tests shard 12/15 (32.0s) |
| `node-tests (9)` | success | 64.0s | 18.0s | 30.0s | 51.0s | Node tests shard 9/15 (30.0s) |
| `node-tests (7)` | success | 47.0s | 14.0s | 33.0s | 48.0s | Node tests shard 7/15 (33.0s) |
| `node-tests (3)` | success | 56.0s | 20.0s | 24.0s | 48.0s | Node tests shard 3/15 (24.0s) |
| `node-tests (8)` | success | 41.0s | 17.0s | 28.0s | 48.0s | Node tests shard 8/15 (28.0s) |
| `node-tests (6)` | success | 55.0s | 15.0s | 29.0s | 47.0s | Node tests shard 6/15 (29.0s) |
| `backend` | success | 31.0s | 10.0s | 33.0s | 46.0s | All Supabase SQL regressions (pgTAP) (29.0s) |
| `node-tests (15)` | success | 63.0s | 18.0s | 25.0s | 46.0s | Node tests shard 15/15 (25.0s) |
| `node-tests (14)` | success | 56.0s | 13.0s | 30.0s | 46.0s | Node tests shard 14/15 (30.0s) |
| `mobile-checks` | success | 31.0s | 15.0s | 23.0s | 42.0s | Component tests (jest-expo) (17.0s) |
| `node-tests (4)` | success | 57.0s | 14.0s | 22.0s | 38.0s | Node tests shard 4/15 (22.0s) |
| `node-tests (5)` | success | 52.0s | 12.0s | 21.0s | 35.0s | Node tests shard 5/15 (21.0s) |
| `fast-gate` | success | 22.0s | 14.0s | 18.0s | 33.0s | Fast gate (TypeScript 7, Oxlint type-aware, ESLint rules Oxlint lacks) (16.0s) |
| `formal-meta` | success | 22.0s | 14.0s | 16.0s | 33.0s | Verify location sync model and real source replay (10.0s) |
| `workflow-tooling` | success | 46.0s | 11.0s | 18.0s | 33.0s | Verify workflow tooling (18.0s) |
| `ci-required` | success | 16.0s | 6.0s | 4.0s | 11.0s | Merge shards and verify evidence (4.0s) |
| `scope` | success | 6.0s | 5.0s | 2.0s | 10.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (3.0s) |
| `record-validated-tree` | success | 1.0s | 3.0s | 1.0s | 6.0s | Set up job (1.0s) |

</details>

### Round 8 Wave 1 (split >20s, <=3s ci-required, 15w1 vs 8w2, zero-cache) (budget: 60s, no_cache: true)

| Rank | Variant | SHA | Run | Result | Wall (trigger→ci-required) | Budget | Critical Job (wait/setup/run = total) | Slowest Step | Parallel Jobs / Start Spread |
|---:|---|---|---|---|---:|---|---|---|---|
| 1 | `perf/ci-v8c-8fat-w2` | `e6da10f5` | [53282126435](https://github.com/Yupoer/hither_app/actions/runs/53282126435) | failure | **110.0s** | OVER (+50.0s) | `node-tests (4)` (1.0s/16.0s/51.0s = **69.0s**) | node-tests (1): `Node tests shard 1/8` (52.0s) | 15 jobs / 96.0s |
| 2 | `perf/ci-v8a-split-lean` | `2708de48` | [53282126799](https://github.com/Yupoer/hither_app/actions/runs/53282126799) | failure | **144.0s** | OVER (+84.0s) | `node-tests (6)` (41.0s/14.0s/44.0s = **60.0s**) | node-tests (2): `Node tests shard 2/15` (45.0s) | 22 jobs / 113.0s |

<details><summary>perf/ci-v8c-8fat-w2 (53282126435) per-job split</summary>

| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |
|---|---|---:|---:|---:|---:|---|
| `node-tests (4)` | cancelled | 1.0s | 16.0s | 51.0s | 69.0s | Node tests shard 4/8 (51.0s) |
| `node-tests (2)` | cancelled | 3.0s | 18.0s | 48.0s | 69.0s | Node tests shard 2/8 (48.0s) |
| `node-tests (1)` | cancelled | 1.0s | 11.0s | 52.0s | 66.0s | Node tests shard 1/8 (52.0s) |
| `node-tests (6)` | cancelled | 2.0s | 13.0s | 50.0s | 66.0s | Node tests shard 6/8 (50.0s) |
| `backend` | success | 2.0s | 16.0s | 39.0s | 60.0s | All Supabase SQL regressions (pgTAP) (35.0s) |
| `node-tests (3)` | failure | 2.0s | 19.0s | 36.0s | 59.0s | Node tests shard 3/8 (36.0s) |
| `node-tests (8)` | success | 1.0s | 12.0s | 41.0s | 56.0s | Node tests shard 8/8 (41.0s) |
| `node-tests (5)` | success | 1.0s | 11.0s | 38.0s | 51.0s | Node tests shard 5/8 (38.0s) |
| `node-tests (7)` | cancelled | 14.0s | 16.0s | 30.0s | 50.0s | Node tests shard 7/8 (30.0s) |
| `mobile-checks` | success | 2.0s | 13.0s | 24.0s | 39.0s | Component tests (jest-expo) (19.0s) |
| `formal-meta` | success | 21.0s | 19.0s | 14.0s | 37.0s | Run ./.github/actions/setup-mobile (12.0s) |
| `fast-gate` | success | 18.0s | 16.0s | 17.0s | 37.0s | Fast gate (TypeScript 7, Oxlint type-aware, ESLint rules Oxlint lacks) (15.0s) |
| `workflow-tooling` | success | 2.0s | 7.0s | 19.0s | 29.0s | Verify workflow tooling (19.0s) |
| `scope` | success | 2.0s | 2.0s | 1.0s | 6.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (2.0s) |
| `ci-required` | failure | 21.0s | 0.0s | 2.0s | 3.0s | Require every applicable gate (no checkout) (2.0s) |

</details>
<details><summary>perf/ci-v8a-split-lean (53282126799) per-job split</summary>

| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |
|---|---|---:|---:|---:|---:|---|
| `node-tests (6)` | cancelled | 41.0s | 14.0s | 44.0s | 60.0s | Node tests shard 6/15 (44.0s) |
| `node-tests (5)` | success | 2.0s | 12.0s | 43.0s | 59.0s | Node tests shard 5/15 (43.0s) |
| `node-tests (7)` | cancelled | 49.0s | 11.0s | 44.0s | 59.0s | Node tests shard 7/15 (44.0s) |
| `backend` | success | 1.0s | 16.0s | 37.0s | 56.0s | All Supabase SQL regressions (pgTAP) (33.0s) |
| `node-tests (4)` | success | 24.0s | 16.0s | 36.0s | 55.0s | Node tests shard 4/15 (36.0s) |
| `node-tests (2)` | failure | 37.0s | 9.0s | 45.0s | 55.0s | Node tests shard 2/15 (45.0s) |
| `node-tests (11)` | cancelled | 42.0s | 20.0s | 32.0s | 55.0s | Node tests shard 11/15 (32.0s) |
| `node-tests (3)` | cancelled | 44.0s | 15.0s | 34.0s | 51.0s | Node tests shard 3/15 (34.0s) |
| `node-tests (12)` | cancelled | 45.0s | 12.0s | 35.0s | 50.0s | Node tests shard 12/15 (35.0s) |
| `node-tests (14)` | success | 41.0s | 12.0s | 33.0s | 48.0s | Node tests shard 14/15 (33.0s) |
| `node-tests (9)` | cancelled | 63.0s | 19.0s | 23.0s | 46.0s | Node tests shard 9/15 (23.0s) |
| `node-tests (13)` | success | 30.0s | 11.0s | 32.0s | 45.0s | Node tests shard 13/15 (32.0s) |
| `node-tests (10)` | success | 41.0s | 12.0s | 30.0s | 43.0s | Node tests shard 10/15 (30.0s) |
| `fast-gate` | success | 2.0s | 14.0s | 25.0s | 41.0s | Fast gate (TypeScript 7, Oxlint type-aware, ESLint rules Oxlint lacks) (23.0s) |
| `node-tests (15)` | success | 40.0s | 13.0s | 26.0s | 41.0s | Node tests shard 15/15 (26.0s) |
| `mobile-checks` | success | 1.0s | 13.0s | 23.0s | 39.0s | Component tests (jest-expo) (18.0s) |
| `node-tests (1)` | success | 1.0s | 10.0s | 26.0s | 39.0s | Node tests shard 1/15 (26.0s) |
| `formal-meta` | success | 10.0s | 17.0s | 17.0s | 38.0s | Run ./.github/actions/setup-mobile (10.0s) |
| `node-tests (8)` | success | 47.0s | 11.0s | 24.0s | 36.0s | Node tests shard 8/15 (24.0s) |
| `workflow-tooling` | success | 1.0s | 4.0s | 21.0s | 28.0s | Verify workflow tooling (21.0s) |
| `scope` | success | 13.0s | 3.0s | 3.0s | 9.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (2.0s) |
| `ci-required` | failure | 2.0s | 0.0s | 1.0s | 2.0s | Require every applicable gate (no checkout) (1.0s) |

</details>

### Round 8 Wave 2 (GHCR prebuilt image, COLD pull, zero-cache) (budget: 60s, no_cache: true)

| Rank | Variant | SHA | Run | Result | Wall (trigger→ci-required) | Budget | Critical Job (wait/setup/run = total) | Slowest Step | Parallel Jobs / Start Spread |
|---:|---|---|---|---|---:|---|---|---|---|
| 1 | `perf/ci-v8b-ghcr-image` | `c69596bc` | [53282414069](https://github.com/Yupoer/hither_app/actions/runs/53282414069) | failure | **89.0s** | OVER (+29.0s) | `backend` (2.0s/15.0s/32.0s = **51.0s**) | node-tests (10): `Initialize containers` (37.0s) | 22 jobs / 72.0s |

<details><summary>perf/ci-v8b-ghcr-image (53282414069) per-job split</summary>

| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |
|---|---|---:|---:|---:|---:|---|
| `backend` | success | 2.0s | 15.0s | 32.0s | 51.0s | All Supabase SQL regressions (pgTAP) (29.0s) |
| `formal-meta` | success | 3.0s | 23.0s | 22.0s | 47.0s | Run ./.github/actions/setup-mobile (14.0s) |
| `fast-gate` | success | 3.0s | 14.0s | 27.0s | 45.0s | Fast gate (TypeScript 7, Oxlint type-aware, ESLint rules Oxlint lacks) (24.0s) |
| `node-tests (10)` | cancelled | 2.0s | 1.0s | 37.0s | 41.0s | Initialize containers (37.0s) |
| `node-tests (12)` | cancelled | 2.0s | 2.0s | 35.0s | 41.0s | Initialize containers (35.0s) |
| `node-tests (8)` | cancelled | 2.0s | 1.0s | 37.0s | 41.0s | Initialize containers (37.0s) |
| `node-tests (2)` | cancelled | 2.0s | 2.0s | 35.0s | 40.0s | Initialize containers (35.0s) |
| `node-tests (6)` | cancelled | 2.0s | 3.0s | 34.0s | 40.0s | Initialize containers (33.0s) |
| `node-tests (5)` | cancelled | 2.0s | 1.0s | 36.0s | 40.0s | Initialize containers (36.0s) |
| `node-tests (3)` | cancelled | 2.0s | 4.0s | 34.0s | 40.0s | Initialize containers (34.0s) |
| `node-tests (4)` | cancelled | 2.0s | 2.0s | 35.0s | 40.0s | Initialize containers (35.0s) |
| `node-tests (1)` | cancelled | 2.0s | 1.0s | 36.0s | 40.0s | Initialize containers (36.0s) |
| `node-tests (11)` | cancelled | 2.0s | 1.0s | 36.0s | 40.0s | Initialize containers (36.0s) |
| `node-tests (9)` | cancelled | 3.0s | 0.0s | 36.0s | 39.0s | Initialize containers (36.0s) |
| `node-tests (15)` | cancelled | 3.0s | 1.0s | 36.0s | 39.0s | Initialize containers (36.0s) |
| `node-tests (14)` | cancelled | 3.0s | 2.0s | 36.0s | 39.0s | Initialize containers (36.0s) |
| `node-tests (7)` | cancelled | 2.0s | 3.0s | 32.0s | 38.0s | Initialize containers (31.0s) |
| `node-tests (13)` | failure | 2.0s | 3.0s | 32.0s | 38.0s | Initialize containers (32.0s) |
| `mobile-checks` | success | 17.0s | 16.0s | 19.0s | 37.0s | Component tests (jest-expo) (14.0s) |
| `workflow-tooling` | success | 2.0s | 7.0s | 17.0s | 27.0s | Verify workflow tooling (17.0s) |
| `scope` | success | 2.0s | 3.0s | 1.0s | 6.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (2.0s) |
| `ci-required` | failure | 14.0s | 0.0s | 1.0s | 5.0s | Require every applicable gate (no checkout) (1.0s) |

</details>

### Round 9 (v8a fixed, uncontended, zero-cache) (budget: 60s, no_cache: true)

| Rank | Variant | SHA | Run | Result | Wall (trigger→ci-required) | Budget | Critical Job (wait/setup/run = total) | Slowest Step | Parallel Jobs / Start Spread |
|---:|---|---|---|---|---:|---|---|---|---|
| 1 | `perf/ci-v8a-split-lean` | `b76ac59a` | [53282774391](https://github.com/Yupoer/hither_app/actions/runs/53282774391) | success | **90.0s** | OVER (+30.0s) | `node-tests (2)` (2.0s/10.0s/59.0s = **70.0s**) | node-tests (2): `Node tests shard 2/15` (59.0s) | 22 jobs / 77.0s |

<details><summary>perf/ci-v8a-split-lean (53282774391) per-job split</summary>

| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |
|---|---|---:|---:|---:|---:|---|
| `node-tests (2)` | success | 2.0s | 10.0s | 59.0s | 70.0s | Node tests shard 2/15 (59.0s) |
| `node-tests (4)` | success | 2.0s | 15.0s | 45.0s | 61.0s | Node tests shard 4/15 (45.0s) |
| `node-tests (7)` | success | 2.0s | 11.0s | 49.0s | 61.0s | Node tests shard 7/15 (49.0s) |
| `node-tests (14)` | success | 2.0s | 16.0s | 41.0s | 60.0s | Node tests shard 14/15 (41.0s) |
| `node-tests (9)` | success | 2.0s | 16.0s | 42.0s | 59.0s | Node tests shard 9/15 (42.0s) |
| `node-tests (10)` | success | 2.0s | 11.0s | 44.0s | 58.0s | Node tests shard 10/15 (44.0s) |
| `node-tests (6)` | success | 2.0s | 12.0s | 42.0s | 57.0s | Node tests shard 6/15 (42.0s) |
| `node-tests (5)` | success | 2.0s | 14.0s | 38.0s | 55.0s | Node tests shard 5/15 (38.0s) |
| `node-tests (15)` | success | 2.0s | 16.0s | 36.0s | 53.0s | Node tests shard 15/15 (36.0s) |
| `backend` | success | 2.0s | 13.0s | 36.0s | 52.0s | All Supabase SQL regressions (pgTAP) (32.0s) |
| `node-tests (1)` | success | 2.0s | 11.0s | 37.0s | 50.0s | Node tests shard 1/15 (37.0s) |
| `node-tests (13)` | success | 2.0s | 13.0s | 33.0s | 50.0s | Node tests shard 13/15 (33.0s) |
| `node-tests (11)` | success | 2.0s | 15.0s | 30.0s | 47.0s | Node tests shard 11/15 (30.0s) |
| `node-tests (3)` | success | 18.0s | 16.0s | 28.0s | 47.0s | Node tests shard 3/15 (28.0s) |
| `node-tests (12)` | success | 14.0s | 15.0s | 28.0s | 47.0s | Node tests shard 12/15 (28.0s) |
| `fast-gate` | success | 2.0s | 18.0s | 22.0s | 42.0s | Fast gate (TypeScript 7, Oxlint type-aware, ESLint rules Oxlint lacks) (20.0s) |
| `node-tests (8)` | success | 2.0s | 10.0s | 31.0s | 42.0s | Node tests shard 8/15 (31.0s) |
| `mobile-checks` | success | 2.0s | 11.0s | 25.0s | 38.0s | Component tests (jest-expo) (17.0s) |
| `formal-meta` | success | 2.0s | 13.0s | 20.0s | 36.0s | Verify location sync model and real source replay (12.0s) |
| `workflow-tooling` | success | 2.0s | 9.0s | 21.0s | 33.0s | Verify workflow tooling (21.0s) |
| `scope` | success | 2.0s | 2.0s | 1.0s | 6.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (2.0s) |
| `ci-required` | success | 2.0s | 0.0s | 0.0s | 2.0s | (none) (0.0s) |

</details>

### Round 10 (exact R9 timings + map part2/part3 split, zero-cache) (budget: 60s, no_cache: true)

| Rank | Variant | SHA | Run | Result | Wall (trigger→ci-required) | Budget | Critical Job (wait/setup/run = total) | Slowest Step | Parallel Jobs / Start Spread |
|---:|---|---|---|---|---:|---|---|---|---|
| 1 | `perf/ci-v8a-split-lean` | `c59e1486` | [53283074936](https://github.com/Yupoer/hither_app/actions/runs/53283074936) | success | **101.0s** | OVER (+41.0s) | `node-tests (7)` (2.0s/14.0s/45.0s = **62.0s**) | node-tests (1): `Node tests shard 1/15` (45.0s) | 22 jobs / 69.0s |

<details><summary>perf/ci-v8a-split-lean (53283074936) per-job split</summary>

| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |
|---|---|---:|---:|---:|---:|---|
| `node-tests (7)` | success | 2.0s | 14.0s | 45.0s | 62.0s | Node tests shard 7/15 (45.0s) |
| `node-tests (1)` | success | 2.0s | 13.0s | 45.0s | 61.0s | Node tests shard 1/15 (45.0s) |
| `node-tests (6)` | success | 2.0s | 18.0s | 36.0s | 57.0s | Node tests shard 6/15 (36.0s) |
| `backend` | success | 2.0s | 12.0s | 35.0s | 51.0s | All Supabase SQL regressions (pgTAP) (31.0s) |
| `node-tests (14)` | success | 2.0s | 12.0s | 36.0s | 51.0s | Node tests shard 14/15 (36.0s) |
| `node-tests (3)` | success | 2.0s | 14.0s | 34.0s | 50.0s | Node tests shard 3/15 (34.0s) |
| `node-tests (10)` | success | 2.0s | 12.0s | 36.0s | 50.0s | Node tests shard 10/15 (36.0s) |
| `node-tests (8)` | success | 3.0s | 12.0s | 36.0s | 50.0s | Node tests shard 8/15 (36.0s) |
| `node-tests (13)` | success | 2.0s | 12.0s | 34.0s | 48.0s | Node tests shard 13/15 (34.0s) |
| `node-tests (2)` | success | 2.0s | 11.0s | 33.0s | 46.0s | Node tests shard 2/15 (33.0s) |
| `node-tests (9)` | success | 13.0s | 12.0s | 31.0s | 45.0s | Node tests shard 9/15 (31.0s) |
| `node-tests (12)` | success | 2.0s | 12.0s | 29.0s | 44.0s | Node tests shard 12/15 (29.0s) |
| `mobile-checks` | success | 2.0s | 14.0s | 25.0s | 43.0s | Component tests (jest-expo) (19.0s) |
| `node-tests (11)` | success | 2.0s | 8.0s | 31.0s | 43.0s | Node tests shard 11/15 (31.0s) |
| `node-tests (4)` | success | 2.0s | 13.0s | 26.0s | 42.0s | Node tests shard 4/15 (26.0s) |
| `node-tests (5)` | success | 13.0s | 12.0s | 27.0s | 42.0s | Node tests shard 5/15 (27.0s) |
| `node-tests (15)` | success | 2.0s | 9.0s | 28.0s | 40.0s | Node tests shard 15/15 (28.0s) |
| `fast-gate` | success | 16.0s | 17.0s | 17.0s | 38.0s | Fast gate (TypeScript 7, Oxlint type-aware, ESLint rules Oxlint lacks) (14.0s) |
| `workflow-tooling` | success | 14.0s | 11.0s | 19.0s | 34.0s | Verify workflow tooling (19.0s) |
| `formal-meta` | success | 2.0s | 12.0s | 15.0s | 30.0s | Verify location sync model and real source replay (9.0s) |
| `scope` | success | 2.0s | 5.0s | 1.0s | 8.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (3.0s) |
| `ci-required` | success | 2.0s | 0.0s | 1.0s | 4.0s | Require every applicable gate (no checkout) (1.0s) |

</details>

### Round 9 (4 Radical Architecture Variants: `v11a`–`v11d`)

目標：每個變體至少追求 25% 以上零快取 wall time 降幅；失敗的想法家族直接淘汰，不做微調重試。

| Variant | Branch | SHA | Run | Result | Key Measurement | Outcome / Disposition |
|---|---|---|---|---|---|---|
| `v11a` (`bun test` runner) | `perf/ci-v11a-bun-test` | `2394c094` | [53287050819](https://github.com/Yupoer/hither_app/actions/runs/53287050819) | cancelled (`bun-pure-bench` failure 17s) | 318/496 (64%) 測試檔依賴 Jest（`jest.mock` 240 檔欠缺每檔隔離、`resetModules` 20、`isolateModules` 8、`advanceTimersByTimeAsync` 21、RN/Expo Flow）；其餘 178 純檔於本機仍 6 檔 8 failures 且耗時 90.44s；CI 上 `run-bun-pure-tests.mjs` 用了 Bun-only `import.meta.dir` 卻由 `node` 執行而失敗 | **DROPPED FAMILY**（無法承擔主體 Node 套件，混跑反而更慢） |
| `v11b` (Headless root-cause speedup) | `perf/ci-v11b-headless-fast` | `172ae7a6` (pre-fix `e129704a`) | [53287188201](https://github.com/Yupoer/hither_app/actions/runs/53287188201) (`e129704a`: [53286827460](https://github.com/Yupoer/hither_app/actions/runs/53286827460)) | **success** (99.0s push, 15/15 shards PASS) | **`headlessTokyoTripScenario`: 39.87s → 19.591s (-51%)**（本機 54.4s → 28.61s）；`node-tests (1)` Jest `Time:` 48s → 23.525s；`headlessTeamSwitchLifecycle`: 31.58s → 24.277s (-23%)；修正 `headlessScenario.test.ts` `describe.each` 誤包導致的 +1 重複測試（GitHub log 實證 **496 suites / 4,519 tests**）；`e129704a` 初版因跨 realm `Array` 失敗於 `headlessMapServiceScenario.test.ts`，在 `172ae7a6` 以 `toRealm` 修復 | **WINNER**（合入 Round 10） |
| `v11c` (4 fat domain jobs) | `perf/ci-v11c-fat-domain-jobs` | `1609237b` | [53286827927](https://github.com/Yupoer/hither_app/actions/runs/53286827927) | cancelled (276.0s) | 單一 fat `node` job (`--maxWorkers=2`) 執行超過 187s 仍未完成（取消釋放 runner）；`gate` 10s failure（舊 job 名稱契約）、`components` 42s、`backend` 66s | **DROPPED FAMILY**（單一 fat Node job 遠慢於水平分片） |
| `v11d` (PGlite pgTAP + native PG 18) | `perf/ci-v11d-backend-pglite` | `693e9fb0` | [53286827351](https://github.com/Yupoer/hither_app/actions/runs/53286827351) | failure (run) / **`backend` success 44.0s** | `@electric-sql/pglite@0.5.8` + `@electric-sql/pglite-pgtap@0.1.4` 跑完 **58/59 pgTAP 檔 / 1,048 TAP assertions** 僅 **12.48s**（零 Docker、零 Supabase CLI）；僅 `daily_accommodations_expiry_leader.test.sql` (28 assertions) + 2 個 concurrency `.mjs` 走 runner 內建 PG 18（`dblink=0s`, `concurrency=2s`）。總 run 失敗僅因 `ci-local.mjs`、`test_ci_trigger_matrix.py`、`kickGroupMember.test.ts` 仍檢查舊 `supabase test db` 字串 | **WINNER**（合入 Round 10，並改 1-shot migration + 從 `pgtap.tar.gz` 直接解壓取代 27s `apt-get`） |

### Round 10 (Final Combined Winner & p50 Zero-Cache Verification)

Round 10 結合 Round 9 兩大贏家（`v11b` headless 根因加速 + `4519` 測試數修復、`v11d` PGlite pgTAP + native PG 18），加上：
- 移除 `fast-gate` / `workflow-tooling` / `node-tests` / `formal-meta` / `mobile-checks` / `backend` 對 `scope` 的串列依賴，所有 job 於 **`t=0` 與 `scope` 同步啟動**（`ci-required` 仍強制所有被選中的 gate 必須 `success`；`formal-meta` 在 `full=true` / `master` 維持完整 TLA+ 驗證）。
- `backend` 使用 1-shot 串接 `psql` migrations（每檔後 `RESET ROLE; RESET search_path;`）並直接由已下載的 `@electric-sql/pglite-pgtap/dist/pgtap.tar.gz` 解壓純 SQL 檔至 `/usr/share/postgresql/${pg_ver}/extension`（`extract pgtap=0s`，省去 **27s `apt-get`**），並加入 `dblink.tap` `not ok` / `ok 28` 斷言守衛。
- 更新 `apps/mobile/test/shard-timings.json` 為 `53287188201` 全 31 個 `>=5s` 檔的實測時間。

#### Round 10 中間失敗紀錄（`--jest-max-workers 2` 淘汰）

| Candidate | SHA | Runs | Result | p50 Wall (Min–Max) | Failure Root Cause & Decision |
|---|---|---|---|---:|---|
| `perf/ci-v12a-sub60` (`13 shards × 2 workers`, 含 `apt-get`) | `5ecb37d7` | [53288375053](https://github.com/Yupoer/hither_app/actions/runs/53288375053) (push) | failure | 83.0s | `kickGroupMember.test.ts` 仍檢查舊 `supabase test db` 字串；同時揭露 `apt-get install postgresql-18-pgtap` 單步佔 **27s**（`1-shot migrations=1s`、`dblink=0s`、`concurrency=1s`、`PGlite pgTAP=14s`） |
| `perf/ci-v12a-sub60` (`13 shards × 2 workers`, 零 `apt-get`) | `461c1e86` | Cold: [53288786998](https://github.com/Yupoer/hither_app/actions/runs/53288786998)=69.0s✗, [53288940521](https://github.com/Yupoer/hither_app/actions/runs/53288940521)=73.0s✓, [53289102817](https://github.com/Yupoer/hither_app/actions/runs/53289102817)=66.0s✗<br>Push: [53288625438](https://github.com/Yupoer/hither_app/actions/runs/53288625438)=68.0s✓<br>Warm: [53289254735](https://github.com/Yupoer/hither_app/actions/runs/53289254735)=63.0s✓ | **FAIL (1/3 cold)** | **69.0s** (66.0s–73.0s)<br>Warm: **63.0s** | **DROPPED `--jest-max-workers 2`**：`backend` 成功壓至 **33–42s**，但 2 個 Jest worker 同跑多個 spawn `worker_threads` 的 headless 測試在免費 runner 上造成 CPU 搶佔與 wall-clock deadline flake（`53288786998` `headlessD6NavigationScenario.test.ts` `waitFor` 逾時、`53289102817` `headlessPublicProfiles.test.ts` `Exit peer deadline`）。遵守「不加寬 timeout、不重試」硬規則，退回 `--jest-max-workers 1` 並調整為 **14 shards**（`t=0` 剛好 **20** 個並行 job = 免費額度上限） |

#### Round 10 Final Verified (`perf/tests-jest-oxc`, `ca50348a`, `14 shards × 1 worker`, budget: 60s)

| Mode | Branch | SHA | Pass | p50 Wall | Min–Max | Runs | Budget | Median Critical Job (wait/setup/run = total) | Slowest Step | Jobs / Spread |
|---|---|---|---:|---:|---|---|---|---|---|---|
| **Zero-cache (3 runs)** (`full=true, no_cache=true`) | `perf/tests-jest-oxc` | `ca50348a` | **3/3 PASS** | **74.0s** | 71.0s–80.0s | [53289923464](https://github.com/Yupoer/hither_app/actions/runs/53289923464)=74.0s, [53290076589](https://github.com/Yupoer/hither_app/actions/runs/53290076589)=80.0s, [53290244790](https://github.com/Yupoer/hither_app/actions/runs/53290244790)=71.0s | OVER (+14.0s) | `node-tests (13)` (2.0s/16.0s/41.0s = **60.0s**) | `node-tests (12)`: `Node tests shard 12/14` (46.0s) | 21 / 72.0s |
| **Warm full** (`full=true, no_cache=false`) | `perf/tests-jest-oxc` | `ca50348a` | **PASS** | **66.0s** | 66.0s | [53290432911](https://github.com/Yupoer/hither_app/actions/runs/53290432911)=66.0s | OVER (+6.0s) | `node-tests (4)` (1.0s/12.0s/43.0s = **59.0s**) | `node-tests (13)`: `Node tests shard 13/14` (45.0s) | 21 / 64.0s |
| **Branch push** (`push`) | `perf/tests-jest-oxc` | `ca50348a` | **PASS** | **87.0s** | 87.0s | [53289507630](https://github.com/Yupoer/hither_app/actions/runs/53289507630)=87.0s | — | *(與取消中的 `v12a` push 同時觸發)* | — | 21 |

<details><summary>perf/tests-jest-oxc median zero-cache run (53289923464, 74.0s) per-job split</summary>

| Job | Conclusion | Wait | Setup | Run | Total | Slowest Step |
|---|---|---:|---:|---:|---:|---|
| `node-tests (13)` | success | 2.0s | 16.0s | 41.0s | 60.0s | Node tests shard 13/14 (41.0s) |
| `node-tests (12)` | success | 2.0s | 10.0s | 46.0s | 59.0s | Node tests shard 12/14 (46.0s) |
| `node-tests (7)` | success | 2.0s | 10.0s | 43.0s | 55.0s | Node tests shard 7/14 (43.0s) |
| `node-tests (5)` | success | 2.0s | 11.0s | 42.0s | 54.0s | Node tests shard 5/14 (42.0s) |
| `node-tests (3)` | success | 2.0s | 12.0s | 39.0s | 54.0s | Node tests shard 3/14 (39.0s) |
| `node-tests (2)` | success | 2.0s | 11.0s | 40.0s | 52.0s | Node tests shard 2/14 (40.0s) |
| `node-tests (6)` | success | 2.0s | 15.0s | 32.0s | 50.0s | Node tests shard 6/14 (32.0s) |
| `node-tests (10)` | success | 2.0s | 11.0s | 36.0s | 49.0s | Node tests shard 10/14 (36.0s) |
| `node-tests (1)` | success | 2.0s | 15.0s | 30.0s | 48.0s | Node tests shard 1/14 (30.0s) |
| `node-tests (11)` | success | 22.0s | 19.0s | 25.0s | 46.0s | Node tests shard 11/14 (25.0s) |
| `node-tests (4)` | success | 1.0s | 11.0s | 32.0s | 45.0s | Node tests shard 4/14 (32.0s) |
| `node-tests (9)` | success | 10.0s | 12.0s | 29.0s | 45.0s | Node tests shard 9/14 (29.0s) |
| `fast-gate` | success | 2.0s | 14.0s | 27.0s | 44.0s | Fast gate (TypeScript 7, Oxlint type-aware, ESLint rules Oxlint lacks) (24.0s) |
| `node-tests (8)` | success | 2.0s | 14.0s | 28.0s | 43.0s | Node tests shard 8/14 (28.0s) |
| `backend` | success | 2.0s | 9.0s | 27.0s | 40.0s | All Supabase SQL regressions (PGlite pgTAP + native PostgreSQL dblink/concurrency) (24.0s) |
| `node-tests (14)` | success | 1.0s | 13.0s | 24.0s | 40.0s | Node tests shard 14/14 (24.0s) |
| `formal-meta` | success | 1.0s | 15.0s | 18.0s | 35.0s | Verify location sync model and real source replay (13.0s) |
| `mobile-checks` | success | 10.0s | 16.0s | 17.0s | 35.0s | Component tests (jest-expo) (12.0s) |
| `workflow-tooling` | success | 17.0s | 10.0s | 20.0s | 31.0s | Verify workflow tooling (20.0s) |
| `scope` | success | 2.0s | 4.0s | 0.0s | 8.0s | Run actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 (4.0s) |
| `ci-required` | success | 1.0s | 0.0s | 0.0s | 2.0s | (none) (0.0s) |

</details>

### 已淘汰的想法家族總覽（勿再重試微調）

1. **Vitest Native (`vitest-native`) & `hermes-test`**：與既有 `jest-expo` / RNTL host 名稱及 Windows/Linux 執行環境不相容。
2. **Docker Supabase v2 / GHCR 預建容器映像 (`perf/ci-va-no-cli`, `perf/ci-vd-combined`, `perf/ci-v8b-ghcr-image`)**：GitHub 免費 runner 冷拉容器映像需 `29–37s`，比冷 `bun install` (`7–14s`) 與 PGlite (`13.7s`) 慢 2.5–3 倍。
3. **`bun test` 取代 Jest (`perf/ci-v11a-bun-test`)**：64% (318/496) Node 測試依賴 Jest 隔離與 fake timer API，其餘 178 檔亦有多處不相容與 hang。
4. **單一 fat Node job (`perf/ci-v11c-fat-domain-jobs`) / 少分片高 worker (`perf/ci-v8c-8fat-w2`, `--jest-max-workers 2` on `461c1e86`)**：單 fat job 逾 3 分鐘；多 worker (`--jest-max-workers 2`) 與 headless `worker_threads` 爭搶免費 runner CPU 造成 2/3 zero-cache runs 出現 wall-clock deadline flake。
5. **4-shard pgTAP matrix (`perf/ci-vb-pgtap-matrix`)**：單 job PGlite pgTAP + native PG 18 已降至 `33–40s`（且零額外 runner 佔用），拆 4 個 backend job 反而壓縮 Node shard 併發額度。
6. **`actions/cache` 還原 `node_modules` tarball 於 `node-tests` / `formal-meta`**：實測 tarball 還原 `12–21s`，慢於冷 `bun install --frozen-lockfile` (`7–11s`)。
