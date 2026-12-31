#!/bin/bash
# No application environment, browser profile or persistent customer data in this process.
set -euo pipefail
cd "$(dirname "$0")"
if [ "$(id -u)" = 0 ]; then
  exec setpriv --reuid=nobody --regid=nogroup --clear-groups --no-new-privs \
    env -i PATH=/usr/bin:/bin /bin/bash ./run.sh
fi
umask 077
work=$(mktemp -d /tmp/nouvel-check.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT
launcher=node_modules/@deepseek-ai/node-addon-landlock-run-linux-x64/bin/landlock-run
"$launcher" --probe >/dev/null
env -i PATH=/usr/bin:/bin HOME="$work" TMPDIR="$work" LANG=C.UTF-8 \
  "$launcher" --ro "$PWD" --ro /usr --ro /etc --ro /proc --ro /sys \
  --ro /dev/urandom --ro /dev/random --rw /dev/null --rw "$work" -- \
  "$PWD/node_modules/.bin/node" ./worker.mjs
