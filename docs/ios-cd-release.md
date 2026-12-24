# iOS CD release routes

Use the Mac by default for a new iOS binary. For an explicitly requested
GitHub Actions build or validation, dispatch
[CD iOS TestFlight](../.github/workflows/cd-ios-testflight.yml) on `master`
with the reviewed 40-character `source_sha` and select the requested mode.
The default, `inspect-release`, only reads EAS metadata. The native modes are always
manual. `ota` can also start from
[automatic OTA](#automatic-ota-after-master-ci).

`inspect-release` and `ota` use `ubuntu-latest`. The four native modes use
`xcode-27` and verify Xcode 27.0 before native work. OTA skips Xcode and CocoaPods
setup while retaining source, CI, backend, compatibility, intent and readback
guards.

## Automatic OTA after master CI

[CD iOS auto OTA](../.github/workflows/cd-ios-auto-ota.yml) runs after each
successful `master` push CI run. It compares the commit with the newer of the live
production OTA and the recorded binary, then takes one of these decisions.

| Decision | When | What to do |
| --- | --- | --- |
| `publish` | The bundle changed, the binary accepts it, and no backend file changed. | Nothing. It dispatches the `ota` mode with every existing guard. |
| `none` | Devices already have this bundle. | Nothing. |
| `needs_binary` | The compatibility gate rejects the source. | Build for TestFlight, then update the binary record. |
| `needs_operator` | `supabase/migrations` or `supabase/functions` changed since the delivered bundle, or the live OTA is not on `master`. | Deploy and verify the backend, then dispatch `ota` with `backend_verified=true`. |

The last two decisions leave a warning on the run and publish nothing. After a
successful upload, the Mac submit flow opens a PR that sets
[the binary record](../release/ios-production-binary.json) to the new build with
state `UPLOADED`, and merges it once CI passes. If that step fails, run
`python3 -B scripts/record-ios-binary.py --release-dir "$release_dir"`. A stale
record blocks every automatic OTA with `needs_binary`.

## Release scripts

Use a clean checkout of the reviewed `master` SHA and a private output directory
outside the checkout. Run the selector without `--execute` to print the route and
its compatibility evidence. Add `--execute` to run the selected route.

```sh
python3 -B scripts/ios-release.py --source-sha "$source_sha"
python3 -B scripts/ios-release.py --source-sha "$source_sha" \
  --release-dir "$release_dir" --execute --backend-verified
```

| Route | Script and options |
| --- | --- |
| Production OTA | `ios-release-ota.py --source-sha "$source_sha" --release-dir "$release_dir" --backend-verified` |
| Mac production build and startup | `ios-release-local.py --source-sha "$source_sha" --release-dir "$release_dir"` with optional `--simulator "$udid"` |
| Signed IPA only | `ios-release-local.py` with the same arguments and `--build-only` |
| Mac build, startup gate and submission | `ios-release-local.py --source-sha "$source_sha" --release-dir "$release_dir" --submit --backend-verified` |
| Verify an existing IPA | `ios-release-upload.py --source-sha "$source_sha" --ipa "$ipa_path" --sha256 "$ipa_sha256" --release-dir "$release_dir" --verify-only` |
| Inspect an existing submission | `ios-release-upload.py` with the same IPA identity arguments and `--submission-status` in place of `--verify-only` |
| Explicit GitHub Actions mode | `ios-release-actions.py --source-sha "$source_sha" --release-dir "$release_dir" --mode <mode>` with `--backend-verified` for `submit` |

Run the scripts from the checkout root with `python3 -B scripts/<script>`. OTA
requires an eligible binary record and a mobile product change. The selector
uses the Mac when the record cannot establish compatibility. A compatible
source with only non-product changes since the recorded baseline needs no app
release. A Git-only request ends at Git verification. Cloud modes remain explicit.

The selector accepts `--submit --execute --backend-verified` when its route is
`local`. Use a new private release directory on the trusted Mac. The builder
retains the fresh IPA's source and SHA-256 in memory until submission. Build
receipts support verification and status recovery. Submission of a build from
a completed or interrupted invocation requires starting a fresh trusted build
after reconciling any previous upload.

The default submission transport is EAS. To use the Mac's `xcrun altool`, set
`ASC_KEY_ID`, `ASC_ISSUER_ID` and an absolute `ASC_KEY_PATH` outside the checkout
and add `--transport apple` to the local builder command.
For Actions routes the saved run ID and outcome allow another invocation to
watch the existing run.

## Build on the Mac by default

1. Pin the reviewed `master` SHA and verify that its `master` push CI passed.
   Work in an isolated checkout of that SHA on the Mac. From another host use
   the existing `mac-codex` SSH connection. Check the installed Xcode, iOS SDK,
   Node 22 and the CocoaPods version in `ios/Podfile.lock`. Load the Mac's
   existing release credentials. If the Mac route is blocked, report the
   missing prerequisite and wait for an explicit cloud request. Check for
   in-progress production builds or uploads first; GitHub's concurrency group
   does not cover the Mac.
2. From the checkout root on the Mac, after required production backend changes
   have been verified, run the builder with a new private absolute directory
   outside the checkout. It needs no terminal input, so it can run over SSH or
   from an agent:

   ```sh
   python3 -B scripts/ios-release-local.py --source-sha "$source_sha" \
     --release-dir "$release_dir" --submit --backend-verified
   ```

3. The builder checks the IPA's integrity, signature, App and widget IDs and
   versions, embedded runtime, and production channel. Keep the IPA, matching
   archive and dSYMs for [crash investigation](crash-investigation.md#retain-signed-build-symbols).
   For a local build-only request, use `--build-only` in place of
   `--submit --backend-verified`.
4. The builder submits without a prompt once both
   [Release startup](ios-release-startup-validation.md) cold starts in `startup/`
   passed for this source and version, their screenshots still match the receipt,
   and the production profile takes remote auto-incremented build numbers, so the
   fresh build cannot reuse one App Store Connect already has. `local-build.json`
   records `visualReview: automated`; look at the screenshots afterwards when a
   change is visual. The transport rechecks the pinned source and IPA SHA-256
   before uploading.
5. Check Apple processing and device acceptance separately. If the invocation
   is interrupted or the upload status is unclear, preserve the release directory
   and use `--submission-status` or the private submission logs, then reconcile
   the result in App Store Connect before a new attempt. The submit flow records
   the uploaded build itself.

## Install CI and CD dependencies

CI and CD use pinned Bun 1.4.4 with Node 22 retained for Jest, Node test runners,
Expo, EAS and dependency postinstall scripts. `bun run test` still runs Jest.
The EAS command remains pinned as `bunx --package eas-cli@21.0.2 eas`.
EAS local native builds still select npm internally from `package-lock.json`.
Changing that selection requires a separate app lockfile migration. This change
covers the workflow-owned commands and preserves the native build inputs.

[The shared installer](../scripts/install-mobile-dependencies.sh) runs
`bun install --frozen-lockfile`. Bun imports the canonical `package-lock.json`
in memory without writing a Bun lockfile or changing dependency versions.
The installer explicitly runs the locked Skia and unrs-resolver postinstall
scripts with Node, then applies all patches with `--error-on-fail`. Skia needs
that script to copy the prebuilt native libraries used by its podspec.

Normal CI installs a fresh dependency tree. Previous npm cache timings do not
establish Bun cache acceptance. The manual cache benchmark remains available
with a new Bun cache key and receipt schema. It compares actual installed
package names and versions against the lockfile, hashes the installed layout
and patched targets, and checks runtime alignment. It does not require npm's
`node_modules/.package-lock.json`. Enable installed-tree reuse only after Bun
passes the existing runner-specific benchmark criteria.

## Full delivery and evidence map

```mermaid
flowchart TD
  change[Reviewed source change] --> pr[PR CI: tests, acceptance map, changed-function coverage at least 85 percent]
  pr --> master[Reviewed integration and exact-source master-push CI]
  master --> dispatch[Manual dispatch on master with source SHA and mode]
  dispatch --> trust[Exact checkout and master ancestry guard]
  trust --> inspect[inspect-release: read-only EAS metadata on Linux]
  trust --> preflight[preflight: Xcode, dependencies and Swift compile probe]
  trust --> admission[Exact-source successful master-push CI for release modes]
  admission --> ota[ota: current master, backend attestation, binary compatibility]
  admission --> launch[validate-release, build-only, submit: full Release simulator gate]
  ota --> route[Active unconditional production route]
  route --> otaIntent[Retain immutable unknown OTA intent]
  otaIntent --> publish[Publish production iOS update]
  publish --> readback[Exact-group and latest-channel iOS readbacks]
  readback --> client[Native startup and JS boot or foreground selection]
  client --> js[Executed JS identity remains unobserved by this workflow]
  launch --> launchReceipt[Two cold starts and source-equivalent launch receipt]
  launchReceipt --> buildIntent[build-only or submit: retain unknown build intent]
  buildIntent --> build[Local signed EAS build and remote auto-increment]
  build --> ipa[Exact private IPA signature, bundle, version, runtime and channel checks]
  ipa --> submitIntent[submit: backend attestation and retained unknown upload intent]
  submitIntent --> upload[EAS submit exact path and wait]
  upload --> apple[Apple processing remains unknown without separate observation]
  dispatch --> outcome[Always attempt safe journal and final outcome retention]
  backend[Separate production backend deployment and verification] --> ota
  backend --> submitIntent
```

PR CI verifies the proposed patch. Release admission requires a successful
`master` push CI run for the exact selected source and its current attempt.
An ancestor source is permitted for native modes. OTA requires current master
immediately before publication. A release plan is read-only until execution is
requested.

| Owner | Evidence and limit |
| --- | --- |
| [CD workflow](../.github/workflows/cd-ios-testflight.yml) | Trust, modes, prerequisites, locks, fixed commands and artifact transport. |
| [CI admission](../scripts/check-release-ci.mjs) | Exact source, repository, master-push run and current successful attempt. |
| [Compatibility gate](../scripts/check-ios-ota-compatibility.py) | Per-path OTA admission against binary provenance or reviewed compatibility blobs, plus runtime and channel checks. It does not inspect an installed App. |
| [OTA verifier](../scripts/verify-ios-ota-publication.py) | Published identity, exact-group readback and latest production-channel iOS identity. It does not observe client application. |
| [Inventory reducer](../scripts/inspect-ios-release-inventory.py) | Sanitized independent EAS metadata, including blocked results. EAS candidates do not prove Apple processing or installation. |
| [Simulator gate](../scripts/run-ios-release-launch.py) | Full source-equivalent Release build, two cold starts and sanitized diagnostics. It does not launch the signed device IPA. |
| [Attempt writer](../scripts/write-ios-cd-outcome.py) | Strict local attempt events and immutable pre-write snapshots. It performs no release actions. |
| [App OTA lifecycle](../apps/mobile/src/utils/otaUpdates.ts) | Shared manual and automatic check/fetch/runtime reload, including SDK rollback directives. |

## Production OTA and compatibility policy

The unattended `ota` route requires the reviewed
[compatibility record](../release/ios-production-binary.json). Legacy version 1
records use `sourceSha` for observed binary provenance. Version 2 records use
`kind: reviewed_compatibility`, an ancestor `comparisonBaselineSha`, an explicitly
unknown `binarySourceSha: null` and exact reviewed mobile blob pairs. Both kinds
name the runtime, app version, build, production channel, Apple state and
evidence. Ambiguous provenance and non-object records return structured
`invalid_binary_record`.

The already approved local Hither release path treats the latest GitHub source
as the authoritative compatibility comparison baseline. This operator source
attestation is distinct from observed binary provenance. Missing historical
build 79 IPA bytes alone are not a mandatory blocker for that approved path.
The guarded CD route can now represent that attestation through a version 2
record. The current record, `release/ios-production-binary.json`, names its review in
its `evidence` field. It does not manufacture binary source provenance. Real runtime compatibility,
authentication and a publication receipt still need their own evidence.

The gate judges every mobile path that changed since the recorded binary source
or comparison baseline. The first matching row of `PATH_KINDS` in the gate
decides the path. A path that matches no row needs a binary.

| Kind | Paths | Verdict |
| --- | --- | --- |
| `bundle_irrelevant` | `__tests__/`, `test/`, `docs/`, `scripts/`, Markdown, ESLint, Jest and TypeScript configuration | Ignored. |
| `js` | `App.tsx`, `index.ts`, and JavaScript, TypeScript and JSON under `src/` | OTA. A new runtime import of a package needs a binary when the package is neither a baseline `dependencies` entry nor a baseline `Podfile.lock` source. Type-only imports do not count. |
| `package_manifest` | `package.json` | Ignored when only `scripts`, `devDependencies` or `engines` changed. Any other field change needs a binary. |
| `package_lock` | `package-lock.json` | A changed package needs a binary when either `Podfile.lock` names it, or when its installed copy has `ios`, `android`, `cpp`, a podspec, `expo-module.config.json`, `react-native.config.js` or `app.plugin.js`. A changed package without an installed copy at the locked version also needs a binary. Other changes are OTA. |
| `native_module_source` | Swift, Kotlin and Objective-C under `modules/*/ios` and `modules/*/android` | The gate compares the exported API of the module directory at both commits. The API is the Expo Modules DSL calls with their closure signatures, `RCT_*` macros, `@Field` and `EventDispatcher` declarations, and string dictionary keys. An unchanged API admits OTA. A changed API needs a binary. |
| `native_config` | `ios/`, `targets/`, `plugins/`, `patches/`, other `modules/` files, `app.json`, `app.config.ts` and `eas.json` | Needs a binary. |

`nonOtaMobilePaths` maps each path that needs a binary to its kind and reason.
A version 2 record admits such a path when its reviewed blob SHA matches the
source. A record entry whose baseline blob SHA differs from the baseline returns
`reviewed_compatibility_blob_mismatch`. `nativeFixesNotDelivered` lists native
paths with an unchanged API and every path that the record admits. Their
changes reach users only with the next binary.
`bundleChanged` reports whether an OTA would ship a changed bundle.

The release plan selects `ota` when the source is eligible and `bundleChanged`
is true. It selects `local` with `native_fixes_need_binary` when the only
product changes are native fixes, and `none` when nothing ships. The gate
checks the app and embedded iOS runtime and EAS production build channel. The
publication verifier separately checks the active unconditional production
branch. A missing, stale or incompatible record stops before publication.

Set `backend_verified=true` for `ota` or `submit` only after required production
backend changes are deployed and verified. This is an operator attestation;
the workflow neither deploys nor independently attests the backend.
The existing `HITHER_GITHUB_ACTIONS` secret supplies step-local `EXPO_TOKEN`.
The pinned EAS 21.0.2 command loads production environment values before config
evaluation and publishes iOS only. HTTPS legal URLs, current master and the
existing source/runtime/channel guards remain required.

EAS wire contracts differ. `update` and `update:view` format a string branch;
`channel:view` retains GraphQL branch objects inside `Update[][]`. The verifier
checks only the latest nested group and exactly one matching iOS update.
Android may appear first and have another runtime. Wrong iOS ID, group, source,
runtime, message, rollback flag, malformed branch or conditional route rejects.
A matching older group cannot hide a superseding latest group.

SDK 57 can report `isRollBackToEmbedded=true` with `isAvailable=false` or
`isNew=false`. Either directive is actionable through the existing shared
flight. Concurrent automatic and manual callers retain one fetch/reload chain,
existing manual failure statuses and silent embedded-launch notice behavior.
`Updates.reloadAsync` reloads the React Native runtime inside the existing OS
process. It does not explain a missing OS PID.

## Native build and TestFlight

| Mode | Work performed |
| --- | --- |
| `inspect-release` | Linux read-only EAS build/channel/update inventory. |
| `preflight` | Xcode and dependency checks plus a Release compile of the patched Expo Swift actor for the iOS Simulator. |
| `validate-release` | Full Release simulator build and two verified cold starts. |
| `ota` | Guarded iOS publication and exact remote readback. |
| `build-only` | Full simulator gate, signed local EAS build and exact IPA verification. |
| `submit` | Same native gates and upload of that exact private IPA path. |

The simulator build and signed IPA target different platforms. Use
`validate-release` for startup diagnostics. For a requested cloud build and
upload, run `submit` once rather than running `validate-release` or `build-only`
first. If a signed IPA with matching launch evidence already exists, recover
and verify it, then submit that exact file without running another build.

EAS Build history supplies candidates. An IPA built locally on the GitHub Xcode
runner may not appear there. A finished EAS build does not prove Apple
processing, installability, installation, native compatibility or executed JS.
Native modes remain explicitly selectable when the binary record blocks OTA.

The full simulator gate follows [startup validation](ios-release-startup-validation.md).
It requires two 45-second cold starts, verifies real App startup and records
screenshot hashes. The simulator temporarily injects the production update
channel into `Expo.plist`, restores the source file and verifies the compiled
App. Its receipt is source-equivalent Release evidence. The signed device IPA
uses EAS remote auto-increment and is not the simulator artifact.

The simulator inherits EAS production environment values and overlays checked-in
`build.production.env`. Profile values win, matching the pinned signed-build
merge. Supported flat profiles use EAS's default `distribution=store`, store-first
environment inference and explicit environment precedence. Effective preview or
development env rejects. Inheritance and relevant iOS-specific env/inference
overrides reject explicitly rather than silently differing from EAS. Env values
must be strings. No environment dump or secret fingerprint is retained. Server
values can still drift between simulator and signed build.

The workflow verifies the exact private IPA's integrity, signature, app/widget
bundle IDs, source app version, embedded runtime and production channel. Its
receipt records the actual signed build number and IPA SHA-256. Submission uses
only `$RUNNER_TEMP/Hither-production.ipa`, never `--latest` or a candidate URL.
A separate receipt after successful pinned EAS `submit --wait` reports
`easUpload=reported_complete`, `appleProcessing=unknown` and
`deviceAcceptance=not_verified`. No Apple query is added.

For the 2026-10-29 audit/correction round, physical-device and production
behavioral tests are explicitly excluded as completion gates. Their statuses
remain unverified. CI, preflight, a simulator receipt and EAS upload completion
each retain their own scope. None establishes Apple processing, installed-device
or production behavior. Visual screenshot review remains pending.

## Attempt evidence and interrupted writes

The three mutation modes and `validate-release` share `cd-ios-production` with
cancellation disabled. Validation is read-only but is a sensitive production
reader: its cold-launch gate can select a compatible production OTA, and this
workflow does not observe executed JS identity. The common lock prevents this
workflow's OTA publication from interleaving with that validation.
Only `inspect-release` and `preflight` use distinct run-and-attempt diagnostic
keys, so those two cannot replace a pending production-group writer.
`validate-release` still occupies the common group and can replace a pending
member under GitHub's one-pending behavior. This preserves within-workflow read
consistency; it is not a durable FIFO queue and does not lock external
publishers, master changes or server environment changes.

GitHub reruns of `ota`, `build-only` and `submit` reject when `run_attempt` is
greater than one, including pre-mutation failures. Read-only `validate-release`,
`inspect-release` and `preflight` remain rerunnable. After direct outcome
inspection, a fresh dispatch is another operator
intent even at the same source SHA. No source-only deduplication, automatic
retry, rollback or recovery mode is implemented.

Every journal event has exactly six keys. Source is a full lowercase SHA, run ID
is numeric, attempt is a positive integer, and mode, phase and status are finite
allowlists. A trusted workflow-local early-failure serializer may use null source
or mode for invalid dispatch inputs. Those values authorize nothing.

```json
{"sourceSha":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","runId":"12345","runAttempt":1,"mode":"ota","phase":"ota_publication","status":"unknown"}
```

The writer validates existing journal identity and atomically replaces the
complete JSON Lines file. It serializes no free text, provider output, URLs,
paths, credentials or environment values. Source trust must pass before any
selected-checkout helper executes, including an `always()` finalizer. A source
without the new helper fails before release work and gets the trusted fallback;
tooling is not silently fetched from a different revision. Invalid final journal
data is replaced by a safe unknown event while finalization still fails.

Before OTA publication, signed build/remote auto-increment, or EAS submission,
the workflow writes an immutable six-key unknown intent and uploads its exact
path with the pinned artifact action. Names contain run ID, attempt and phase.
Default success gating and the mutation shell both require successful intent
retention. Failed retention permits zero remote mutations. Final journal/outcome
and successful operation receipts have separate names and never overwrite the
uploaded intent. Retention remains 14 days. Signed IPA, screenshots, raw EAS
responses, provider URLs and raw native logs are excluded from artifacts.

A remote command can be accepted before a local failure, lost response or
invalid output. Its mutation outcome remains unknown. Validated publication
output records publication passed separately from failed readback. Successful
EAS wait records upload passed and Apple processing unknown. A selected mode
or signed-build receipt cannot imply successful upload.

A blocked inventory parser retains its nonzero exit and existing sanitized
receipt. Earlier auth/JSON failures get an attempt failure with no fabricated
inventory. Ordinary failures trigger `always()` outcome retention. Hard runner
loss, forced cancellation, GitHub outage, deletion or expiry can still prevent
later evidence. A retained pre-write intent then supports only an unknown
remote outcome. Artifact delivery is not an exactly-once guarantee.

## Failure history and triage

Record run ID, attempt, pinned source, mode and first failing step. A cleanup
Node deprecation warning does not explain an earlier exit. Compare each gate
with its own retained evidence before another dispatch.

| Historical failed run | First failed gate in retained job logs | Follow-up evidence |
| --- | --- | --- |
| [40431629922](https://github.com/Yupoer/hither_app/actions/runs/40431629922) | The Expo token input was empty before EAS queries. | PR #330 mapped the existing secret; later runs authenticated. |
| [40456813396](https://github.com/Yupoer/hither_app/actions/runs/40456813396), [40459732842](https://github.com/Yupoer/hither_app/actions/runs/40459732842) | Inventory rejected a verified iOS update with a noncanonical platform label. | The first parser change did not fix it. PR #335 passed inventory in [40469578841](https://github.com/Yupoer/hither_app/actions/runs/40469578841). |
| [40471132413](https://github.com/Yupoer/hither_app/actions/runs/40471132413) | Runner CocoaPods version disagreed with `Podfile.lock`. | PR #336 pinned the version; the next run passed this gate. |
| [40474400700](https://github.com/Yupoer/hither_app/actions/runs/40474400700) | Generated privacy categories had the same disclosures in a different order. | PR #337 compares the disclosures while still rejecting changed content; the next run passed this gate. |
| [40479104034](https://github.com/Yupoer/hither_app/actions/runs/40479104034), [40486179433](https://github.com/Yupoer/hither_app/actions/runs/40486179433), [40538498115](https://github.com/Yupoer/hither_app/actions/runs/40538498115) | The full Release simulator did not reach the startup breadcrumb. | The [last run's sanitized diagnostic](https://github.com/Yupoer/hither_app/actions/runs/40538498115/artifacts/12752148731) shows `ProcessLookupError`, no matching crash report, and no runtime log signal. The cause remains unproven. PRs #339 and #340 added diagnostics, not a root-cause fix. |
| [40696292714](https://github.com/Yupoer/hither_app/actions/runs/40696292714) | The full Release simulator did not reach the startup breadcrumb. | The sanitized diagnostic reports `appProcessState=absent`, `processAlive=false`, and `simulatorState=booted`. Bundle-only system log hints include `jetsam` and `watchdog`; the earlier probe could not attribute either signal to the launched App PID. The cause remains unknown. |
| [40816052797](https://github.com/Yupoer/hither_app/actions/runs/40816052797), source `57d91e882a0f8fb3e2798c4fe2e5243624b0a0f1` | Source CI and toolchain passed; cold launch failed on attempt 1 while waiting to observe the startup breadcrumb. | The [sanitized diagnostic](https://github.com/Yupoer/hither_app/actions/runs/40816052797/artifacts/12873064423) reports original host PID alive at launch, App absent, simulator booted, no matching crash report or runtime signal, empty PID-correlated signals, and bundle-only `jetsam`/`process_exit` hints in a seven-second window. `exitCode=1` belongs to the failed gate command, not the App. Cause remains unknown. |
| [40834930383](https://github.com/Yupoer/hither_app/actions/runs/40834930383), source `3fe702a3c55dc726cf661bbba288e62cb6727615` | Runner preflight rejected the launch capture capability check before any App build. | The help reader inspected stdout only. Real child-command fixtures reproduce rejection when identical supported help is on stderr or split between streams. The correction reads both streams for this help call; exact Xcode 27 stream routing still requires native observation. This run supplies no new App crash evidence. |
| [40837853209](https://github.com/Yupoer/hither_app/actions/runs/40837853209), source `1ddd65a85e55462f023aaa8c00d02b4a1f7b50b2` | Help preflight and full Release compilation passed; cold launch failed on attempt 1. | Dispatcher-read [diagnostic](https://github.com/Yupoer/hither_app/actions/runs/40837853209/artifacts/12883846272) attributes signal 5 to the original executable-checked PID during launch observation. The App was then absent, the simulator remained booted, and no matching report, fixed console/runtime pattern or PID-correlated system hint was observed. This establishes SIGTRAP termination, not its trap site or a link to historical phone reports. |
| [40898632385](https://github.com/Yupoer/hither_app/actions/runs/40898632385), source `a608d6356b0ca78804414c7fdab8954c78ba7cbb` | The host debugger self-check failed before simulator creation or App build. | Dispatcher-read [diagnostic](https://github.com/Yupoer/hither_app/actions/runs/40898632385/artifacts/12909020858) reports `debuggerCheck.probe=exited` at `continue`, without an exit status. This is an LLDB-reported state; it does not establish a new App failure or uniquely identify the fixture failure. |
| [40911535088](https://github.com/Yupoer/hither_app/actions/runs/40911535088), source `1e59472809f67f8bbc4b4156ab8b0c707546f631` | The host check captured the expected named trap frames and completed its release sequence, then failed cleanup before App build. | Dispatcher-read [diagnostic](https://github.com/Yupoer/hither_app/actions/runs/40911535088/artifacts/12913723304) reports stopped/exception, `fixtureRelease=sent` and `cleanupFailed=true`. These are fixture frames, not an App crash stack. The old diagnostic does not identify the failing cleanup operation. |
| [40925347925](https://github.com/Yupoer/hither_app/actions/runs/40925347925), source `1c63c3fb6456befb4900657327971f57aa70d2bf` | Host preflight, pods, Release compilation and App metadata passed; the original App again terminated with signal 5 during cold-launch observation. | The dispatcher-read [diagnostic](https://github.com/Yupoer/hither_app/actions/runs/40925347925/artifacts/12922421361) reports an absent App and no matching report or frames. The separate replay reached its collector deadline with inferred stage `continue`. That stage was derived from an attach marker; it cannot distinguish a running replay, a blocked debugger call or cleanup. Contextual termination keywords remain unattributed. |

The last run was dispatched separately from this patch. No rerun or guessed
native fix is part of the contract repair. Future logs contain fixed UTC stage
markers for preflight, simulator setup, Pods, Xcode build, metadata and cold
launch. These reveal stage boundaries; they neither diagnose nor fix App loss.
The env overlay also does not establish a native startup fix.
An absent observed phase does not prove the App never emitted a ready phase.

`ProcessLookupError` alone is not an App crash or PID-probe defect. The sanitized
probe distinguishes original/replacement/absent matching App executables and
simulator state. Bundle-only system hints do not attribute termination to the
App. `pidCorrelatedSystemSignals` requires exact bundle ID and launched PID in a
recognized termination-target form, in the same Apple NDJSON record and inside
the launch interval plus one-second grace. The logging daemon's process ID is
not the App PID. A correlated hint remains an observation rather than a cause.
An unavailable probe failed; an empty list proves only no matching evidence was
found. Advisory diagnostics never turn failed launch into success.

The original launch now redirects stdout/stderr to separate per-attempt files.
Only allowlisted `consoleSignals`, `consoleProbe` and `consoleTruncated` reach
the diagnostic artifact. Parsing reads at most 1 MB per stream. Capture is
runner-local and can continue until App or runner teardown, including after a
successful second launch. Regular log files do not impose a byte limit on App
output. Raw console and unified logs
remain on the runner and are not uploaded. The existing bounded crash-report
wait runs before system-log readback so delayed log flushing can be observed.

A passive Darwin kqueue observer registers the returned launch PID after
checking its installed executable path, then checks that path again. A matching
kernel exit event produces `processExitProbe=observed`; `appExitCode` is present
only for a normal exit with an OS wait status, and `appExitSignal` only for a
signal termination. Kernel exit detail is reported separately as
`appExitDetails`. An exit notification without status leaves `appExitKind`
unknown. `not_observed` means registration succeeded but no exit event was read;
`unavailable` covers unsupported, failed or raced registration. Early exits
before attachment can be missed. Executable-path checks do not establish a
process generation if the same executable replaces a reused PID. These limits
preserve uncertainty. `appExitObservedDuring` distinguishes observation during
the launch check from later failure collection. It records when evidence was
read, not the exact OS exit time; an exit collected after failure does not prove
it preceded or caused that failure. Kernel flags and status follow Apple's public
[event definitions](https://github.com/apple-oss-distributions/xnu/blob/main/bsd/sys/event.h)
and [process filter implementation](https://github.com/apple-oss-distributions/xnu/blob/main/bsd/kern/kern_event.c).

Before the single Release App build, runner preflight checks that `simctl help
launch` exposes stdout/stderr capture in its captured stdout or stderr, and
tests actual host exit code 37 and SIGTERM through the observer. A failed
self-check stops before App build.
Only this help call combines streams. Git, runtime JSON and simulator UUID
commands retain stdout-only results; nonzero help status and either missing
capture flag still reject. Raw help is not printed or uploaded.
The self-check launches the current interpreter's observed executable, including
framework Python installations whose command is a launcher stub.
Child-process success does not prove permission to observe the launchd-owned
simulator App. Its own registration result remains explicit.
Neither self-check nor offline fixtures establish native App acceptance. The
two original 45-second cold launches, fresh breadcrumb/build requirements and
screenshots remain required. The separate SIGTRAP replay described below never
counts toward those launches or changes their result. No build retry is added.
The wrapper now calls its failed child return code `commandExitCode`; historical
`exitCode` values still describe the gate command. No unobserved App exit code
or current startup cause is inferred from either field.

## Same-build SIGTRAP backtrace collection

An original failed result is saved before additional diagnostics. One debugger
replay is eligible only when the original result has an OS-observed signal 5,
the expected bundle/build and attempt, an absent App, and no matching crash
report. Other failures receive no replay. The original JSON and failed command
status remain unchanged, even if the replay succeeds or its tooling fails.

Before the expensive App build, a selected-Xcode LLDB check must capture a named
frame from a tiny host C trap fixture and interrupt/sample a separate continuously
running host fixture. The sample is expected diagnostic evidence, never a trap.
The check also verifies the selected
simctl advertises wait-for-debugger and stdout/stderr capture. A denied debugger,
missing capability, empty fixture stack or reported cleanup failure fails before
App build. This checks the collector, not App startup or simulator-App debugging
permission.

The fixture retries `read()` only for `EINTR`; EOF still exits 2 and another
read error exits 3. A real C regression reproduces the former premature exit 2
after a signal interrupts the pending read. This proves the fixture defect on
Linux, not that Darwin attach caused the recorded runner failure. The Linux
test maps the Clang-only trap intrinsic to `raise(SIGTRAP)`; selected-Xcode
LLDB capture remains a separate native check. Apple
documents interrupted reads in [read(2)](https://developer.apple.com/library/archive/documentation/System/Conceptual/ManPages_iPhoneOS/man2/read.2.html).
The named trap frame, successful release write sequence and successful cleanup
are all required for the trap self-check to pass. The running-target check must
also collect its explicitly labeled sample and complete cleanup. These host
checks do not establish simulator App launch/attach behavior.

After an eligible failure, the helper exclusively reserves a separate directory
and attempts at most one launch of the existing installed App. It verifies the
bundle/build/platform and installed/compiled executable digest, preserves App
data, and checks the returned PID's executable before attaching and continuing.
The compiled executable supplies the symbolic target so matching build symbols
can be resolved. Debugger execution has an external deadline and cleanup targets
only the diagnostic processes. No debugger permissions, TCC settings or crash
reporting preferences are changed.

Attach remains synchronous. Continue uses asynchronous process-state observation,
excluding the initial attach stop and automatically restarted events. If the
replay does not stop before the sampling deadline, the collector requests one
asynchronous interrupt and waits only a bounded interval for a sample. A stop
after that request is labeled `captureKind=timeout_sample`; a preceding
spontaneous stop is labeled `spontaneous_stop`. A timeout sample is a snapshot of
another lifetime, not the original trap stack, and cannot pass the trap check or
the original App gate. LLDB documents
[asynchronous execution](https://lldb.llvm.org/python_api/lldb.SBDebugger.html)
and [process interrupts](https://lldb.llvm.org/python_api/lldb.SBProcess.html).

The safe failure artifact retains `debuggerCheck` or `diagnosticReplay` as
separate evidence. Its allowlist contains finite probe/stage/stop-reason values,
a bounded signal, and at most 16 static frames with module basename, image UUID,
image-relative offset and an optional static function name. Bounded additional
thread stacks distinguish the selected, initial and recognized React JavaScript
threads without exporting thread or queue names. `cleanupFailed`
records whether LLDB target cleanup reported failure; captured frames survive
that failure, while the diagnostic command still fails. Raw debugger output,
argument values, variable values, memory and source paths are excluded. Raw
files stay on the runner. Missing, malformed or failed diagnostic output cannot
promote the original gate or replace its failure.
When an original matching IPS exists, `crashFrames` retains the same bounded
static image/symbol fields from its faulting thread. Report argument values and
source paths remain excluded.

For `probe=exited`, `lldbExitStatus` retains LLDB's integer status from -1
through 255, and `sigtrapStopConfigured` records its signal-stop setter result.
This is not independently observed OS exit evidence: LLDB can report exited
with status -1 after debugserver or connection loss, as shown in its
[remote-process implementation](https://github.com/llvm/llvm-project/blob/main/lldb/source/Plugins/Process/gdb-remote/ProcessGDBRemote.cpp).
The host check also records `fixtureRelease` as `sent`, `write_failed` or
`not_observed`. `sent` means write, flush and close completed, not that the
fixture consumed the byte. A broken pipe cannot discard capture evidence or
skip cleanup. The debugger commits a sanitized observation before potentially
blocking cleanup and writes its completed capture separately. A finite
phase/state progress record identifies the last completed boundary if a native
API stalls. The outer helper writes the final sanitized `replay-result.json`
once after guarded cleanup; an observation recovered after watchdog termination
retains failure status. None of these files replaces the original launch result.

Cleanup diagnostics retain at most six `cleanupErrors` with finite operation,
kind and phase values, bounded `errno` or SBError type/code, and an optional
identity-match boolean. Error messages and paths are excluded. Recorded or
malformed error entries keep `cleanupFailed=true`; stack frames survive errors.

Group cleanup first makes a short bounded reap attempt, then retains both group
signal passes even when the leader has exited. This matters on Darwin: libc's
[POSIX killpg implementation](https://github.com/apple-oss-distributions/Libc/blob/main/compat-43/FreeBSD/killpg.c)
can receive `EPERM` from a group containing only unreaped zombies because
[XNU excludes zombie members](https://github.com/apple-oss-distributions/xnu/blob/main/bsd/kern/kern_sig.c)
when selecting signal recipients. Reaping first addresses that concrete case;
genuine permission errors and final cleanup timeouts still fail. A cached
`Popen` return code never skips descendant signals and is not treated as
independently observed OS exit evidence. This mechanism is a candidate for the
recorded cleanup failure, not a proven attribution. Its Darwin regression and
the selected-Xcode host check require native execution before merge.

`collectorTimedOut=true` preserves an available observation when the collector
requests a timeout sample or reaches its outer deadline. Cleanup errors remain
attached. A successful expected-sample self-check is separate from the strict
named-trap predicate; a diagnostic replay that exhausts its observation budget
still fails its command. `lldbCommandTimedOut` records only the outer watchdog;
`lldbCommandExitStatus` describes the debugger command's `Popen` status, not the
inferior or the original App's OS exit. Both host proofs require that command to
complete before its watchdog with status zero. A saved sample followed by a
blocked or unsuccessful debugger command cannot pass the self-check.
`resumeObserved` and `stopAdvanced` retain only booleans, without raw thread or
stop identifiers. A sample of an unchanged attach stop cannot pass either host
proof. Retained frames cannot turn the App gate into success. For CI,
`check --print-result` prints only a reconstructed safe result while raw
debugger output remains runner-local. The default command stays quiet.
`launchHelp` retains only the help command's bounded exit code and three
capability booleans. Help must still exit zero and advertise every required
flag before compilation; raw help is not printed. The CI host check selects
the same Xcode 27.0 bundle as CD and rejects version drift while retaining
diagnostics, since the runner's default toolchain can differ.

A replay observes another lifetime. The same installed native executable does
not establish the same OTA selection; replay evidence must retain that limit.
The current gate does not attest executed JavaScript identity. Its diagnostic
stack helps identify a native trap class, while an eventual App repair still
requires the original unaided two-launch gate to pass.

The repair's offline checks are separate evidence. Canonical EAS-shaped CLI
fixtures reproduce the nested-list crash and exercise strict latest readback.
SDK-shaped JS behavior tests exercise rollback, races, failures and shared
flight. Real child commands prove profile precedence. Controlled EAS stubs
record acceptance before returning errors to prove unknown-write retention.
These checks do not claim a live publication, signed build or native fix.
The historical `ota-auto-ship.sh` and `task-end-ship.sh` remain retired stubs.

## Remaining proposals

These need their own design and evidence.

- Observe selected JavaScript identity through public Expo identity or a bounded
  read-only SDK database observation while preserving startup and adding no
  required native API.
- Define immutable native/runtime cohorts or reviewed fingerprints and runtime
  rotation. A comparison baseline does not attest a binary's source.
- Attest reviewed public configuration separately from secret server values,
  native capabilities and backend state. Do not hash the complete environment.
- Separate workflow/tooling revision from selected App source explicitly if
  historical source reproduction expands.
- Design exact signed-IPA reuse and verify-only reconciliation around an earlier
  run/attempt and validated remote IDs. Do not republish automatically or infer
  absence from the latest source-matching group.
- Add exact-build Apple processing observation only with separately authorized
  access. Keep processing unknown and device status unverified until observed.
- Define durable queue and external-publisher coordination if required. The
  current concurrency group and attempt journal provide neither.
