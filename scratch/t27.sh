#!/bin/bash
# t27.sh <label> scene:step... : waits for a calm Mac, then captures each scene
mkdir -p /tmp/shots27; cd /tmp/glass-repro; U=$(cat iphone27); ID=app.hither.mobile; L=$1; shift; LOG=t27.log; echo "start $L $*" >> $LOG
xcrun simctl bootstatus $U -b >/dev/null 2>&1
for i in $(seq 1 60); do l=$(sysctl -n vm.loadavg | awk '{print int($2)}'); [ $l -lt 8 ] && break; sleep 10; done
echo "$(date +%T) load $l" >> $LOG
xcrun simctl install $U $L.app >> $LOG 2>&1; xcrun simctl privacy $U grant location $ID; xcrun simctl location $U set 25.0614,121.5536
for s in "$@"; do c=${s%%:*}; k=${s##*:}
 xcrun simctl launch --terminate-running-process $U $ID -HitherScene $c -HitherStep ${k%%+*} -HitherLaunch L$RANDOM >> $LOG 2>&1; sleep 22
 if [ "${k##*+}" = bg ]; then xcrun simctl launch $U com.apple.Preferences >/dev/null; sleep 8; xcrun simctl launch $U $ID >/dev/null; sleep 8; fi
 xcrun simctl io $U screenshot /tmp/shots27/i27-$L-$c-$k.png >/dev/null 2>&1; echo "$(date +%T) shot $c $k load $(sysctl -n vm.loadavg)" >> $LOG; done
echo "T27-DONE $L" >> $LOG
