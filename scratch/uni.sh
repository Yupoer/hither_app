#!/bin/bash
# uni.sh build | uni.sh shots <iphone|ipad> <light|dark> scene... : same scenes before (uold) and after (unew)
cd /tmp/glass-repro; ID=app.hither.mobile; L=/tmp/shots27/uni.log; : > $L
if [ "$1" = build ]; then
  (cd /Volumes/1T/MacData/Desktop/Hither/hither_app/.worktrees/glass-repro && git fetch -q origin)
  for p in ${2:-uold:67855bc1 unew:4645db9c}; do AUTO=1 E=glass bash gr2.sh build ${p%%:*} ${p##*:} >> $L 2>&1 || { tail -20 $L; echo UNIEND fail; exit 1; }; done; echo UNIEND ok; exit; fi
[ "$2" = ipad ] && U=3DFB6136-AA6B-4D51-990F-97BAFB790AD5 || U=037C06FA-8B47-4E04-BCE2-0AB5D9DB71DF
if [ "$1" = boot ]; then xcrun simctl boot $U 2>/dev/null; xcrun simctl bootstatus $U -b >/dev/null 2>&1
  for i in $(seq 1 60); do [ $(sysctl -n vm.loadavg | awk '{print int($2)}') -lt 8 ] && break; sleep 5; done; echo "UNIEND booted $(sysctl -n vm.loadavg)"; exit; fi
D=$2; M=$3; shift 3; O=/tmp/shots27/u; mkdir -p $O; J=""
for a in ${LABELS:-uold unew}; do xcrun simctl install $U $a.app; xcrun simctl privacy $U grant location $ID; xcrun simctl location $U set 25.0614,121.5536; I=(); n=0; for s in "$@"; do
xcrun simctl launch --terminate-running-process $U $ID -HitherScene $s -HitherMap $M -HitherLaunch L$RANDOM >/dev/null; sleep ${W:-9}
f=$O/$D-$M-$s-$a.png; xcrun simctl io $U screenshot $f >/dev/null 2>&1; I+=(-i $f); n=$((n+1)); done
[ $n -gt 1 ] && F="hstack=$n,scale=1500:-2" || F="scale=700:-2"
/opt/homebrew/bin/ffmpeg -loglevel error -y "${I[@]}" -filter_complex "$F" -frames:v 1 -q:v 6 $O/$D-$M-$a.jpg; done
ls -la $O/*.jpg; echo "UNIEND ok load $(sysctl -n vm.loadavg)"
