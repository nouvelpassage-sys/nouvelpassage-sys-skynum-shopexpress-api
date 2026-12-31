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
# NSS relies on SQLite, present in Nixpacks but outside its default linker path.
if [[ -d /nix/store ]]; then
  libs=(/nix/store/*-sqlite-*/lib/libsqlite3.so.0)
  [[ ${#libs[@]} == 1 && -f "${libs[0]}" ]]
  cp "${libs[0]}" "$work/libsqlite3.so.0"
fi
launcher=node_modules/@deepseek-ai/node-addon-landlock-run-linux-x64/bin/landlock-run
"$launcher" --probe >/dev/null
env -i PATH=/usr/bin:/bin HOME="$work" TMPDIR="$work" LANG=C.UTF-8 \
  "$launcher" --ro "$PWD" --ro /usr --ro /etc --ro /proc --ro /sys \
  --ro /dev/urandom --ro /dev/random --rw /dev/null --rw "$work" -- \
  "$PWD/node_modules/.bin/node" ./worker.mjs
