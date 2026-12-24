#!/bin/bash
# recshot.sh : recorder run with the dump library, plus screenshots taken while it records
export EXPO_PUBLIC_SUPABASE_URL=https://demo.invalid EXPO_PUBLIC_SUPABASE_ANON_KEY=demo TMPDIR=/tmp/simcheck/tmp SIMV_UDID=037C06FA-8B47-4E04-BCE2-0AB5D9DB71DF
O=/tmp/shots27/s; rm -rf $O; mkdir -p $O; cp /tmp/glass-repro/dump.dylib $O/
cd /Volumes/1T/MacData/Desktop/Hither/hither_app/.worktrees/glass-repro/apps/mobile; git fetch -q origin; git checkout -q -f --detach ${1:-c7fcadb9}
SIMCTL_CHILD_DYLD_INSERT_LIBRARIES=$O/dump.dylib SIMCTL_CHILD_DUMP_TO=$O node ~/.claude/skills/visual-verify/scripts/ios-sim.mjs --config scripts/sim-verify/journey.config.json --scenarios going,cold-going --out $O/rec > $O/rec.log 2>&1 &
I=(); F=""; V=""; for k in $(seq 1 100); do [ -f $O/d01.txt ] && break; sleep 0.3; done
for i in $(seq 1 13); do n=$(printf %02d $i); for k in $(seq 1 40); do [ -f $O/d$n.txt ] && break; sleep 0.25; done
xcrun simctl io $SIMV_UDID screenshot $O/p$n.png >/dev/null 2>&1; I+=(-i $O/p$n.png); F="$F[$((i-1))]crop=iw:ih*0.2:0:0,scale=300:-2[c$i];"; V="$V[c$i]"; done
/opt/homebrew/bin/ffmpeg -loglevel error -y "${I[@]}" -filter_complex "$F${V}vstack=13" -frames:v 1 -q:v 10 $O/strip.jpg; wait; grep -E "PASS|FAIL|- " $O/rec.log
