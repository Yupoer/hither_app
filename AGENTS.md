# Hither 工作規則

- Git repo 為 `hither_app`；mobile 位於 `apps/mobile`。以遠端 `master` 為整合基準。
- 開發、審查、交付與發布照 [README 的流程](README.md#development-and-release-workflow) 執行，發布入口為 `hither-release` skill（`~/.codex/skills/hither-release/SKILL.md`）。不 force push、不繞過保護規則；合併到 `master` 且 CI 通過後，OTA 相容的 App 改動會[自動發布到 production](docs/ios-cd-release.md#automatic-ota-after-master-ci)；TestFlight 只手動發布。
- PR 內文必須保留 `<!-- hither-test-meta parent: <issue 編號>|pure-chore -->`，否則 CI `verify` 失敗。在 `apps/mobile` 用 `npm run pr:create` 開 PR 會自動帶上（直接 `gh pr create --body` 會取代 [PR 範本](.github/pull_request_template.md)）；`npm run check:quick` 會在本機檢查目前分支的 PR，缺少時用 `npm run pr:meta -- fix` 補上。沒有對應 issue 驗收項目時用 `pure-chore`。
- 變更使用者可見 UI 的 PR 需要 `ui-approval` 檢查通過（等待 alex 檢視截圖並加上 `ui-approved` 標籤）；此檢查紅燈不是程式碼錯誤，agent 不得自行加上 `ui-approved` 標籤，也不要把這個紅燈當成 CI 故障退回修復。
- 文字不得被非刻意裁切或擠出容器。`AppText` 會在執行期檢查實際排版（字形超出行高、文字超出自身或父容器），dev 以 `console.error` 顯示 `[text_clip]`，正式版回報 `ui.text_clip` 到 performance_events。刻意裁切只限可捲動容器、跑馬燈遮罩與 `numberOfLines` 省略；固定尺寸元件（如日期格）用 `maxFontSizeMultiplier` 鎖字級，不壓低 `lineHeight`。
- 固定產品設定見 [產品決策紀錄](docs/product-decision-log.md#定位與地圖固定契約)。修改原生自身藍點、定位精度上限或定位膠囊前須有使用者明確變更要求；粒子參數另行調整。
- 遵循 Inverted Pyramid of Trust：原則上不寫程式碼註解（僅保留工具 directive、授權標頭與無法以程式表達的外部限制）；修復 bug 或踩坑後，凡可被型別、linter 或靜態分析攔截的錯誤模式，優先沉澱成 codebase 硬規則並驗證能攔截違規，而非寫註解或口頭規範。同一原因讓 CI 或發布停下第二次時，先讀 log 找出原因，再改成本機檢查、CI 檢查或自動復原。能自己查證或由流程自動記錄的狀態，不要交給使用者確認。
- 功能上線所需的操作順序只有唯一解時（例：production migration 必須先套、OTA 在後；schema 變更必須早於依賴它的新版 binary 或 OTA），worker 直接照該順序合併與部署，不中斷向使用者確認順序。中途失敗（CI 變紅、apply 衝突、發布排隊、額度中斷）自行排除並續做完；結案條件是全部發上去並讀回證據。只有需要使用者手上裝置的實機驗證、產品方向取捨，或其他專責 bot 職責的外部服務變更，才可停下來問。
