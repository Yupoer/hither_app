#!/bin/bash
export EXPO_PUBLIC_SUPABASE_URL=https://demo.invalid EXPO_PUBLIC_SUPABASE_ANON_KEY=demo TMPDIR=/tmp/simcheck/tmp SIMV_UDID=3DFB6136-AA6B-4D51-990F-97BAFB790AD5
cd /Volumes/1T/MacData/Desktop/Hither/hither_app/.worktrees/glass-repro/apps/mobile; : > /tmp/simcheck/ab.log
for i in $(seq 1 30); do [ $(sysctl -n vm.loadavg | awk '{print int($2)}') -lt 8 ] && break; sleep 5; done
for c in "$@"; do git checkout -q -f --detach $c; echo "== $c load $(sysctl -n vm.loadavg)" >> /tmp/simcheck/ab.log
node ~/.claude/skills/visual-verify/scripts/ios-sim.mjs --config scripts/sim-verify/sim-verify.config.json --scenarios duo-unfolded,ipad --out /tmp/simcheck/ab-$c 2>&1 | grep -E "PASS|FAIL|^ +- |retry|total" | cut -c1-150 >> /tmp/simcheck/ab.log; done; echo ABEND 0 >> /tmp/simcheck/ab.log
