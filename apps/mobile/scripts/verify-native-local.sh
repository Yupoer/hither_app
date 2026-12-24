#!/bin/bash
# Native checks that need a Mac. Run on the local Mac after changing Swift modules or JSI patches; CI has no macOS runner.
# Usage: npm run verify:native [-- <udid of a shut down iOS simulator>]
set -euo pipefail
cd "$(dirname "$0")/.."
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
tests=src/__tests__/native
activity=modules/hither-live-activity/ios
simulator=${1:-$(xcrun simctl list devices available --json | python3 -c '
import json, sys
devices = [d for runtime, group in sorted(json.load(sys.stdin)["devices"].items()) if ".iOS-" in runtime for d in group if d["state"] == "Shutdown"]
print(devices[-1]["udid"] if devices else "")')}
[ -n "$simulator" ] || { echo "Shut down one iOS simulator first; the probe hangs in a booted one"; exit 1; }

swiftc -swift-version 5 "$activity/HitherLiveActivitySnapshot.swift" "$tests/HitherLiveActivitySnapshotTests.swift" -o "$out/snapshot"
"$out/snapshot"
swiftc -swift-version 5 -sanitize=thread "$activity/HitherLiveActivityObservers.swift" "$tests/HitherLiveActivityObserversTests.swift" -o "$out/observers"
"$out/observers"
swiftc -swift-version 5 modules/hither-metrics/ios/HitherPaneGeometry.swift "$tests/HitherPaneGeometryTests.swift" -o "$out/pane"
"$out/pane"
swiftc -swift-version 5 modules/hither-location/ios/LocationDeliveryPolicy.swift scripts/test-location-delivery-policy.swift -o "$out/location"
"$out/location"
swiftc -swift-version 5 -sanitize=thread modules/hither-app-intents/ios/HitherIntentBridge.swift "$tests/HitherIntentBridgeTests.swift" -o "$out/intent-bridge"
"$out/intent-bridge"
python3 scripts/build-jsi-executor-probe.py "$out/probe" --host --release
"$out/probe" ui many
if "$out/probe" wrong > "$out/wrong.log" 2>&1; then
  echo "Unexpected acceptance of an arbitrary background thread"
  exit 1
fi
grep -E 'data race detected|JavaScriptActor operations must be run' "$out/wrong.log"
python3 scripts/verify-jsi-simulator.py --simulator "$simulator" --output "$out/simulator" --standalone
(cd ../.. && python3 -B scripts/test_ios_launch_debugger.py NativeCleanupTests.test_real_darwin_zombie_group_is_reaped_before_signaling)
echo "Native checks passed"
