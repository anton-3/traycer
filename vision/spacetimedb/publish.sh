#!/bin/sh
# Typecheck, publish database "traycer" to the team's local server, regenerate the browser bindings.
# Extra arguments go to `spacetime publish`, e.g. `./publish.sh --delete-data always` (destroys all rows).
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:$PATH"
../../node_modules/.bin/tsc --noEmit -p tsconfig.json
spacetime publish traycer --module-path . --server "${SPACETIMEDB_SERVER:-http://127.0.0.1:3100}" --yes=remote,skip-login "$@"
spacetime generate --module-path . --lang typescript --out-dir ../../web/src/observation_bindings --yes
