#!/bin/bash
# cold.sh <n> <mode> <out> : n cold launches of the installed journey app, cropped to the top card
U=037C06FA-8B47-4E04-BCE2-0AB5D9DB71DF; ID=app.hither.mobile; O=/tmp/shots27; I=()
for i in $(seq 1 $1); do xcrun simctl launch --terminate-running-process $U $ID -HitherJourneyMode $2 >/dev/null; sleep ${T:-5}; xcrun simctl io $U screenshot $O/k$i.png >/dev/null 2>&1; I+=(-i $O/k$i.png); done
F=""; for i in $(seq 0 $(($1-1))); do F="$F[$i]crop=iw:ih*0.2:0:0[c$i];"; done; for i in $(seq 0 $(($1-1))); do F="$F[c$i]"; done
/opt/homebrew/bin/ffmpeg -loglevel error -y "${I[@]}" -filter_complex "${F}vstack=$1,scale=420:-2" -frames:v 1 -q:v 9 $O/$3.jpg; ls -la $O/$3.jpg
