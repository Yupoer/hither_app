# SETUP_NEW_MACHINE — 重 clone / 換機後的重建步驟

`.claude/`、`.env`、`.git/hooks` 都不進版控，fresh clone 後要手動重建。照順序做：

## 1. 安裝依賴

```bash
cd apps/mobile
npm ci
```

儲存的 Linux 雲端 checkout 若 `node_modules` 與 lockfile 不一致，從 repo 根目錄執行
`bash scripts/bootstrap-cloud-js.sh`；它會重裝已鎖定的 JS 依賴、套用既有 patches，
並檢查 Expo／React Native／Hermes 版本、iOS runtime 設定及 TypeScript。
只想檢查目前安裝時用 `bash scripts/bootstrap-cloud-js.sh --check`。
此入口只處理 JS 工具鏈；Supabase 本地資料庫、Deno 遠端匯入與原生裝置建置
仍須各自可用的執行環境。

## 2. 重建 `apps/mobile/.env`

從 `.env.example` 複製，填入 Supabase 憑證（project ref：`htqrucnjafhhvxdqslbv`）：

```bash
supabase projects api-keys --project-ref htqrucnjafhhvxdqslbv
```

或到 Supabase Dashboard → Settings → API Keys 複製 publishable key。

```
EXPO_PUBLIC_SUPABASE_URL=https://htqrucnjafhhvxdqslbv.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=sb_publishable_xxx
```

## 3. Git hooks 與發布

`apps/mobile` 的 postinstall 會安裝 `tools/ci`（需要 Bun）與 `pre-push` hook；也可以單獨執行 `sh scripts/install-git-hooks.sh`。機器上沒有 Bun 時 `npm ci` 仍會完成，但 gate 工具不會安裝、`git push` 會被擋；安裝 Bun 後執行上述指令。
hook 只跑 fast gate（TypeScript 7 typecheck、Oxlint、其餘 16 條 ESLint 規則），由 `lefthook.yml` 設定；沒有 `lefthook.yml` 的 worktree 直接放行。
不安裝 post-commit／Stop 自動發布 hook。舊安裝的 `post-commit` 或非本專案版本的 `pre-push` 先檢查內容，再移除舊版本並保留其他自訂保障。
舊 auto-ship 入口只提示，不修改 Git 或發布 OTA。OTA／build／submit 由明確授權的 release 流程執行。

## 4. 開發與發布流程

依 [README](README.md#development-and-release-workflow) 在本地實作、審查與驗證，再交付 `master` 並確認 CI。
完整 iOS 產品發布先判斷 OTA 相容性。需要新 binary 時，依
[Mac 發布流程](docs/ios-cd-release.md#build-on-the-mac-by-default) 在 Mac 建置。
從其他主機可用既有 `mac-codex` SSH 交接。GitHub Actions 原生建置只在明確要求雲端時執行。

分支 CI、IPA 簽署、冷啟動、Apple processing 及實機驗收各自核對。
不可複製既有電腦的私密金鑰；必要的 EAS 與 Apple 授權須另行設定。

## 5. Supabase CLI 重新 link（要跑 migration 時才需要）

```bash
cd hither_app   # link 綁在 repo 目錄
supabase link --project-ref htqrucnjafhhvxdqslbv
```

## 6. 編輯器

VS Code 開啟後若舊檔案顯示紅字（例如 `src/native/liquidGlass.tsx`），是 TS server 快取沒跟上新裝的 node_modules：Ctrl+Shift+P → 「TypeScript: Restart TS Server」。

## 7. 驗證

```bash
cd apps/mobile && npm test && npm run typecheck
```
