#!/bin/bash
cd /Volumes/1T/MacData/Desktop/Hither/hither_app/.worktrees/glass-repro; git fetch -q origin; git checkout -q -f --detach $1; rm -rf /tmp/simcheck/sc; mkdir -p /tmp/simcheck/sc
n=0; while read -r c; do n=$((n+1)); echo "$n|$c"; done < /tmp/glass-repro/scope-cmds.txt | xargs -P 4 -I{} bash -c 'l="{}"; i=${l%%|*}; bash -c "${l#*|}" > /tmp/simcheck/sc/$i.log 2>&1 < /dev/null; echo "$? ${l#*|}" > /tmp/simcheck/sc/$i.rc'
cat /tmp/simcheck/sc/*.rc | awk '{print ($1==0?"ok":"FAIL")" "$2" "$3" "$4}' | cut -c1-110 | sort; echo SCEND
