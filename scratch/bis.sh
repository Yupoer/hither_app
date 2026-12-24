#!/bin/bash
# bis.sh <sha>... : cold-going on the iOS 27 iPhone for each commit
export EXPO_PUBLIC_SUPABASE_URL=https://demo.invalid EXPO_PUBLIC_SUPABASE_ANON_KEY=demo SIMV_UDID=037C06FA-8B47-4E04-BCE2-0AB5D9DB71DF
mkdir -p /tmp/simcheck/tmp; export TMPDIR=/tmp/simcheck/tmp
cd /Volumes/1T/MacData/Desktop/Hither/hither_app/.worktrees/glass-repro/apps/mobile
xcrun simctl bootstatus $SIMV_UDID -b >/dev/null 2>&1
for s in "$@"; do git checkout -q --detach $s; O=/tmp/simcheck/b-$s
node ~/.claude/skills/visual-verify/scripts/ios-sim.mjs --config scripts/sim-verify/journey.config.json --scenarios going,cold-going --out $O > $O.log 2>&1; echo "BEND $?" >> $O.log
/opt/homebrew/bin/ffmpeg -loglevel error -y -ss 6 -i $O/02-cold-going.mp4 -frames:v 1 -vf "scale=600:-2,crop=600:300:0:0" $O.jpg; done
echo ALLEND >> /tmp/simcheck/b.log
