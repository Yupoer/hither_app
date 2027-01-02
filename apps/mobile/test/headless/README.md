# Headless multi-device client tests

Run from `apps/mobile` on Node >=22.16.0.

For a recorded user-flow proof, use the project [verification skill](../../../../.cursor/skills/verify-hither/SKILL.md) and its [feature map](../../../../.cursor/skills/verify-hither/features/README.md). The skill provides checkout doctor checks, source records, retained evidence, and cleanup. Codex discovers the same instructions through `.agents/skills/verify-hither`.

```sh
npm run test:headless -- --list
npm run test:headless -- --inventory
npm run test:headless
npm run test:headless -- --testNamePattern="offline GPS"
```

The list is generated from the callable registry in `actions.cjs` and the domain `operations-*.cjs` files. Each entry names its production source, input, level and completion condition. `--inventory` checks the reviewed source families, automatic lifecycle entries and narrowly documented unreachable source. Registry counts measure available calls, not passed scenarios. The runner discovers all `src/__tests__/headless*.test.ts[x]` suites; ordinary `npm test` also runs them. Actors start through World IPC and never discover parent test suites.

Set `HITHER_HEADLESS_EVIDENCE` to a new evidence root before running scenarios to record every World's existing commands and responses without adding app actions. Each `world-*` directory identifies its Jest case and keeps `events.jsonl`, final `backend.json`, and `cleanup.json` after scratch removal. Backend Maps serialize as key/value entry pairs so actor ownership survives. Programmatic callers can pass `new World({ evidenceRoot })`. The verification skill contains the PowerShell invocation and result checks.

Each device is an isolated Node process with an independent production module graph, auth storage, file-backed AsyncStorage/SecureStore and real `node:sqlite` database. The default actor mounts real `useGroupState`, `useNavigationSession`, `useDeviceLocation` and `useJourneyNavigation` hooks. `mode: 'app'` mounts the actual App, while `screen: { name, params }` mounts an actual screen or component inside the real providers. External native views become in-memory host nodes. No simulator, operating system, browser or GPU is created. Every `src/**` module remains real, including native wrappers, auth, privacy fences, outboxes, services and SQL statements.

The actor uses the existing platform resolver, assets, ts-jest compiler and Jest ModernFakeTimers, with lazy singleton SDK module factories. It supports the six mock/timer APIs used by runtime.cjs. Source-derived compilation results are cached per checkout; module state and durable storage remain per device. The clock host keeps native node:timers deadlines real while mirroring fake Date, timeout and interval globals into the App. World.advance(ms) retains its bounded steps and all due timers.

On Windows, run the same suites with a CPU budget and a retained resource report:

```powershell
./test/headless/run.ps1 -ResourceReport ./test-artifacts/headless-resources.json --json --outputFile=./test-artifacts/headless-results.json
```

The default 4.5% Windows Job CPU rate applies only to this launch and its descendants. The launcher restores its environment and own rate. Use -Driver jest for specific Jest files, or -Driver trip for the recorded trip. Resource reports keep CPU time, elapsed time, measured host CPU share, native exit and launcher errors. The Node commands above remain available on other hosts and for uncapped diagnostics.

External substitutes are explicit React Native/Expo capabilities, map/search and file inputs, auth/OAuth, purchases, ads, notifications, Live Activity, updates, the native SQLite open call and a Supabase SDK/backend contract. GPS inputs travel through Expo `watchPositionAsync` and the real native wrapper. The scheduler fixture assigns distinct millisecond creation timestamps to scheduled starts within one controlled-clock tick, representing the SQL creation-clock ordering without advancing World time. The backend returns fixture wire rows and receipts; it does not execute Postgres functions, RLS, triggers or an actual Realtime service. Unsupported external methods, RPCs, tables, query shapes, actions and accidental network attempts remain fatal even when production catches them.

## Programmatic scenarios

The JavaScript API is usable directly from Node, independently of the canned Jest assertions. It owns actor worker threads and durable directories.

```js
const { World } = require('./test/headless/world.cjs');
const { LEADER, PEER, GROUP_ID } = require('./test/headless/backend.cjs');

async function scenario() {
  const world = new World();
  try {
    const a = await world.device({ id: 'leader', userId: LEADER });
    const b = await world.device({ id: 'peer', userId: PEER, platform: 'android' });
    await a.perform('group.observe', { groupId: GROUP_ID });
    await b.perform('group.observe', { groupId: GROUP_ID });
    await world.waitFor(b, observation => observation.group.dataSource === 'remote');
    world.hold('ingest_location_batch');
    await a.gps(25.033, 121.565);
    const pending = await world.waitFor(a, observation => observation.durable.locations.length === 1);
    await world.release('ingest_location_batch');
    await world.advance(250);
    return { pending, peer: await b.observe() };
  } finally {
    await world.close();
  }
}
```

`perform(name, input)` dispatches only registry actions. Start resolves when its callback schedules work. Use `waitFor` to observe the durable operation, hook target and accepted receipt. The backend starts with one group, a leader, a member and an ordinary stop. Domain contracts extend this state through actual group, itinerary, navigation, coordination and entitlement operations. Confirm authorization, original session identity and receipt semantics against current migrations when extending fixtures.

For screen operations, use a real screen device, for example `{ id: 'map', userId: LEADER, platform: 'ios', screen: { name: 'Map', params: { groupId: GROUP_ID } } }`. Registry entries call actual rendered callbacks through `device.host.call`; host events retain disabled/visibility guards. `observe().presentation` exposes committed host values, route, provider state and resolved production module paths. Standalone component callbacks may record receipts. Those tests establish component behavior only; the actual parent screen must also run before claiming its downstream business effects.

`location.refresh` resolves a fresh fix after its exact durable location event is acknowledged, including when the continuous watcher accepts that same fix first. The iOS and Android scenarios hold the server ACK, verify refresh remains pending, then assert the resolved coordinates, one ingestion event and the peer projection. A newer watcher fix can supersede an older one-shot result from the same request. The refresh then confirms and returns that newer fix without moving the UI backward. A qualifying already accepted sample reuses its event and original receipt. Peer refresh still requires capture and server receipt at or after the exact request; replay never manufactures a fresh timestamp. It returns null when permission is denied. `journey.stop` invokes the actual callback; a follower clears a personal route while an active shared team target remains.

`device.input` accepts independent external inputs.

| Input | Shape | Boundary |
| --- | --- | --- |
| GPS | `{kind:'gps', latitude, longitude, accuracy?, timestamp?}` | Current Expo callbacks. `gps(lat,lng,options)` is shorthand. |
| Location error | `{kind:'locationError', message:string}` | Current Expo watch error callbacks; removed subscriptions receive no error. |
| Retired GPS | `{kind:'retiredGps', latitude, longitude, timestamp?}` | Deliberately delivers an old removed OS callback for fencing tests. |
| App state | `{kind:'appState', value:'active'|'inactive'|'background'}` | Actual AppState subscribers. |
| Focus | `{kind:'appFocus', value:'blur'|'focus'}` | Actual Android AppState focus subscribers. |
| Permission | `{kind:'permission', status:'granted'|'denied'}` | Expo foreground/background permission response. |
| Permission read hold | `{kind:'permissionRead', action:'holdNext'|'release'}` | Hold only the next Expo `getForegroundPermissionsAsync` response, then release it. Other reads stay immediate. `observe().external.heldPermissionReads` records pending reads; close releases them. |
| Consent context | `{kind:'consentContext', enabled:boolean}` | Real privacy API and hook input seam. This does not invoke the private MapScreen sharing button. |
| Account | `{kind:'account', userId}` | Writes fixture session through real auth storage, then updates mounted actor context. This does not test login UI. |
| Alert choice | `{kind:'alert', index}` | Explicit response to a captured native Alert; never auto-confirms. |

Set `device.online = false` to reject external SDK requests and suppress delivery. Set `device.realtime = false` to drop Realtime only. `restart()` replaces the process while preserving that device's files, connection controls and observed group. `observe()` returns actual committed hook values plus read-only durable rows, actor identity, clock and external resource counts. The backend trace is supporting wire evidence, not a replacement for those observations.

`world.hold(rpcName, {deviceId?, phase:'execution'|'delivery'})` delays a selected external request. Execution is the default and keeps GPS pending before server acceptance. Delivery captures the response immediately and releases that exact older response later. `release` releases existing holds and lets later calls proceed normally. `release(rpcName, {keep:true})` releases only requests already held and keeps later requests held for separate ACK assertions.

`advance(ms)` advances all device fake clocks by a bounded amount. IPC, watchdogs and React task scheduling stay on real time. `settle()` drains tracked external responses, events and React turns without advancing time or running infinite polling timers. Thirty rounds is a failure. A pending held request is allowed. Test command, boot and exit watchdogs bound wedged children. Close unmounts React, cancels pending SDK work, checks native listeners/channels, closes SQLite and clears device-owned timers before exit. A missing disposal receipt or crash fails the scenario and terminates only that world's child.

Each device serializes React `act` scopes while continuing to receive IPC and await transport outside that queue. Concurrent commands therefore cannot overlap foreground effects with unmount. React's unsupported-overlap warning remains a sticky harness failure.

## Recorded Tokyo trip

Run the three-traveler scenario from `apps/mobile`. Choose a new output directory for each run.

```sh
node test/headless/tokyo-trip.cjs ./tokyo-run-1
```

The same scenario is automatically discovered as `headlessTokyoTripScenario.test.ts`. Set `HITHER_HEADLESS_TOKYO_OUTPUT` to a new directory when detailed records are required. CLI and Jest refuse an existing directory. Without an output path the Jest case keeps its checks in memory.

The runner saves exact command inputs with actor generation in `inputs.jsonl`, and every action and each traveler's observations in `observations.jsonl`, a readable `transcript.md`, and named behavior checks in `summary.json`. It mounts the real App in iOS and Android modes, records local notification receipts and live map inputs, and covers an abrupt offline process restart and a powered-off overnight clock gap. An exit code of 1 can mean a behavior mismatch; inspect `harnessFailure` separately. These records do not establish real push delivery, map drawing, or overnight operating-system behavior.

## Background journey benchmark

Count the network and storage work of one simulated background hour during an iOS team journey. Run it from `apps/mobile` with a new output path. It refuses an existing file.

```sh
node test/headless/bench-background-journey.cjs /tmp/bg-journey.json
```

A leader and a member mount the real Map screen with the native location capability. The leader starts a shared journey to a stop about 10 km away, and both devices move to `background` in `teamNavigation` mode. Every 60 s of fake time, each device receives one `HitherLocation` `onBackgroundLocation` sample, which is the native module's journey throttle. The devices walk at 84 m per minute and stand still from minute 25 to minute 35. After 60 minutes the member returns to `active` for a 10 s resume window.

Each device's Live Activity row is seeded on its first progress write, as the App-level Live Activity owner (not mounted on this screen) would have upserted it with an ActivityKit token.

The JSON reports each bucket per device. `backgroundHour.<device>.all`, `.moving` and `.stationary` give per-hour rates for backend calls, network exchanges (HTTP requests, delivered Realtime messages and received pushes), modelled Realtime heartbeats, radio wake windows with and without the socket, and APNs pushes by kind. A radio wake window is a 30 s bucket with any traffic. The socket model sends a heartbeat every 25 s while a channel is open and for the SDK's 50 s empty-channel disconnect delay. Backend requests are grouped by table read or write, RPC, edge function and auth call, with error responses counted. The buckets also count delivered Realtime events, Realtime subscribes and removals, Live Activity and other native calls, Maps receipts, AsyncStorage, SecureStore and SQLite writes, and uploaded location events. Two runs of the same checkout produce identical JSON apart from `command`.

Pushes come from a model of the send-push triggers, because the fixture backend runs none. The model switches to the background-beat trigger set when `supabase/migrations/*_background_beat.sql` exists. Silent `navigation_session` pushes reach a background device through its real notification task; alert and Live Activity pushes are counted only.

The benchmark cannot see socket reconnects, real `fetch` retries and deadlines, real APNs delivery or OS suspension. The fixture's auth client refreshes once per concurrent caller, while the real SDK shares one in-flight refresh. Treat `auth:refreshSession` counts as an upper bound.

## Coverage and limits

For a changed-location-only pass, run `--testNamePattern="changed location exchange on"` with retained World evidence. Its four scenarios cover visible SDK interruption and recovery with personal arrival and continued sharing, mixed offline queues and returned state, the real members refresh with a connected peer, and passive background callback delivery plus the captain's saved schedule. `world.processMeetTimes()` explicitly invokes the `process_meet_time_pushes` backend fixture. `world.advance()` never invokes that cron. Inspect `scheduledPushes` in retained backend evidence for the scheduled navigation envelope. These are external contract fixtures; actual SQL, deployed cron, push delivery and OS background wakeups require their own evidence. Do not present this partial run as the complete functional denominator.

Functional scenarios specify iOS and Android platform modes. The resolver selects production platform files as well as Platform.OS branches; inspect `presentation.resolved` when asserting this distinction. A mixed-platform scenario publishes from iOS to an Android peer. Existing location and journey cases cover pending-before-ACK, missed-event recovery at the mode-scaled subscribed fallback poll (240 seconds while idle), offline persistence/restart/retry, account/privacy fences and Start/End ordering. Domain scenario suites add actual screen and provider operations. Run the current suites and report their results; historical test counts do not establish a new head's coverage.

The group transport uses `sync_group` envelopes. A hold can select the real payload with `world.hold('sync_group', { phase: 'delivery', matches: operation => operation.args.p_location_events.length > 0 })`; this distinguishes location-containing replies from empty reads and unrelated core work. Trace assertions read the exact envelope and reply. Do not add retired RPC aliases or infer an ACK from a newer coordinate.

`functional-scenarios.json` defines a separate finite execution denominator. Run `node test/headless/scenario-coverage.cjs <same-source-jest-results.json> [report.md]` after the complete run. It requires all referenced cases on their declared platforms and all critical families; skipped or unexecuted cases cannot pass. See [functional coverage and disconnection tolerances](../../../../docs/headless-functional-coverage.md).

`operation-inventory.json` records reviewed behavior families. Registry source anchors connect those families to actual entries. `source-inventory.json` fingerprints exported functions, callbacks and lifecycle owners so source changes require a fresh coverage review. Only refresh that snapshot after reviewing the changed behavior and its scenarios. It is a review gate, not execution coverage.

Map rendering, gestures, native sensor accuracy, Swift/Kotlin execution, OS background restrictions, real pushes/purchases, Supabase security/SQL and physical device behavior require separate verification. Child Jest coverage is not merged into the parent report; this suite makes no changed-function coverage claim for child-loaded modules. Stable test identifiers in production views identify actual callback hosts without replacing business logic.

The location fixture follows the bounded ingestion contract in `supabase/migrations/20260929173500_location_rejection_idempotency.sql`. A new event must have a strictly newer captured timestamp; an equal timestamp returns `stale_sample`. An existing accepted event ID with the same actor, group, captured timestamp and coordinates is ACKed without another Realtime update. Device-local sequence is not a cross-device ordering authority.

Membership participation alerts mirror `supabase/migrations/20261029164903_journey_membership_notification_events.sql`. A changed solo flag emits one durable solo/follow row; an unchanged flag emits none. Self membership deletion emits leave only while the group still exists. Fixture execution does not prove that the SQL trigger has been deployed.

### Authentication and Store suites

`scenarios-auth.cjs` maps authentication families to `headlessAuthScenario.test.ts`; `operations-store.cjs` maps Store and native families to `headlessStoreScenario.test.ts` and `headlessStoreNativeScenario.test.ts`. `headlessInventoryContract.test.ts` checks both maps. Store purchases use fake expo-iap events for the selected platform; ad earned events enter verification and cannot grant tokens, and only the backend SSV input grants the wallet.

These are function and state proofs. They do not establish native UI layout, physical-device sign-in dialogs, delivery of real email, production OAuth configuration, real StoreKit/Play, advertising SSV, APNs/FCM, Supabase SQL/RLS, OS scheduling or physical background execution. AppNotice subscription state does not prove the app renders a visible notice.
