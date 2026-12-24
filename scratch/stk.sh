#!/bin/bash
# stk.sh scene:count... : builds the fade harness once, then captures launches in one strip
cd /tmp/glass-repro; U=037C06FA-8B47-4E04-BCE2-0AB5D9DB71DF; ID=app.hither.mobile; O=/tmp/shots27/k; mkdir -p $O; rm -f $O/*; L=/tmp/shots27/stk.log; : > $L
[ -d stk.app ] || E=fade bash gr2.sh build stk e76b66f2 >> $L 2>&1 || { echo STKEND fail >> $L; exit 1; }
for i in $(seq 1 30); do [ $(sysctl -n vm.loadavg | awk '{print int($2)}') -lt 8 ] && break; sleep 5; done
xcrun simctl install $U stk.app; I=(); n=0
for s in "$@"; do for i in $(seq 1 ${s##*:}); do n=$((n+1)); xcrun simctl launch --terminate-running-process $U $ID -HitherStep none -HitherScene ${s%%:*} -HitherLaunch L$RANDOM >/dev/null; sleep 8
xcrun simctl io $U screenshot $O/$n.png >/dev/null 2>&1; I+=(-i $O/$n.png); done; done
/opt/homebrew/bin/ffmpeg -loglevel error -y "${I[@]}" -filter_complex "hstack=$n,scale=1800:-2" -frames:v 1 -q:v 6 $O/strip.jpg; echo "STKEND 0" >> $L
