#!/bin/bash
# tree.sh <modes> <wait> <out> : launch, wait, screenshot and dump the top pane's native view tree
U=037C06FA-8B47-4E04-BCE2-0AB5D9DB71DF; ID=app.hither.mobile; O=/tmp/shots27
P=$(xcrun simctl launch --terminate-running-process $U $ID -HitherJourneyMode $1 | awk '{print $NF}'); sleep $2
xcrun simctl io $U screenshot $O/$3.png >/dev/null 2>&1
lldb -p $P --batch -o 'expr -l objc -O -- (NSString *)[[[[UIApplication sharedApplication] windows] firstObject] recursiveDescription]' > $O/$3.tree 2>&1
awk '/HitherPaneView/ && !/Surface|Gradient/ {n++; match($0,/[^ |]/); d=RSTART; on=(n==1)} {match($0,/[^ |]/); if (on && RSTART<=d && !/HitherPaneView/) on=0; if (on) print}' $O/$3.tree | sed -E 's/0x[0-9a-f]+//g; s/(gestureRecognizers|layer|backgroundColor|autoresize|userInteractionEnabled|animations) = [^;>]*(;|>)//g' | cut -c1-190 | head -${N:-45}
