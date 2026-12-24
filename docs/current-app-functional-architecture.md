# Hither 模組地圖

> 以程式碼為準；本文件只描述模組邊界，數值與清單請讀來源檔。

## 1. 誰擁有什麼

| 範圍 | 擁有者 |
|---|---|
| 啟動、Provider、核心同步啟動 | `apps/mobile/App.tsx` |
| Routes | `apps/mobile/src/navigation/RootNavigator.tsx`、`apps/mobile/src/screens/` |
| 地圖主工作區 | `apps/mobile/src/screens/MapScreen.tsx` 與 `apps/mobile/src/screens/MapScreen/`（hooks、components、resources） |
| Session、偏好 | `apps/mobile/src/state/SessionContext.tsx`、`apps/mobile/src/state/PreferencesContext.tsx` |
| 群組狀態與 Realtime | `apps/mobile/src/state/useGroupState.ts` |
| 背景定位與旅程 | `apps/mobile/src/state/backgroundJourney.ts`、`apps/mobile/src/state/backgroundJourneyController.ts` |
| Supabase 存取 | `apps/mobile/src/api/services/`（每個 domain 一個 service；`apps/mobile/src/api/client.ts` 只是相容 barrel） |
| 平台能力 | `apps/mobile/src/native/`（JS 邊界）、`apps/mobile/modules/`（Swift／Kotlin Expo modules） |
| iOS Widget／Live Activity UI | `apps/mobile/targets/live-activity/` |
| Onboarding | `apps/mobile/src/onboarding/` |
| 免費方案與 Pro | `apps/mobile/src/entitlements.ts`、`apps/mobile/src/api/services/EntitlementService.ts`、`apps/mobile/src/services/premiumPurchaseFlow.ts` |
| Schema、RLS、RPC、trigger | `supabase/migrations/` |
| Edge Functions | `supabase/functions/` |

資料庫 row 用 snake_case，UI domain type 用 camelCase，轉換集中在 services。

## 2. 資料流：local-first

App 先寫本機 SQLite，再由 outbox 送到 Supabase。

- 資料庫：`apps/mobile/src/state/hitherDatabase.ts` 開啟單一 SQLite 檔。
- 核心資料（群組快照、行程、集合狀態、導航回應）：`apps/mobile/src/state/coreDataStore.ts` 是裝置上的讀寫來源。
- 寫入：`apps/mobile/src/state/coreDataSync.ts` 的 `enqueue*` 在同一個 transaction 內寫入樂觀狀態與 outbox row（`apps/mobile/src/state/coreOperationOutbox.ts`）。尚未確認的操作由 `apps/mobile/src/state/coreOperationProjection.ts` 投影到 UI。
- 送出：`apps/mobile/src/state/coreSyncRuntime.ts` 在登入後由 `apps/mobile/App.tsx` 啟動，前景、outbox 變更或恢復連線時喚醒 `apps/mobile/src/state/coreSyncScheduler.ts`。遠端套用在 `apps/mobile/src/api/services/CoreDataService.ts`。
- 位置：`apps/mobile/src/state/locationOutbox.ts` 先落本機再 batch 上傳；`apps/mobile/src/state/groupSync.ts` 把核心 outbox、位置 outbox 與群組快照合成一次交換（`apps/mobile/src/api/services/GroupSyncService.ts`）。
- Realtime：`apps/mobile/src/state/useGroupState.ts` 只在前景訂閱 channel，進背景就移除；peer 位置優先 patch，其他變更 reload。
- 權威：導航 session、抵達、集合完成、入隊與付費額度以 server RPC／trigger 為準，client 只做樂觀投影與 UX 預檢。

```mermaid
flowchart LR
    UI["UI / hooks"] --> STORE["SQLite core store"]
    UI --> OUTBOX["core outbox / location outbox"]
    OUTBOX --> SYNC["coreSyncRuntime / groupSync"]
    SYNC --> RPC["Supabase RPC"]
    RPC --> DB["Postgres"]
    DB --> RT["Realtime（僅前景）"] --> UI
    DB --> PUSH["send-push：APNs / FCM"]
```

## 3. 平台能力

共用 JS 經 `apps/mobile/src/native/` 取得裝置能力，但不是唯一入口：`apps/mobile/src/state/backgroundJourney.ts`、`apps/mobile/src/state/backgroundJourneyController.ts`、`apps/mobile/src/state/locationPrivacy.ts` 直接使用 `expo-location`。

| 能力 | JS 邊界 | iOS | Android |
|---|---|---|---|
| 定位 | `apps/mobile/src/native/location.ts` | `hither-location` native seam | module 回 `null`，走 `expo-location` |
| 地點搜尋、路線 | `apps/mobile/src/native/maps.ts` | MapKit 優先；transit 與失敗時走 Edge Function | native 回空，走 Edge Function（`supabase/functions/google-maps/`）；production 不用公開 geocoder |
| 推播 token | `apps/mobile/src/native/notifications.ts` | APNs | module 回 `null`，`expo-notifications` 取 FCM token |
| 推播送出 | 依 token 平台分流 | `supabase/functions/send-push/apns.ts` | `supabase/functions/send-push/fcm.ts` |
| 持續導航顯示 | `apps/mobile/src/native/liveActivity.ts` | ActivityKit + Widget target | Live Update ongoing notification，FCM data message 更新（`apps/mobile/modules/hither-live-activity/android/`） |
| 效能指標 | `apps/mobile/src/native/metrics.ts` | MetricKit payload 與取樣 | 只有 runtime 取樣，payload 為空 |
| 購買 | `apps/mobile/src/native/purchases.ts`（`expo-iap`） | StoreKit 2，交易由 `supabase/functions/verify-and-apply-purchase/` 驗證後才 finish | 同一 adapter；伺服器驗證目前只處理 Apple 簽章交易 |
| 獎勵廣告 | `apps/mobile/src/native/rewardedAds.ts` | AdMob，SSV 回呼至 `supabase/functions/admob-reward-callback/` | 同 iOS |
| 原生 sheet pane | `apps/mobile/src/native/d6Pane.ts`；tabs 在 `apps/mobile/src/screens/MapScreen/components/SheetPaneTabs.ios.tsx` | `hither-metrics` 的 pane view、`hither-sheet-pane-tabs` | 無，走 JS 實作 |
| Siri、捷徑 | `apps/mobile/src/native/appIntents.ts`，見 [App Intents](./app-intents.md) | `apps/mobile/ios/Hither/HitherIntents.swift` 與 `hither-app-intents` | 無 |

App Store 訂閱補償與通知見 `supabase/functions/sync-app-store-subscription/`、`supabase/functions/apple-server-notifications/`。

## 4. 相關文件

- [文件索引](./README.md)
- [產品策略](./PRODUCT.md)
- [產品決策紀錄](./product-decision-log.md)
- [Android release runbook](./android-release-runbook.md)
