# Hither 目標

最後量測：2026-12-29 15:03 +08:00 · `node scripts/goals/measure.mjs`（模擬兩項在 commit c2cb6ae1，正式環境四項在 commit 3213e500）

**北極星目前量不到。** 它需要讀三張尚未核准的資料表（見[尚未量測](#尚未量測)）。各部分的數字仍可單獨使用。

## 目標樹

| 層級 | 數字 | 今天 | 樣本／期間 | 目標 | 狀態 |
|---|---|---|---|---|---|
| 北極星 | 28 天內至少一次「全員到齊」的團隊數 | 未量測 | — | 量到基準後由使用者決定 | 未定 |
| 部分：隊友位置 | 背景行進中，伺服器最久多久沒收到新位置 | 120 秒 | 2 台模擬裝置／模擬 60 分鐘 | 維持 ≤ 120 秒 | proposed |
| 護欄：隊友位置 | 背景每小時喚醒無線電的 30 秒時段數 | 31 | 2 台模擬裝置／模擬 60 分鐘 | 維持 ≤ 31 | proposed |
| 部分：核心同步 | 沒有核心同步錯誤的 session 比例 | 100% | 21 個 session、1 位使用者／28 天 | 99%，2027-03-31 前 | proposed |
| 部分：穩定 | 沒有 JS 致命錯誤的 session 比例 | 100% | 21 個 session、1 位使用者／28 天 | 99.5%，2027-03-31 前 | proposed |
| 部分：回到地圖 | 回前景第一秒掉幀 ≤ 5% 的比例 | 66.7% | 60 次回前景、1 位使用者／28 天 | 100%，2027-03-31 前 | proposed |
| 護欄：回到地圖 | 出現過熱（serious／critical）的 session 比例 | 19.0% | 21 個 session、1 位使用者／28 天 | hold ≤ 5% | decided |

只有過熱護欄的目標由使用者決定（2026-12-29，原文「出現過熱不超過 5%」）。今天 19.0%，**超過目標**。其他目標仍是 proposed。

正式環境的四個數字目前只來自 1 位使用者，反映的是那一支裝置，還不能代表一般使用者。

## 量測方式

```sh
node scripts/goals/measure.mjs
node scripts/goals/measure.mjs location-freshness background-radio
```

- 輸出一份 JSON。只要有一項要求的數字量不到，該項會是 `unmeasured` 並附原因，結束碼為 1。
- 模擬項目需要先在 `apps/mobile` 安裝相依套件。
- 正式環境項目需要先在自己的終端機執行 `npx supabase login`。腳本只以唯讀交易讀 `public.performance_events`，在查詢內彙總，不輸出使用者、session 或原始資料列。

## 定義

### 28 天內至少一次「全員到齊」的團隊數（`north-star`）

- 為什麼是北極星：團隊用 Hither 就是為了讓所有人到同一個集合點。這個數字下降，代表團隊不再使用，或用了卻沒到齊。
- 分子：期間內至少有一次集合全員到齊的 `group_id` 數。全員指該次 `navigation_member_states` 的所有成員，到齊指每人在 `navigation_session_history` 的 `arrived` 都是 true。
- 分母（一併回報的樣本數）：期間內至少開始過一次 2 人以上集合的 `group_id` 數。
- 期間：以台北時間計的 28 個完整日，結束於昨天 00:00，讓每次集合至少有 24 小時可以完成。
- 排除：只有 1 人的集合。資料表沒有測試帳號標記，目前無法排除測試隊伍。
- 方向：越高越好。
- 來源：`navigation_sessions`、`navigation_member_states`、`navigation_session_history`。
- 不看 `status = 'completed'`，因為隊長可以在有人未到時強制完成，而且 2026-12-24 起才有全員到齊自動完成。
- 會說謊的情況：隊長手動標記抵達也算到齊；開始後離隊、或處於 solo 的成員會讓該次算成未到齊；測試隊伍會墊高數字。

```sql
with bounds as (
  select (date_trunc('day', now() at time zone 'Asia/Taipei') - interval '1 day') at time zone 'Asia/Taipei' as until
),
gatherings as (
  select s.id, s.group_id, bool_and(coalesce(h.arrived, false)) as all_arrived
  from public.navigation_sessions s
  cross join bounds b
  join public.navigation_member_states m on m.navigation_session_id = s.id
  left join public.navigation_session_history h
    on h.navigation_session_id = s.id and h.user_id = m.user_id
  where s.started_at >= b.until - interval '28 days' and s.started_at < b.until
  group by s.id, s.group_id
  having count(*) >= 2
)
select
  count(distinct group_id) filter (where all_arrived) as value,
  count(distinct group_id) as n,
  count(*) filter (where all_arrived) as full_gatherings,
  count(*) as gatherings
from gatherings;
```

這段 SQL 只在 PGlite 的假資料上驗證過，沒有對正式環境執行。

### 背景行進中，伺服器最久多久沒收到新位置（`location-freshness`）

- 推動北極星的原因：隊友位置太舊，隊長就無法判斷要等誰、誰需要協助。
- 數值：每台裝置在行進時段內，相鄰兩次伺服器收到位置的最長間隔，取兩台中較差者。時段的開頭與結尾也算端點，所以上傳中斷會讓數字變大，不會消失。
- 母體與期間：`bench-background-journey.cjs` 的隊長與隊員各一台 iOS 模擬裝置，背景 60 分鐘，每 60 秒一筆定位。只計第 0–25 與 35–60 分鐘，排除第 25–35 分鐘的靜止時段。
- 單位與方向：秒，越低越好。
- 來源：同一次模擬留下的 `backend.json` 位置收據。
- 決定數值的因素：`locationPolicy.ts` 的行程上傳有兩個條件，滿 90 秒，或滿 60 秒且移動至少 100 公尺。模擬每 60 秒給一筆定位、每分鐘走 84 公尺，達不到距離條件，所以每次都等到第 120 秒才送。只能和相同取樣與步行速度的結果比較。
- 有反應的證據：2026-12-29 在拋棄式分支把 90 秒改成 60 秒，數值由 120 降為 60。使用者決定維持 90 秒。
- 量測：`node scripts/goals/measure.mjs location-freshness` → `{"value":120,"unit":"seconds","n":2,"errors":0}`
- 會說謊的情況：這是程式行為，不是真機。它看不到 iOS 暫停 App、斷網與重試。

### 背景每小時喚醒無線電的 30 秒時段數（`background-radio`）

- 護住的部分：隊友位置。上傳更頻繁會讓位置更新，但更耗電；反過來省電也不能靠延遲上傳，[產品決策紀錄](product-decision-log.md#資料與同步)規定通過頻率門檻後立即送出。
- 數值：背景 60 分鐘內，有任何網路往來、推播或 Realtime 心跳的 30 秒時段數，取兩台中較高者。
- 母體、期間與排除：與上一項相同的模擬，含靜止時段，不含回前景後的 10 秒。
- 單位與方向：每小時時段數，越低越好。
- 來源：基準輸出的 `radioWakeWindowsWithSocket`。
- 量測：`node scripts/goals/measure.mjs background-radio` → `{"value":31,"n":2,"errors":0,"backendCallsPerHour":31}`
- 有反應的證據：[PR #500](https://github.com/Yupoer/hither_app/pull/500) 以同一基準記錄，改動前為 120、改動後為 31；今天仍是 31。上面的 60 秒實驗中由 31 升為 56。
- 會說謊的情況：推播與 Realtime 是模型，不是實際電量。漏傳位置也會讓它下降，必須和 `location-freshness` 一起看。

### 正式環境三個部分與過熱護欄的共同範圍

- 來源：`public.performance_events`，查詢在 `scripts/goals/performance-events.sql`。
- 期間：以台北時間計、到昨天為止的 28 個完整日。
- 排除：Android 與 web 的 session（Android 目前只在模擬器上執行），以及硬體型號為 `arm64`、`x86_64`、`i386` 的 session（iOS 模擬器）。啟動極早期的錯誤還沒有平台資訊，會保留。表內沒有內部人員標記，無法排除開發者與測試人員。
- 前景 session：至少有一筆 `startup`、`sample`、`resume` 或 `thermal` 能耗取樣的 session。
- 會說謊的情況：只有同意診斷的使用者會上傳，預設關閉。每人每天所有遙測合計最多 2,000 筆，這張表保留 30 天且每人最多 4,000 筆，重度使用者的舊資料會先消失。使用者數少時，一支開發機就能左右結果，所以每次都要一起看 `users`。
- 不能用錯誤數除以成功數：成功的 API 紀錄只在安裝後前 2 小時保留且會節流，錯誤則一律記錄。

### 沒有核心同步錯誤的 session 比例（`core-sync`）

- 推動北極星的原因：開始、抵達或完成沒有同步，隊員就看不到同一個集合點，也不會被算成到齊。
- 分子：分母中沒有 `error.api.rpc.sync_group`、`error.api.rpc.background_beat`、`error.api.rpc.apply_core_operation_v3` 的 session。只計伺服器回傳錯誤碼的失敗，也就是 `subsystem` 為 `api`、`authorization` 或 `registration`。斷網與取消的請求會記成 `network` 或 `unknown`，不計入，因為離線是 Local-first 預期會處理的情況。
- 分母：前景 session。
- 方向：越高越好。
- 量測：`node scripts/goals/measure.mjs core-sync`
- 會說謊的情況：伺服器以正常回應傳回的版本衝突不會留下錯誤事件；沒有錯誤碼的 5xx 與逾時會被當成斷網而漏計。
- 目標理由：每 100 次使用最多 1 次遇到伺服器拒絕同步。

### 沒有 JS 致命錯誤的 session 比例（`stability`）

- 推動北極星的原因：行程中 App 掛掉，該成員的位置與抵達就會中斷。
- 分子：分母中沒有 `error.js_fatal` 或 `error.react_render` 的 session。
- 分母：前景 session，加上只留下致命錯誤的 session，避免一啟動就掛掉的 session 從分母消失。
- 方向：越高越好。
- 量測：`node scripts/goals/measure.mjs stability`
- 會說謊的情況：原生閃退與系統因記憶體終止 App 不在這張表裡；掛掉後沒再開 App，事件就不會上傳。
- 目標理由：每 200 次使用最多 1 次。

### 回前景第一秒掉幀 ≤ 5% 的比例（`resume-smoothness`）

- 推動北極星的原因：行進中大多是短暫打開看一眼，回來時卡住就看不到集合點和隊友。
- 分子：`missedFrameRatio` ≤ 0.05 的 `runtime.energy.resume` 取樣數。
- 分母：有 `missedFrameRatio` 數值的 `runtime.energy.resume` 取樣數。
- 方向：越高越好。
- 量測：`node scripts/goals/measure.mjs resume-smoothness`
- 會說謊的情況：每 30 秒最多一筆取樣，連續切換會漏掉；冷啟動不算在內。
- 目標理由：[UI 生命週期壓力檢查](ui-lifecycle-pressure.md)的驗收條件要求每個前景取樣都不超過 0.05（文件稱為 `slowFrameRatio`，程式欄位是 `missedFrameRatio`）。該文件沒有註明由使用者確認，所以仍是 proposed。

### 出現過熱的 session 比例（`thermal`）

- 護住的部分：回到地圖。動畫更順不能換來手機發燙，過熱也不能靠移除毛玻璃解決（[2026-12-15 決策](product-decision-log.md#定位與地圖固定契約)）。
- 分子：分母中至少一次 `thermalState` 為 `serious` 或 `critical` 的 session。
- 分母：至少有一筆已知 `thermalState` 的 session。
- 方向：越低越好。
- 量測：`node scripts/goals/measure.mjs thermal`
- 會說謊的情況：手機發燙可能來自導航、充電或天氣；背景期間沒有定期取樣，只有溫度變化事件。
- 目標：≤ 5%，hold。2026-12-29 使用者決定，原文「出現過熱不超過 5%」，沒有另外說明理由。今天 19.0%（21 個 session 中 4 個，只有 1 位使用者），超過目標；樣本這麼小時，每多一個過熱 session 約差 5 個百分點。

## 尚未量測

| 數字 | 為什麼 | 最少需要什麼 |
|---|---|---|
| `north-star` | 三張資料表未經核准讀取 | 使用者核准以唯讀彙總讀取 `navigation_sessions`、`navigation_member_states`、`navigation_session_history`，並提供排除測試隊伍的方法。不需要新增埋點 |
| 真機背景耗電與位置間隔 | 現有基準是模擬，前景取樣也不涵蓋背景 | 在實機跑一次背景行程並記錄電量與上傳時間 |

`resume-smoothness` 已用 [PR #501](https://github.com/Yupoer/hither_app/pull/501) 合併時間（2026-12-23 02:39 UTC）前後的正式資料檢查：合格比例由 55.9%（34 筆）升為 78.6%（28 筆），中位掉幀比例由 4.6% 降為 1.8%。以時間切分只是近似，因為裝置取得更新的時間不同。其他三項查詢只在假資料上確認過會隨好壞變動。

## 歷史

| 日期 | commit | 北極星 | 隊友位置 | 無線電 | 核心同步 | 穩定 | 回到地圖 | 過熱 | 備註 |
|---|---|---|---|---|---|---|---|---|---|
| 2026-12-29 | c2cb6ae1 | 未量測 | 120 秒 | 31 | 未量測 | 未量測 | 未量測 | 未量測 | 模擬基準；正式環境尚無存取權 |
| 2026-12-29 | 3213e500 | 未量測 | 120 秒 | 31 | 100% | 100% | 66.7% | 19.0% | 首次正式環境量測，1 位使用者；隊友位置與無線電沿用上一列 |
