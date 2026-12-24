#!/bin/bash
# many.sh <label> <n> <step> mode... : n launches per mode in a grid (row = mode)
U=037C06FA-8B47-4E04-BCE2-0AB5D9DB71DF; ID=app.hither.mobile; O=/tmp/shots27; cd /tmp/glass-repro; L=$1; N=$2; S=$3; shift 3
xcrun simctl install $U $L.app; xcrun simctl launch --terminate-running-process $U $ID >/dev/null; sleep 6; R=()
for m in "$@"; do I=(); for i in $(seq 1 $N); do xcrun simctl launch --terminate-running-process $U $ID -HitherScene $m -HitherStep $S -HitherLaunch L$RANDOM >/dev/null
sleep $([ $S = reload ] && echo 6 || echo 3.5); xcrun simctl io $U screenshot $O/m$i.png >/dev/null 2>&1; I+=(-i $O/m$i.png); done
/opt/homebrew/bin/ffmpeg -loglevel error -y "${I[@]}" -filter_complex "hstack=$N,scale=1300:-2" -frames:v 1 $O/r-$m.png; R+=(-i $O/r-$m.png); done
F="vstack=$#,"; [ $# = 1 ] && F=""
/opt/homebrew/bin/ffmpeg -loglevel error -y "${R[@]}" -filter_complex "${F}scale=1300:-2" -frames:v 1 -q:v 14 $O/s2.jpg; ls -la $O/s2.jpg
