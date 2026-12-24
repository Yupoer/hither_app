#!/bin/bash
# fade.sh <label> <n> [reload] : n launches, one combined screenshot strip
U=037C06FA-8B47-4E04-BCE2-0AB5D9DB71DF; ID=app.hither.mobile; O=/tmp/shots27; cd /tmp/glass-repro
xcrun simctl install $U $1.app; I=()
for i in $(seq 1 $2); do xcrun simctl launch --terminate-running-process $U $ID -HitherStep ${3:-none} -HitherScene ${4:-launch} -HitherLaunch L$RANDOM >/dev/null
sleep $([ "$3" = reload ] && echo 9 || echo 6); xcrun simctl io $U screenshot $O/f$i.png >/dev/null 2>&1; I+=(-i $O/f$i.png); done
/opt/homebrew/bin/ffmpeg -loglevel error -y "${I[@]}" -filter_complex "hstack=$2,scale=${W:-1500}:-2" -frames:v 1 -q:v 6 $O/strip.jpg; ls -la $O/strip.jpg
