#!/bin/bash
# Isolated from root dependencies. Called only by the partner browser check.
set -euo pipefail
cd "$(dirname "$0")"
[[ "$(uname -sm)" = 'Linux x86_64' && "$PWD" = /app/scripts/partner-browser ]]
temp=$(mktemp -d /tmp/partner-install.XXXXXXXX)
trap 'rm -rf -- "$temp"' EXIT
npm_cli=$(readlink -f "$(command -v npm)")
[[ "$npm_cli" == */npm-cli.js ]]
export PATH="/usr/bin:/bin:$PATH"
# The container npm pins Node 18 and omits Linux-only packages requiring Node 20+.
# Bootstrap the locked Node binary, then resolve the same lock with that binary.
env -i PATH="$PATH" HOME="$temp" "$npm_cli" ci --ignore-scripts --no-fund --no-audit --loglevel=error
cp node_modules/.bin/node "$temp/node"
env -i PATH="$PATH" HOME="$temp" "$temp/node" "$npm_cli" ci --ignore-scripts --no-fund --no-audit --loglevel=error
test -x node_modules/.bin/node
test -x node_modules/@deepseek-ai/node-addon-landlock-run-linux-x64/bin/landlock-run
