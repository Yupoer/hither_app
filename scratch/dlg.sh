#!/bin/bash
# dlg.sh : build both commits, then three frames of every scene for each
cd /tmp/glass-repro; U=037C06FA-8B47-4E04-BCE2-0AB5D9DB71DF; ID=app.hither.mobile; O=/tmp/shots27/d; mkdir -p $O; rm -f $O/*; L=/tmp/shots27/dlg.log; : > $L
xcrun simctl shutdown 3DFB6136-AA6B-4D51-990F-97BAFB790AD5 2>/dev/null
[ "$1" = shots ] || for p in dold:2988a48b dnew:e76b66f2; do AUTO=1 E=glass bash gr2.sh build ${p%%:*} ${p##*:} >> $L 2>&1 || { echo DLGEND fail >> $L; exit 1; }; done
xcrun simctl boot $U 2>/dev/null; xcrun simctl bootstatus $U -b >/dev/null 2>&1
for i in $(seq 1 30); do [ $(sysctl -n vm.loadavg | awk '{print int($2)}') -lt 8 ] && break; sleep 5; done
I=(); n=0; F=""
for a in dold dnew; do xcrun simctl install $U $a.app; for s in color redeem menu; do
xcrun simctl launch --terminate-running-process $U $ID -HitherScene $s -HitherLaunch L$RANDOM >/dev/null; sleep 9
xcrun simctl io $U screenshot $O/$a-$s.png >/dev/null 2>&1; I+=(-i $O/$a-$s.png); n=$((n+1)); done; done
/opt/homebrew/bin/ffmpeg -loglevel error -y "${I[@]}" -filter_complex "hstack=$n,scale=1800:-2" -frames:v 1 -q:v 6 $O/strip.jpg
echo "DLGEND 0 load $(sysctl -n vm.loadavg)" >> $L
