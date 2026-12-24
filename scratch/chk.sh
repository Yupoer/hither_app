#!/bin/bash
export EXPO_PUBLIC_SUPABASE_URL=https://demo.invalid EXPO_PUBLIC_SUPABASE_ANON_KEY=demo
mkdir -p /tmp/simcheck/tmp; export TMPDIR=/tmp/simcheck/tmp
cd /Volumes/1T/MacData/Desktop/Hither/hither_app/.worktrees/glass-repro/apps/mobile; git checkout -q -f --detach c7fcadb9
A=~/.claude/skills/visual-verify/scripts/ios-sim.mjs
for n in 1 2 3; do node $A --config scripts/sim-verify/journey.config.json --out /tmp/simcheck/j$n > /tmp/simcheck/j$n.log 2>&1; echo JEND $? >> /tmp/simcheck/j$n.log; done
echo JALL > /tmp/simcheck/j.done
xcrun simctl shutdown 037C06FA-8B47-4E04-BCE2-0AB5D9DB71DF
xcrun simctl bootstatus 3DFB6136-AA6B-4D51-990F-97BAFB790AD5 -b > /dev/null 2>&1
for i in $(seq 1 60); do [ $(sysctl -n vm.loadavg | awk '{print int($2)}') -lt 8 ] && break; sleep 10; done
node $A --config scripts/sim-verify/sim-verify.config.json --out /tmp/simcheck/ipad > /tmp/simcheck/i.log 2>&1; echo IEND $? >> /tmp/simcheck/i.log
