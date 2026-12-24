#!/bin/bash
# gr.sh build <label> <sha> | gr.sh shots <label> <udid> scene...
set -e
ROOT=/Volumes/1T/MacData/Desktop/Hither/hither_app/.worktrees/glass-repro/apps/mobile
BASE=/Volumes/1T/MacData/Desktop/Hither/release-artifacts/sim-verify/base/Hither-ui-batch-1218.app
W=/tmp/glass-repro; mkdir -p $W; ID=app.hither.mobile
if [ "$1" = build ]; then
  cd $ROOT; git checkout -q --detach $3; [ -f $W/$2.patch ] && git apply $W/$2.patch; [ -n "$AUTO" ] && bash $W/auto.sh; cp $W/{mount,fade,glass}-entry.tsx scripts/sim-verify/
  A=$W/$2.app; rm -rf "$A"; cp -cR $BASE "$A"
  export EXPO_PUBLIC_SUPABASE_URL=https://demo.invalid EXPO_PUBLIC_SUPABASE_ANON_KEY=demo
  node_modules/.bin/expo export:embed --platform ios --dev false --entry-file scripts/sim-verify/${E:-mount}-entry.tsx --bundle-output $W/$2.js --assets-dest "$A" > $W/$2.log 2>&1 || { tail -20 $W/$2.log; exit 1; }
  node_modules/hermes-compiler/hermesc/osx-bin/hermesc -w -emit-binary -O -out "$A/main.jsbundle" $W/$2.js
  plutil -replace EXUpdatesEnabled -bool YES "$A/Expo.plist"; plutil -replace EXUpdatesURL -string https://demo.invalid/u "$A/Expo.plist"; plutil -replace EXUpdatesCheckOnLaunch -string NEVER "$A/Expo.plist"; codesign --force --deep --sign - "$A" 2>/dev/null
  git checkout -q -- .; echo built $2
else
  L=$2; U=$3; shift 3
  xcrun simctl terminate $U $ID 2>/dev/null || true; xcrun simctl install $U $W/$L.app
  xcrun simctl privacy $U grant location $ID; xcrun simctl location $U set 25.0614,121.5536
  for s in "$@"; do c=${s%%:*}; k=${s##*:}
    xcrun simctl launch --terminate-running-process $U $ID -HitherScene $c -HitherStep ${k%%+*} -HitherLaunch L$RANDOM >/dev/null; sleep $([[ "${k%%+*}" =~ ^(reload|sheet)$ ]] && echo 11 || echo 7)
    if [ "${k##*+}" = bg ]; then xcrun simctl launch $U com.apple.Preferences >/dev/null; sleep 6; xcrun simctl launch $U $ID >/dev/null; sleep 4; fi
    xcrun simctl io $U screenshot $W/$L-$c-$k.png >/dev/null 2>&1; done
fi
