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
