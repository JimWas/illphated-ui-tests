#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
if [[ ! -d node_modules ]]; then npm ci; fi
if command -v caffeinate >/dev/null 2>&1; then
  exec caffeinate -i npm run test:docker:shell -- --count 10 "$@"
fi
exec npm run test:docker:shell -- --count 10 "$@"
