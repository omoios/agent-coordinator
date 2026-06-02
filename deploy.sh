#!/usr/bin/env bash
# Quick entrypoint for the acdeploy CLI (packages/deploy).
#
# Builds the CLI on first run (installs its devDeps + tsc), then forwards every
# argument straight through. The CLI itself has zero runtime dependencies.
#
#   ./deploy.sh all --dry-run
#   ./deploy.sh control-plane --migrate
#   ./deploy.sh chat --skip-build
#   ./deploy.sh modal --yes
#
# Run `./deploy.sh --help` for the full target/flag list.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
PKG="$ROOT/packages/deploy"
ENTRY="$PKG/dist/index.js"

# Build once if the compiled entry is missing. To force a rebuild after editing
# the CLI, delete packages/deploy/dist or run `npm --prefix packages/deploy run build`.
if [ ! -f "$ENTRY" ]; then
  echo "▶ building acdeploy (first run)…" >&2
  if [ ! -d "$PKG/node_modules" ]; then
    npm --prefix "$PKG" install >&2
  fi
  npm --prefix "$PKG" run build >&2
fi

exec node "$ENTRY" "$@"
