#!/bin/bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")"

if ! command -v npm >/dev/null 2>&1; then
  echo "Install Node.js 22 or newer (including npm), then run this script again." >&2
  exit 1
fi

if [[ ! -d node_modules ]]; then
  npm ci
fi

# Keep the Mac awake while it supervises the remote sandboxes.
# Arguments supplied to this script override the defaults below.
if command -v caffeinate >/dev/null 2>&1; then
  exec caffeinate -i npm run test:novita:fleet -- --count 5 --mode session --duration 40 "$@"
fi

exec npm run test:novita:fleet -- --count 5 --mode session --duration 40 "$@"
