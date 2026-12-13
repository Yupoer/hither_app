# Headless functional scenarios and disconnection tolerance

Coverage means execution of a finite set of observable JavaScript behavior families. It is not a probability that arbitrary user scenarios work, a product function percentage, a registry entry count, or native/device coverage. The fixed requirements below were selected from actual App, screen, provider and service behavior before the combined verification run. Every cited scenario in a family must pass on its listed platforms. A mixed-platform trip is counted once, not as separate iOS and Android executions.

The denominator is the fixed family list, including critical identity, ownership, delivery, financial and disconnection families. Acceptance requires every family to pass; a renamed or missing test leaves its family unexecuted and fails the gate. Unexecuted, pending, failed and missing evidence never counts as passed. The machine-readable requirements are [functional-scenarios.json](../apps/mobile/test/headless/functional-scenarios.json).

## Reproduce evidence

Run from apps/mobile on Node >=22.16.0. Use a fresh explicit directory to retain detailed trip evidence. Existing directories are rejected before any file is written. Without the environment variable, the Jest trip executes the same assertions without saving detailed records.

```sh
export HITHER_HEADLESS_TOKYO_OUTPUT=/path/to/new-trip-evidence-directory
node test/headless/run.cjs --json --outputFile=/path/to/headless-results.json
node test/headless/scenario-coverage.cjs /path/to/headless-results.json /path/to/scenario-report.md
node test/headless/scenario-coverage.test.cjs
```

On Windows PowerShell, set the variable with `$env:HITHER_HEADLESS_TOKYO_OUTPUT='...'`.

CI runs the evaluator contract and enforces the family/critical requirements after its complete Node execution. It uploads the safe family report alongside the coverage receipt; detailed actor input/output remains local.

Evaluate the JSON produced by a complete run on the same source under review. Filtered execution is useful for diagnosis and leaves other families unexecuted. Do not combine historical results from different product or harness revisions. The report lists every matched test and platform. A complete registry or a catalog-only Jest run cannot pass this report.

## Disconnection tolerances

| Boundary | Configured value and meaning | Source and evidence |
| --- | --- | --- |
| GPS durability | Retain each captured event for 24 hours. Expire at capturedAt + 24h, including while powered off. This is bounded data retention, not guaranteed eventual delivery. | locationOutbox.ts; headlessToleranceScenario exercises actual SQLite at expiry minus 1 ms and exact expiry across process restarts. |
| GPS retry | Backoff starts at 2s, doubles through 4/8/16/32s and caps at 60s. A batch contains at most 50 events. Active foreground schedules retries; the OS may suspend background JS. | locationOutbox.ts; locationOutbox.test.ts checks the cap. Existing headless offline/restart and held-delivery cases verify real durable replay. |
| Failure classification | retryable and request_timeout remain queued. Other explicit server rejects are discarded. Stable accepted event IDs make lost ACK replay idempotent. | locationOutbox.ts; headlessScenario same-tick stale rejection, lost-ACK restart and transport-failure cases. |
| Network requests | Default request deadline is 10s, with abort; particular callers may override. A timeout does not prove the server failed to apply a request. | utils/requestDeadline.ts; held-response and lost-ACK cases preserve that distinction. |
| Realtime recovery | Full recovery polls at the base intervals in useGroupState.ts, scaled by the active location policy's `syncTimingScale`. This bounds the next attempt under the JS clock, not successful real-network completion. | useGroupState.ts; subscribed 120-second poll test and full App Tokyo dropped-Realtime case. |
| Realtime coalescing | General reload debounce is 300ms; member-location patches are coalesced for 250ms. | useGroupState.ts; held old recovery and newer peer fix case. |
| Location freshness | Freshness limits come from `locationStaleAfterMs` and depend on the location policy. Exactly reaching the limit is stale. Future samples beyond 120s are rejected. | utils/locationFreshness.ts and useDeviceLocation.ts; existing locationFreshness.test.ts boundary tests plus actual Tokyo FlockRow clocks and capturedAt evidence. |
| Privacy and accounts | Revocation and identity replacement fence pending and retired callbacks. A queue disappearing alone does not prove upload. | headlessScenario account/privacy cases; Tokyo checks receiver coordinates and exact capturedAt separately from queue drain. |

The harness advances time in chunks of at most 5s and settles real IPC between chunks. Each external request is stamped with the actor clock and the synchronous backend contract executes at that timestamp. This prevents a 120-second fake timer jump from manufacturing network deadlines or future server offsets. Held execution and held delivery keep their existing distinct semantics. The clock regression and full trip test both observe the real production clock consumers.

## Access-check failure and stale-team follow-up

A preference-storage or native permission-query error is unavailable access, distinct from a confirmed denial. Capture suspends location work without revoking existing consent. The foreground outbox retains the exact durable event and reuses its existing retry timer; the upload service classifies an unavailable check as retryable. An established background owner remains configured, and a new background start returns cancelled before teardown. An explicit stored sharing=false still denies access before any optional permission query.

The background push handler captures the current authorized context once, then rejects a different payload group without purging the current group queue. A late prior-team push is not evidence that current consent was revoked.

Supplementary focused regressions execute real SQLite, privacy, outbox and service code at both failed-read boundaries, plus the registered GPS/push and start owners. They are required by the acceptance map and complete Node CI alongside the fixed family matrix. They do not add duplicate platform cases for shared JavaScript behavior. Unchanged successful trip evidence is reused after a source delta review; only affected recovery checks run again locally.

## Known limits and baseline gaps

No headless percentage establishes APNs/FCM delivery, SQL/RLS execution, production backend deployment, genuine Swift/Kotlin execution, native map drawing, hardware GPS accuracy, Android Doze, iOS suspension, battery endurance, or physical-device acceptance. Powered-off clock gaps establish durable restart behavior under the fixture, not overnight OS endurance. Those remain separate validation boundaries.
