#!/bin/bash
cd /tmp/glass-repro; L=ios27.log; : > $L
xcodebuild -downloadPlatform iOS -buildVersion 24B8117 > dl4.log 2>&1; echo "download exit $?" >> $L
if ! xcrun simctl runtime list | grep -q 24B8117; then xcrun simctl runtime scan-and-mount >> $L 2>&1; fi
for i in $(seq 1 60); do xcrun simctl runtime list | grep 24B8117 | grep -q Ready && break; sleep 5; done
xcrun simctl runtime list >> $L
R=$(xcrun simctl list runtimes --json | python3 -c "import json,sys; print(next((r['identifier'] for r in json.load(sys.stdin)['runtimes'] if r['buildversion']=='24B8117' and len(r['supportedDeviceTypes'])>1),''))")
echo "runtime=$R" >> $L
[ -n "$R" ] || { echo "IOS27-DONE fail" >> $L; exit 1; }
xcrun simctl runtime dyld_shared_cache update --all >> $L 2>&1; echo "cache exit $?" >> $L
xcrun simctl create "Hither iPhone 17 Pro" com.apple.CoreSimulator.SimDeviceType.iPhone-17-Pro $R > iphone27 2>> $L
xcrun simctl create "Hither iPad Air 13" com.apple.CoreSimulator.SimDeviceType.iPad-Air-13-inch-M3 $R > ipad27 2>> $L
df -h /System/Volumes/Data | tail -1 >> $L
echo "IOS27-DONE ok $(cat iphone27) $(cat ipad27)" >> $L
