#!/bin/bash
# scn.sh <label> scene... : one screenshot per scene, side by side
U=037C06FA-8B47-4E04-BCE2-0AB5D9DB71DF; ID=app.hither.mobile; O=/tmp/shots27; cd /tmp/glass-repro
xcrun simctl install $U $1.app; shift; I=(); n=$#
for s in "$@"; do xcrun simctl launch --terminate-running-process $U $ID -HitherScene $s -HitherStep none -HitherLaunch L$RANDOM >/dev/null
sleep 9; xcrun simctl io $U screenshot $O/c-$s.png >/dev/null 2>&1; I+=(-i $O/c-$s.png); done
/opt/homebrew/bin/ffmpeg -loglevel error -y "${I[@]}" -filter_complex "hstack=$n,scale=1300:-2" -frames:v 1 -q:v 14 $O/s2.jpg; ls -la $O/s2.jpg
