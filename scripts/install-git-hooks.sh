#!/usr/bin/env sh
# Installs tools/ci and the pre-push fast gate. Release hooks stay retired.
set -eu
cd "$(dirname "$0")/.."
node apps/mobile/scripts/setup-tools.mjs
