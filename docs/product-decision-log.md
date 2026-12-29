# Hither 產品決策紀錄

最後更新：2026-12-24

本文件記錄已確認的產品策略、尚未定案的方案與主要取捨。若舊文件與本文件衝突，以較新的已確認決策為準；程式現況以程式碼與測試為準。  
任務與 Spec 不寫在本目錄，一律走 **GitHub Issues／PRs**。

## 已確認決策

### 產品定位

- Hither 是旅遊團隊的集合與協調工作流，不是單純的多人追蹤地圖。
- 核心價值是讓團隊知道目前集合點、下一步、時間、抵達情況，並讓 Leader 只在例外發生時介入。
- Leader 負責行程與集合點；同行者取得必要資訊並回報自己的狀態。
- 「老人模式」統一稱為「被動同行者模式」，適用於長輩、小孩、低數位熟悉度或不想操作 App 的成員。

### 全隊與個人狀態

- 全隊共享目前集合點、集合點順序與全域行程 phase。
- 全域 phase 只有 `staying` 與 `en_route`：開始前與結束後是 `staying`，正在前往集合點時是 `en_route`。
- 單一集合點依序為 `pending → en_route → completed`。
- 可按操作只有「開始」與「結束」；「前往中」是開始後的不可按顯示狀態。
- 完成目前集合點並換下一個集合點時，上一點維持 `completed`，下一點在按開始前維持 `pending`。
- 2026-12-24 使用者確認：全員抵達時預設自動完成該集合點，並推播給該行程的成員；總隊長可在設定開啟「手動完成集合點」改回按鈕完成。判定與通知只由後端執行（`groups.manual_completion`），App 只顯示開關與結果。
- travel mode、粗略 ETA、個人位置、抵達與進度是 user-scoped，不得改寫全隊 phase 或集合點 status。

### 導航與協調

- Leader 啟動導航後立即進入前往中，不等待全員同意。
- 隊員回應是獨立狀態，可回報「知道了」、「我會晚到」或「需要協助」；未回覆不得視為同意或拒絕。
- 導航啟動不使用投票。
- 只有變更集合點、時間、路線或行程等真正協調請求，才使用回應、期限、共識／多數決或 Leader 覆寫等結案規則。

### 定位與地圖固定契約

2026-11-05 使用者再次確認，以下為固定產品要求。

- iOS 自身位置使用 MapKit 原生藍點，包含系統提供的方向與精度顯示。不可換成自繪成員標記。
- 右下角自身定位與團隊定位操作共用一個膠囊，保留兩個可獨立操作的觸控目標。
- 前景、背景與開始行程的一次性取樣，App 要求的最高精度為一般定位 `High`，即 Expo accuracy 4。禁止 `Highest`、`BestForNavigation`、fitness 或 automotive navigation 定位模式。背景使用 `activityType: 1`，原生串流使用 `.default`。JS 端由 `apps/mobile/eslint.config.js` 的 Accuracy 規則、Swift 端由 `scripts/check-native-location-accuracy.mjs` 在 CI 強制。
- 定位授權的前景／背景範圍與感測精度是不同設定。背景授權不代表導航級精度；地圖的原生藍點由 MapKit 管理，App 不另行要求導航級精度。
- 這些設定變更須有使用者明確要求。粒子大小、數量與速度屬可調外觀參數，不改動上述定位與控制契約。
- 2026-12-24 使用者確認：徒步足跡以等時間間隔的點呈現速度（密＝慢、疏＝快）並上色輔助；新足跡明亮，3 到 5 分鐘間連續變暗變透明。歷史回顧循環播放，最低 60 倍速，單輪最長 30 秒。常數集中於 `apps/mobile/src/utils/footprintTrail.ts`。
- 2026-12-15 使用者確認：Liquid Glass 背景不因高溫（thermal `serious`／`critical`）或低電量模式改成實色。省電只能降低動畫、粒子等選用視覺效果，不得移除毛玻璃材質；「減少透明度」輔助設定仍使用實色。
- 2026-12-24 使用者確認：所有 Liquid Glass 背景共用同一組參數（`regular`、不染色、深色），不另外疊漸層、染色或細框。背景用 `SwiftUIGlassSurface`；跟著手指改變大小的面板用同參數的 `D6NativeSurface`；iPhone 系統彈窗用系統自己的玻璃。按鈕是可互動的玻璃，不在此限。由 `apps/mobile/eslint.config.js` 在 CI 強制。
- 2026-12-29 使用者決定：「白天」主題的 Liquid Glass 改用和 Apple 地圖相同的淺色玻璃，膠囊圖示也用 Apple 地圖的顏色，取代上一條在白天主題的「深色」；其他主題不變。原文：「我要你淺色主題時liquid glass參數都直接照用apple map 並且膠囊icon也學applemap顏色」。先套用在地圖膠囊，其餘玻璃要連同固定白色的文字一起改，尚未完成。

### 資料與同步

- 採 Local-first：裝置本地 SQLite 作為核心資料的即時讀寫來源，連線後同步 Supabase。
- 第一批 Local-first 資料包含 group snapshot、itinerary、active gathering state 與 navigation responses。
- 有網路時使用 Supabase Auth、Postgres、Realtime、Storage 與 Edge Functions；附近無網路互傳只先做技術 spike。
- 不加入網際網路 WebRTC P2P；只有 Supabase 成本或延遲出現實際問題時才重新評估。
- 行程、抵達、完成後歷史與離線同步的契約見 [地圖靜默同步與行程規劃](silent-journey-sync-plan.md)。
- 成員完整 `profiles` 只限本人讀取；同隊成員只讀 `public_profiles`（`id`、`nickname`、`avatar`、`avatar_color`）。這是刻意的隱私切斷，不得為舊客戶端恢復寬鬆讀取作為相容 fallback。
- `Destination.day = null` 是未排程池。回滾前須先讓使用者安排或匯出池內地點；不得直接恢復 NOT NULL，也不得把池內地點全部塞進第一天。
- 被動定位通過既有頻率門檻後立即送出，不另加上傳延遲；累積事件由持久 outbox 批次處理（Issue #304）。
- 本機停止分享位置永遠優先；另一台裝置啟用分享不會自行解除。

### 商業化與解鎖

- 正式收費由 OTA-08 負責方案限制、Paywall、server entitlement 與兌換碼授權。
- Free Plan 最多 5 人（含 Leader），每個 itinerary 最多 5 個**未完成**集合點（`closed_at IS NULL`）。
- 2–5 人旅程可購買 10 天 Small Trip Premium Pass；權益綁定 trip。
- 兌換碼直接寫入同一套 entitlement，不建立獨立 Early Access 功能層。
- StoreKit／Play Billing、購買、恢復、收據驗證與退款／撤銷處理屬 BUILD-02。
- 6–20 人正式方案的價格與功能牆尚未定案；未定案前不先實作該方案。
- **2026-07-30 Rewarded Ads Token Store**（取代歷史 OTA-08「token／Rewarded Ads out of scope」決策；歷史 Spec 不回寫）：
  - 商店為 Bottom Sheet 第四分頁；廣告僅使用者主動點擊，不插入導航／集合流程。
  - Token 經 Google SSV 入帳，client 不得寫 wallet／ledger／credits／entitlements。
  - 可兌換團隊 Premium 日卡、額外集合點額度、個人即時動態永久解鎖。
  - 不設每日廣告上限；同一帳號僅一個 active reward session；transaction 冪等。

### 匿名帳號

- 匿名同行者有效期為 14 天，起算基準是加入群組的時間。
- 匿名使用者可建立／加入最多 5 人旅團（含 Leader）。
- 第 6 人加入前，匿名 Leader 必須完成註冊。
- 升級註冊必須保留 UID、membership、trip data 與有效權益；過期清理由 server 執行且具 idempotency。

### 平台與驗證

- iOS 與 Android 不刻意拉開上線時間，以各平台能通過測試與審查為準。
- iOS 可做真機驗證，但目前不列入功能完成條件。
- Android 目前只用 emulator；不宣稱 OEM 背景執行、FCM、耗電、Play Billing 或混合真機旅程已驗證。
- 真機驗證獨立追蹤，不阻塞目前 OTA／Build 規格整理。

### 外部資料與延後功能

- KML 匯入保留為主要批次匯入方式；Google Maps 短網址／分享路線匯入暫緩。
- 不爬取 Google Maps 網頁，也不承諾無 API 解析完整路線、轉乘與即時資訊。
- AI 外包、Apple Shortcuts、內建旅遊推薦、Solo Trip 與 Professional 方案暫不列入核心流程。
- 投票是附加協調工具，不是 onboarding 或導航啟動的核心流程。

### 2026-08-22 設定 sheet、訂閱全螢幕、商店重構、路線順序、原生 Toggle、頭像（已確認外觀，尚未實作）

下一包 GitHub parent 必須覆寫 #220／#225／#229 的**對外行為**。模擬與逐條決策：`hither/.lavish/hither-target-ux/MEMORY.md`。

- **開關與分頁（覆寫 #225；已確認：只換開關、改測試）**：
  - 四分頁 = **iOS 原生 Segmented Control**（不是 Switch，不是自繪 `SheetPaneTabs`）。對齊 Image #1；自繪與原生衝突時原生勝出。舊測試必須改寫，不得再要求 `SheetPaneTabs`。
  - 開／關列：**只換右邊那顆**為 Settings.app 系統 Toggle（`@expo/ui` SwiftUI Toggle）。列維持現有玻璃列，本包不做系統 List。不是 RN `NativeSwitch`。系統綠 `#30D158`，不塗品牌色。舊 `NativeSwitch` 字串測試必須改寫。
- **頭像（已確認：群組頭像）**：
  - 成員頭像 = 你這個人（`profiles`），列表與進團同一顆。已知 userId 禁止字母／數字 initials。
  - 群組頭像 = 這個團的大頭貼（`groups.avatar`／`avatar_color`），每團獨立。Leader 設定。禁止拿 Leader 個人頭像冒充。列表主圖與進團團名旁都顯示群組頭像。
- **商店重構**：商店最上方展示與設定同款的「大看板橫幅按鈕」（未訂閱者專屬，直通全螢幕訂閱）；商品重構為精緻雙欄網格（圖示、品名、簡述、點數兌換按鈕），廢除臃腫單一大格。
- **路線編輯順序**：
  - **左上角 3 態切換**：保留 `≡ 拖曳模式` → `☑ 多選模式` → `🔒 鎖定模式` 循環切換契約。
  - **頂部工具列（無 Emoji）**：「天數與日期 / 常用地點 / 匯入」採用俐落向量圖示，收整為**單行工具列**（徹底解決 Image #4 換行破版）。
  - **天數列與住宿按鈕**：天數標籤右側緊鄰**靠左對齊**的「設定住宿」向量膠囊按鈕。
  - **停靠點格數與比例**：對齊 Image #3（趨勢設定）標準高度（52~54px）與 15px 字體比例，**格內僅顯示停靠點名稱**，去除過量 Emoji 與多餘雜訊；右側保留 44px 寬裕熱區的拖曳把手與多選勾選鈕。
- **設定 Sheet 手勢與動作分流**：
  - 入口為 bottom sheet（預設半開，左右留 10px）。半開時往下捲／往上拖一定先全開（貼齊螢幕邊緣）。
  - **子頁面**：2026-11-26 起改為在同一設定 sheet 內 push 子頁面（`SettingsPageStack`），取代原本的子 bottom sheet。
  - **動作類**：`回到主畫面`（關閉設定並直接跳轉）、`離開群組` 與 `登出`（直接觸發確認對話框 Alert，不彈任何 Sheet）。
- **訂閱**：從下蓋滿的**全螢幕**（無 grabber、不是 sheet）。修正文字斷行，結構與 FocusFlight 一致，文案用 Hither。
## 尚未定案

| 項目 | 目前方向 | 尚未定案原因 |
|---|---|---|
| 被動同行者介面 | 優先評估同一 navigation tree 上的簡易 overlay；必須可隨時切回完整介面。 | 尚未決定 overlay 或簡化既有 UI。 |
| 6–20 人方案 | 可能採 Large Free／Premium。 | 功能界線、價格與是否限時完整體驗尚未確認。 |
| 廣告營收規模 | 已定：只限商店靜態頁、Rewarded + SSV；非主收入。 | eCPM、AdMob 帳號 readiness、正式 fill 率仍依 Google。 |
| Nearby Connections | 先做小型跨平台技術 spike。 | 背景執行、權限、裝置數量與跨平台可靠性尚未證實。 |
| 停止分享後的最後位置 | 目前保留真實時間並標示過期，不刪除已分享的位置。 | 立即隱藏需要伺服器可見性與即時清除事件。 |
| 每台裝置獨立分享 | 目前伺服器設定為帳號層級，本機停止優先。 | 需新增裝置範圍的產品模型。 |
| 最低 iOS 版本 | 目前舊版走 fallback，未提高最低版本。 | 完整自動暫停接口需 iOS 17+，需先實測舊版。 |
| 隊長例外處理紀錄 | 「已處理／重新開啟」目前只存在本機 AsyncStorage。 | 換機一致需新增 group＋actor＋rootCauseKey 的 versioned server table。 |
| Live Activity 互動 | 先維持資訊優先，必要時再加入單一情境動作。 | iOS 版本、驗證與跨平台一致性成本高。 |

## 主要取捨

| 決策 | 得到 | 犧牲／風險 |
|---|---|---|
| 5 人永久免費 | 降低小團使用門檻。 | 5 人以上進入付費牆，免費使用仍有資料與通知成本。 |
| 匿名 14 天 | 覆蓋較長旅行，降低中途失效。 | 註冊誘因變弱，必須清楚提示資料期限。 |
| 立即啟動導航 | 不讓投票阻塞出發。 | 行程變更需另外建立協調請求。 |
| Local-first | 離線可查看與操作，未來可共用 operation protocol。 | 需要處理版本、重送、衝突與資料一致性。 |
| 暫緩 Android 真機 | 降低目前測試成本。 | OEM 背景限制與 Play Billing 風險延後到 release。 |

