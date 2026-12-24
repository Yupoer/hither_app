#!/bin/bash
# tree.sh <modes> <wait> <out> : launch with the dump library, screenshot, print the first pane subtree
U=037C06FA-8B47-4E04-BCE2-0AB5D9DB71DF; ID=app.hither.mobile; O=/tmp/shots27; cd /tmp/glass-repro
[ dump.dylib -nt dump.m ] || xcrun -sdk iphonesimulator clang -arch arm64 -mios-simulator-version-min=16.4 -fobjc-arc -dynamiclib -framework UIKit -framework QuartzCore -framework CoreGraphics -framework Foundation -o dump.dylib dump.m || exit 1
cp dump.dylib /tmp/shots27/dump.dylib; rm -f $O/$3.txt
SIMCTL_CHILD_DYLD_INSERT_LIBRARIES=$O/dump.dylib SIMCTL_CHILD_DUMP_AT=$2 SIMCTL_CHILD_DUMP_TO=$O/$3.txt xcrun simctl launch --terminate-running-process $U $ID -HitherJourneyMode $1 >/dev/null
for i in $(seq 1 $(($2 + 25))); do [ -f $O/$3.txt ] && break; sleep 1; done
xcrun simctl io $U screenshot $O/$3.png >/dev/null 2>&1
awk '{match($0,/[^ ]/); if (on && RSTART<=d) {on=0; done=1} if (/HitherPaneView/ && !done && !on) {on=1; d=RSTART} if (on) print}' $O/$3.txt | cut -c1-170 | head -${N:-48}
