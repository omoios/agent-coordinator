#!/usr/bin/env bash
# Quick entrypoint for the acdev CLI (packages/devtools) — local dev environment
# for Postgres (pg0) + LiteLLM.
#
# Builds the CLI on first run (installs its devDeps + tsc), then forwards every
# argument. The CLI itself has zero runtime dependencies.
#
#   ./dev.sh up                 # start pg0 + LiteLLM, migrate, print next steps
#   ./dev.sh verify             # prove Postgres + LiteLLM are healthy
#   ./dev.sh down [--volumes]   # stop the LiteLLM stack
#   ./dev.sh provision-prod     # print the Neon + Hyperdrive prod runbook
#
# Run `./dev.sh --help` for the full command/flag list.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
PKG="$ROOT/packages/devtools"
ENTRY="$PKG/dist/index.js"

if [ ! -f "$ENTRY" ]; then
  echo "▶ building acdev (first run)…" >&2
  if [ ! -d "$PKG/node_modules" ]; then
    npm --prefix "$PKG" install >&2
  fi
  npm --prefix "$PKG" run build >&2
fi

exec node "$ENTRY" "$@"
