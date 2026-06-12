#!/usr/bin/env bash
# check-t4.sh — live claim: T4 governed-run demo lands a row in pg0.
#
# Verifies that the demo path (mint scoped key → create session → stream →
# SDK reads the durable run record) actually writes a row to Postgres.
# This is the strongest "the governance loop closes" check in the suite.
#
# Pre-conditions (we fail-closed if they're not met):
#   1. dev.sh stack is up (pg0 on 127.0.0.1:5440) — `npm run env:up`
#   2. the SDK is built (packages/sdk/dist exists) — `npm --prefix packages/sdk run build`
#   3. we can stand up a mock-Modal + a wrangler dev worker temporarily
#
# We do NOT bring up the worker ourselves; the caller is expected to have
# it running on the dev port (8787). If it isn't reachable we FAIL with a
# clear message — the script never silently passes.

set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PORT="${AC_URL_PORT:-8787}"
BASE="http://localhost:$PORT"
MOCK_PORT="${MOCK_MODAL_PORT:-8790}"

note() { printf '  · %s\n' "$*" >&2; }
fail() { printf '✗ %s\n' "$*" >&2; exit 1; }
ok()   { printf '✓ %s\n' "$*" >&2; }

# ── preflight ───────────────────────────────────────────────────────────────
note "preflight: pg0 reachable on 127.0.0.1:5440"
if ! nc -z 127.0.0.1 5440 2>/dev/null; then
  fail "pg0 is not up. Run: npm run env:up"
fi
ok "pg0 reachable"

note "preflight: SDK is built"
if [ ! -f "$ROOT/packages/sdk/dist/index.js" ]; then
  fail "packages/sdk/dist missing. Run: npm --prefix packages/sdk run build"
fi
ok "SDK dist present"

note "preflight: dev worker reachable on $BASE/health"
if ! curl -sf "$BASE/health" >/dev/null; then
  fail "dev worker not reachable on $BASE. Start it on :$PORT and re-run."
fi
ok "worker healthy"

# ── bring up mock data plane ────────────────────────────────────────────────
note "starting mock-Modal on :$MOCK_PORT"
MOCK_MODAL_PORT="$MOCK_PORT" node "$ROOT/scripts/demo/mock-modal.mjs" &
MOCK_PID=$!
trap 'kill "$MOCK_PID" 2>/dev/null || true' EXIT
sleep 0.6
ok "mock-Modal pid=$MOCK_PID"

# ── run the demo (this is the real assertion: SDK reads back the row) ─────
note "running governed-run demo with AC_MODEL=mock, AC_REPO=octocat/Hello-World"
set +e
AC_URL="$BASE" AC_MODEL="mock" AC_REPO="octocat/Hello-World" AC_BRANCH="master" \
  node "$ROOT/scripts/demo/governed-run.mjs" "T4 live verifier — say hi" 2>&1 \
  | tee "$ROOT/.sisyphus/verify-t4-demo.log"
DEMO_RC=$?
set -e
[ "$DEMO_RC" -eq 0 ] || fail "governed-run.mjs exited $DEMO_RC"

# ── assert a row landed in pg0 (durable record is the whole point) ─────────
note "asserting agent_runs row landed in pg0 for the demo run"
RUN_ID=$(grep -oE 'run id \(= session id\): [a-f0-9-]+' "$ROOT/.sisyphus/verify-t4-demo.log" | tail -1 | awk '{print $NF}')
[ -n "$RUN_ID" ] || fail "could not parse run id from demo output"

# Use psql to verify the row. DATABASE_URL is hardcoded loopback per the
# repo's local-dev convention (so a stray prod URL can't be hit).
PGPASSWORD=postgres psql -h 127.0.0.1 -p 5440 -U postgres -d agent_coordinator \
  -t -A -c "SELECT status, COALESCE(tenant_id, '<null>'), COALESCE(model_spend_usd, -1) FROM agent_runs WHERE run_id = '$RUN_ID';" \
  > "$ROOT/.sisyphus/verify-t4-row.txt" 2>&1

ROW=$(cat "$ROOT/.sisyphus/verify-t4-row.txt")
note "row snapshot: $ROW"
echo "$ROW" | grep -qE 'completed|failed|stopped' \
  || fail "no agent_runs row for run_id=$RUN_ID (status not in terminal set)"

ok "T4 live: row present with terminal status — claim holds end-to-end"
