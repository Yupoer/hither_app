# Hither 工作規則

- Git repo 為 `hither_app`；mobile 位於 `apps/mobile`。以遠端 `master` 為整合基準。
- 開發、審查、交付與發布照 [README 的流程](README.md#development-and-release-workflow) 執行，發布入口為 `hither-release` skill（`~/.codex/skills/hither-release/SKILL.md`）。不 force push、不繞過保護規則；commit 與 push 不會自動發布。
- PR 內文必須保留 `<!-- hither-test-meta parent: <issue 編號>|pure-chore -->`，否則 CI `verify` 失敗。在 `apps/mobile` 用 `npm run pr:create` 開 PR 會自動帶上（直接 `gh pr create --body` 會取代 [PR 範本](.github/pull_request_template.md)）；`npm run check:quick` 會在本機檢查目前分支的 PR，缺少時用 `npm run pr:meta -- fix` 補上。沒有對應 issue 驗收項目時用 `pure-chore`。
- 文字不得被非刻意裁切或擠出容器。`AppText` 會在執行期檢查實際排版（字形超出行高、文字超出自身或父容器），dev 以 `console.error` 顯示 `[text_clip]`，正式版回報 `ui.text_clip` 到 performance_events。刻意裁切只限可捲動容器、跑馬燈遮罩與 `numberOfLines` 省略；固定尺寸元件（如日期格）用 `maxFontSizeMultiplier` 鎖字級，不壓低 `lineHeight`。
- 固定產品設定見 [產品決策紀錄](docs/product-decision-log.md#定位與地圖固定契約)。修改原生自身藍點、定位精度上限或定位膠囊前須有使用者明確變更要求；粒子參數另行調整。

## 註解與相容程式碼

- 優先用清楚的名稱、型別與控制流程表達意圖。不新增重述下一行、階段旁白、變更日誌、BUG／OTA 標籤、已註解掉的程式碼或猜測性的未來 TODO。
- 保留法律／授權標頭、工具會讀取的 directive 或 metadata、公開 API 的單位與回呼契約，以及目前仍成立的非顯然平台、SDK、協定、權限或資料完整性限制。註解說明原因，不替不明確的程式結構辯解。
- 遇到 workaround、IMPORTANT、do not remove 或相容性說明，先追查精確符號、目前 caller、同版依賴與既有證據。自有程式的問題用最小命名、型別或結構修正；外部限制未釐清時保留現行行為並記錄缺口。不得為配合過時註解改寫正確行為。
- 測試驗證可觀察行為、資料或真正的結構契約，不斷言一般註解、歷史標籤或 JSDoc 散文。不得把過時字串塞進註解讓測試通過。已有行為覆蓋時刪除散文斷言，不新增同義案例。
- 測試替身遵守現行介面與資料合約。不得在產品程式增加只為舊 mock、不完整 fixture 或單元測試覆蓋而存在的 fallback、optional 檢查、舊 API 或無效參數。刪除前核對正式 caller，保留真實平台能力、持久化升級、授權及離線資料邊界。
- lint／型別抑制須有明確的規則誤判、樣式理由或外部限制。正確性與安全問題修在來源，不以目錄 glob 關閉規則讓未來新檔自動豁免。既有 baseline 依實際診斷逐批縮小，不為清理抑制擴成無關重構。
- 完成前審查本次差異中的註解、死入口、測試與抑制。純註解清理確認執行內容不變；程式清理保留實際需求並執行受影響檢查。沒有正式用途的程式不因舊測試而保留。
