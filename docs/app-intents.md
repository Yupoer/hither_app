# Siri、捷徑與 Apple Intelligence（App Intents）

iOS 使用者可以用 Siri、捷徑與 Spotlight 操作 Hithera。Android 沒有這項能力。

## 執行路徑

```mermaid
flowchart LR
    SIRI["Siri / 捷徑"] --> INTENT["ios/Hither/HitherIntents.swift"]
    INTENT --> BRIDGE["HitherIntentBridge（等待佇列）"]
    BRIDGE --> INBOX["AppIntentInbox（地圖）"]
    BRIDGE --> ENTRY["EntryAppIntents（未開隊伍）"]
    INBOX --> RULES["src/utils/appIntents.ts"]
    RULES --> API["src/api/services 與 useJourneyNavigation"]
    API --> INBOX --> BRIDGE --> SIRI
```

- Swift 只收參數與回報結果。權限、階段、額度與寫入都走 App 既有的 JS 狀態與 service。
- 會寫入的 Intent 都會先打開 App。每個請求只會執行一次。
- App 在 22 秒內沒有接手，請求會作廢，Siri 說「沒有做任何變更」。已接手但沒有回覆，Siri 會請使用者先看 App，不會說成功。
- Intent 必須留在 App target。放進 pod 時，系統抓不到 metadata。

## 支援的 Intent

片語必須包含 App 名稱「Hithera」。App 目前只宣告英文，所以 Siri 片語與動作名稱都是英文；中文片語要先加入 `zh-Hant` 語系。Siri 的回覆由 App 產生，跟著 App 內的語言。

| Intent | Siri 範例 | 行為 |
|---|---|---|
| `SearchPlacesIntent` | “Search places in Hithera” → “Taipei 101” | 不打開 App，回傳地點，捷徑可接到下一個動作 |
| `SetGatheringPointIntent` | “Set the gathering point in Hithera” → “Taipei 101” | 設為今天的下一站，可帶集合時間；隊員會改成向隊長建議 |
| `AddGatheringPointIntent` | “Add a gathering point in Hithera” → “Daan Park” | 加到今天最後，可帶集合時間；隊員會改成向隊長建議 |
| `SetGatheringTimeIntent` | “Set the gathering time in Hithera” → “3 PM” | 改目前或下一站的時間，只限隊長 |
| `StartJourneyIntent` | “Start the journey in Hithera” | 開始前往下一站；隊員會改成請隊長開始 |
| `StopJourneyIntent` | “End the journey in Hithera” | 先確認再結束，只限隊長 |
| `SendQuickCommandIntent` | “Send Gather in Hithera” | 傳送 App 內的固定快捷指令，依隊長或隊員身分限制 |
| `HitherStartNavigationIntent` | iOS 27 起由 Siri 依語意呼叫，例如 “Navigate to Taipei 101 with Hithera” | 目的地必須已在行程裡 |

## 做了、精簡了、做不了

| 做了 | 精簡了 | 做不了或沒做 |
|---|---|---|
| 搜尋地點並交給後續動作 | 只用 MapKit，沒有 Google 備援 | `.system.searchInApp`：要改新增地點畫面，與進行中的自動完成改動重疊 |
| 新增、設定集合點，可帶時間 | 地點要分兩句說。App Shortcut 片語只接受 `AppEntity` 或 `AppEnum`，不能放任意文字 | 一句話說完任意地點，例如 “Set the gathering point to Taipei 101 in Hithera” |
| 設定目前或下一站的時間 | 不能指定其他站。日期固定為該站的行程日，要改日期請在 App 編輯 | 多步驟行程編輯、分組、住宿 |
| 開始、結束行程 | 切換進行中的行程要在 App 確認 | `.maps.stopNavigation`：系統要求原生的導航 session，含抵達時間與路徑點，這些資料目前只在 JS |
| 傳送固定快捷指令 | 自訂快捷指令沒有開放，內容不固定 | 集合點與快捷指令的語意呼叫：Apple 沒有對應的 App Schema |
| iOS 27 `.maps.startNavigation` 語意呼叫 | 只接受已在行程裡的地點 | Siri AI 自訂動作（`ToolIntent`）：需要 iOS 27.3 與 Xcode 27.3，且只給開發簽章與 TestFlight 內部測試者 |
| | | Writing Tools：系統文字輸入框的功能，App Intents 沒有對應介面 |

Apple 文件：[App schema domains](https://developer.apple.com/documentation/appintents/app-schema-domains)、[Maps domain](https://developer.apple.com/documentation/appintents/app-schema-domain-maps)、[Siri AI developer preview](https://developer.apple.com/documentation/appintents/siri-ai-developer-preview)。

## Entitlements 與發布

不需要新增 entitlement、App Group、`NSUserActivityTypes` 或推播設定。待決定：

1. 是否在 `Info.plist` 加 `INAlternativeAppNames`，讓「Hither」也能當 App 名稱。目前只認「Hithera」。
2. 是否新增 `zh-Hant` 語系，讓中文 Siri 能用。系統元件會跟著顯示中文，iOS 設定也會出現此 App 的語言選項。翻譯已寫好，在 commit `d9eceb23` 的 `apps/mobile/ios/Hither/zh-Hant.lproj`。

兩項都要改原生設定，加入後需要新的 binary，OTA 送不到。

## 驗證

自動測試：

- `src/__tests__/appIntents.test.ts`：參數解析、身分與階段判斷，以及 Swift 與 TypeScript 的名稱一致。
- `src/__tests__/headlessAppIntentsScenario.test.ts`：完整 App 從登入前到地圖寫入。
- `npm run verify:native`（Mac）：等待佇列的逾時、重複與並行。

模擬器可以測：

1. 安裝後打開「捷徑」，在 Hithera 底下應看到七個動作。
2. 沒登入時執行「開始行程」，應回覆請先登入。
3. 以隊長身分設定集合點並帶時間，地圖應出現新的下一站。
4. 以隊員身分設定集合點，隊長應收到建議；設定集合時間應被拒絕。
5. 開始後再結束行程，應先出現確認。

一定要真機測：

1. 英文語音片語的辨識，包含「Hithera」的發音。
2. 鎖定畫面、AirPods 與 CarPlay 呼叫時的解鎖與打開流程。
3. App 被系統結束後冷啟動，22 秒內能否完成。
4. iOS 27 且開啟 Apple Intelligence 的裝置，說 “Navigate to（行程裡的地點） with Hithera”。
5. 開始行程後的定位、即時動態與其他成員的推播。
