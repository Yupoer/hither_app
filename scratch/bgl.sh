#!/bin/bash
# bgl.sh reg|wake : register background location, then relaunch from the background
U=037C06FA-8B47-4E04-BCE2-0AB5D9DB71DF; ID=app.hither.mobile; O=/tmp/shots27; cd /tmp/glass-repro
logs() { xcrun simctl spawn $U log show --last $1 --style compact --predicate 'process == "Hither" AND eventMessage CONTAINS "[mount]"' 2>/dev/null | grep -oE '^.{23}|\[mount\].*' | paste - - | tail -8; }
if [ $1 = reg ]; then
  xcrun simctl terminate $U $ID 2>/dev/null; xcrun simctl install $U $2.app
  xcrun simctl privacy $U grant location-always $ID; xcrun simctl location $U set 25.0614,121.5536
  xcrun simctl spawn $U defaults write $ID HitherScene launch; xcrun simctl spawn $U defaults write $ID HitherStep bglaunch
  xcrun simctl launch $U $ID; sleep 12; logs 14s
else
  xcrun simctl launch $U com.apple.Preferences >/dev/null; sleep 2; xcrun simctl terminate $U $ID; sleep 1
  xcrun simctl location $U start --speed=60 25.0614,121.5536 25.0900,121.5900; sleep 18
  echo PROC; xcrun simctl spawn $U launchctl list | grep "$ID"; logs 22s
  xcrun simctl location $U clear; xcrun simctl location $U set 25.0614,121.5536
  xcrun simctl launch $U $ID; sleep 8; xcrun simctl io $U screenshot $O/bgl-$2.png >/dev/null 2>&1; logs 10s
fi
