#!/bin/bash
awk '{match($0,/[^ ]/); if (on && RSTART<=d) {on=0; done=1} if (/HitherPaneView/ && !done && !on) {on=1; d=RSTART} if (on) print}' ${3:-/tmp/shots27}/$1.txt | cut -c1-170 | head -${2:-48}
