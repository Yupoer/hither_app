#!/bin/bash
# series.sh <modes> <count> : one screenshot after each 2s dump, cropped into a numbered strip
U=037C06FA-8B47-4E04-BCE2-0AB5D9DB71DF; ID=app.hither.mobile; O=/tmp/shots27/s; cd /tmp/glass-repro; rm -rf $O; mkdir -p $O
[ dump.dylib -nt dump.m ] || xcrun -sdk iphonesimulator clang -arch arm64 -mios-simulator-version-min=16.4 -fobjc-arc -dynamiclib -framework UIKit -framework QuartzCore -framework CoreGraphics -framework Foundation -o dump.dylib dump.m || exit 1
cp dump.dylib $O/; SIMCTL_CHILD_DYLD_INSERT_LIBRARIES=$O/dump.dylib SIMCTL_CHILD_DUMP_TO=$O xcrun simctl launch --terminate-running-process $U $ID -HitherJourneyMode $1 >/dev/null
I=(); F=""; V=""
for i in $(seq 1 $2); do n=$(printf %02d $i); for k in $(seq 1 40); do [ -f $O/d$n.txt ] && break; sleep 0.25; done
xcrun simctl io $U screenshot $O/p$n.png >/dev/null 2>&1; I+=(-i $O/p$n.png); F="$F[$((i-1))]crop=iw:ih*0.2:0:0,scale=300:-2[c$i];"; V="$V[c$i]"; done
/opt/homebrew/bin/ffmpeg -loglevel error -y "${I[@]}" -filter_complex "$F${V}vstack=$2" -frames:v 1 -q:v 10 $O/strip.jpg; ls -la $O/strip.jpg; uptime
