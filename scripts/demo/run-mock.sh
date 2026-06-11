#!/usr/bin/env bash
# Mock-tier demo: CLI → control plane → mock sandbox → CLI, with a live trace.
#
# Prereqs (one time):
#   1. Add to .dev.vars:  CONTROL_PLANE_URL=http://localhost:8787
#                         MODAL_API_URL=http://localhost:8790
#                         MODAL_API_SECRET=dev-mock-secret
#                         ENCRYPTION_KEY=dev-placeholder-key
#   2. Start the worker:  npm run dev      (must be on :8787)
#   3. Build the CLI:     (cd packages/cli && npm run build)   # dist/index.js
#
# Then:  bash scripts/demo/run-mock.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BASE="${AC_URL:-http://localhost:8787}"
MOCK_PORT="${MOCK_MODAL_PORT:-8790}"

echo "▶ checking dev worker at $BASE ..."
curl -sf "$BASE/health" >/dev/null || {
  echo "✗ dev worker not reachable. Run 'npm run dev' and set the .dev.vars above." >&2
  exit 1
}

echo "▶ starting mock-Modal on :$MOCK_PORT ..."
MOCK_MODAL_PORT="$MOCK_PORT" node "$ROOT/scripts/demo/mock-modal.mjs" &
MOCK_PID=$!
trap 'kill "$MOCK_PID" 2>/dev/null || true' EXIT
sleep 0.6

echo "▶ minting api key ..."
KEY="$(AC_URL="$BASE" node "$ROOT/scripts/demo/bootstrap.mjs")"
echo "  key length: ${#KEY}"

echo "▶ running: agentctl ask"
AC_URL="$BASE" AC_API_KEY="$KEY" AC_MODEL="mock" AC_REPO="octocat/Hello-World" AC_BRANCH="master" \
  node "$ROOT/packages/cli/dist/index.js" ask "Say hello and confirm the pipeline works."

echo
echo "▶ done. To see the trace end-to-end, grab a trace_id from the worker logs"
echo "  (the 'npm run dev' terminal) and run:  npm run logs -- --trace <id>   (once deployed)"
