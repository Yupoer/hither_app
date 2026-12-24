#!/bin/bash
# rev.sh [shots] : review enter and leave, before (r0) and after (r1) the slot fix
cd /tmp/glass-repro; U=037C06FA-8B47-4E04-BCE2-0AB5D9DB71DF; ID=app.hither.mobile; O=/tmp/shots27/r; mkdir -p $O; rm -f $O/*; L=/tmp/shots27/rev.log; : > $L
[ "$1" = shots ] || for p in r0:8bd842d0 r1:2988a48b; do E=glass bash gr2.sh build ${p%%:*} ${p##*:} >> $L 2>&1 || { echo REVEND fail >> $L; exit 1; }; done
I=(); n=0
for a in r0 r1; do xcrun simctl install $U $a.app; for s in no:1:16 yes:1:18 yes:2:24; do IFS=: read e c w <<< "$s"
xcrun simctl launch --terminate-running-process $U $ID -HitherScene review -HitherExit $e -HitherCycles $c -HitherLaunch L$RANDOM >/dev/null; sleep $w
n=$((n+1)); xcrun simctl io $U screenshot $O/$n.png >/dev/null 2>&1; I+=(-i $O/$n.png); echo "$a $s load $(sysctl -n vm.loadavg)" >> $L; done; done
/opt/homebrew/bin/ffmpeg -loglevel error -y "${I[@]}" -filter_complex "hstack=$n,scale=1800:-2" -frames:v 1 -q:v 5 $O/strip.jpg; echo "REVEND 0" >> $L
