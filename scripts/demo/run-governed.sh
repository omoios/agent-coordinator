#!/usr/bin/env bash
# T4 — "one API call → governed run" demo (SDK frontend, mock data plane).
#
# Same trace path as run-mock.sh, but the frontend is the SDK (not the CLI) and
# the payoff is the durable Run History row the run produces. Proves the
# API-first pitch end-to-end without Modal or an LLM.
#
# Prereqs (one time):
#   1. .dev.vars:  CONTROL_PLANE_URL=http://localhost:8787
#                  MODAL_API_URL=http://localhost:8790
#                  MODAL_API_SECRET=dev-mock-secret
#   2. Local Postgres up (durable runs land there):  npm run acdev
#   3. Start the worker:  npm run dev      (must be on :8787)
#
# Then:  bash scripts/demo/run-governed.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BASE="${AC_URL:-http://localhost:8787}"
MOCK_PORT="${MOCK_MODAL_PORT:-8790}"

echo "▶ checking dev worker at $BASE ..."
curl -sf "$BASE/health" >/dev/null || {
  echo "✗ dev worker not reachable. Run 'npm run dev' and set the .dev.vars above." >&2
  exit 1
}

echo "▶ building SDK (dist consumed by the demo script) ..."
npm --prefix "$ROOT/packages/sdk" run build >/dev/null

echo "▶ starting mock-Modal on :$MOCK_PORT ..."
MOCK_MODAL_PORT="$MOCK_PORT" node "$ROOT/scripts/demo/mock-modal.mjs" &
MOCK_PID=$!
trap 'kill "$MOCK_PID" 2>/dev/null || true' EXIT
sleep 0.6

echo "▶ running governed-run demo (SDK) ..."
AC_URL="$BASE" AC_MODEL="${AC_MODEL:-mock}" AC_REPO="${AC_REPO:-octocat/Hello-World}" AC_BRANCH="${AC_BRANCH:-master}" \
  node "$ROOT/scripts/demo/governed-run.mjs" "${1:-Say hello and confirm the pipeline works.}"
