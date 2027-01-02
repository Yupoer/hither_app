# Hither docs

工作任務、Spec、ticket 與 code review 不存放在本目錄；需要追蹤時用 GitHub Issues／PRs。  
本目錄只放**長期仍需要查閱**的產品／架構／運維／設計系統資料。

## 根目錄 Markdown

| 檔案 | 用途 |
| --- | --- |
| [`README.md`](./README.md) | 本索引；說明 `docs/` 邊界（什麼該放 GitHub） |
| [`PRODUCT.md`](./PRODUCT.md) | 依目前 App 實作整理的產品定位、核心流程與能力邊界 |
| [`product-decision-log.md`](./product-decision-log.md) | 已確認／未定案的產品決策與取捨（文件衝突時以此為準） |
| [`goals.md`](./goals.md) | 專案目標數字、量測指令與歷史；目標未經使用者確認前標為 proposed |
| [`current-app-functional-architecture.md`](./current-app-functional-architecture.md) | 模組地圖：目錄擁有權、local-first 資料流、iOS／Android 平台能力 |
| [`app-intents.md`](./app-intents.md) | Siri、捷徑與 Apple Intelligence：支援的 Intent、限制、待決事項與驗證步驟 |
| [`android-release-runbook.md`](./android-release-runbook.md) | Android EAS build／secrets／驗收指令手冊 |

## Hither Design System

路徑：[`Hither Design System/`](./Hither%20Design%20System/)

| 路徑 | 用途 |
| --- | --- |
| `readme.md` / `SKILL.md` | 從 RN 程式碼反推的 HTML 參考 kit；真相在 `apps/mobile/src` |
| `design-system.html` | 總覽頁 |
| `tokens/*.css` | 顏色、字級、間距、表面、動效 token，每行註明 RN 來源 |
| `guidelines/*.html` | colors、type、spacing、surfaces、motion |
| `components/<group>/` | chrome、itinerary、team、sheets、entry、map 的 CSS、卡片與 prompt |
| `ui_kits/hither_ios/index.html` | 7 個靜態畫面 |
| `kit.css` / `kit.js` | kit 自身頁面版面 |

## 不要放這裡

- 進行中或歷史 task／ticket／Spec → **GitHub issue**
- 實作報告、code review → **commit message 或 issue**
- 一次性 handoff／QA matrix／release queue → issue 或 PR；完成後不保留本地副本
