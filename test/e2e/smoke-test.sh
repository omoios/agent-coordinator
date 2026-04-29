#!/usr/bin/env bash
set -euo pipefail

# ── E2E Smoke Test — Manual QA Script ───────────────────────────────────────
# Tests the full pipeline: Worker → DO → Modal → Bridge
# Requires: wrangler, curl, websocat (or wscat), and a deployed Modal app
#
# Usage:
#   export MODAL_TOKEN="<generated token>"
#   export CONTROL_PLANE_URL="https://agent-coordinator.kevin-c73.workers.dev"
#   export MODAL_API_URL="https://kivo360--open-inspect-api-create-sandbox.modal.run"
#   bash test/e2e/smoke-test.sh
#
# Without env vars, defaults to the deployed production URLs.
# ──────────────────────────────────────────────────────────────────────────────

CONTROL_PLANE_URL="${CONTROL_PLANE_URL:-https://agent-coordinator.kevin-c73.workers.dev}"
PASS=0
FAIL=0

pass() { PASS=$((PASS + 1)); echo "  ✅ PASS: $1"; }
fail() { FAIL=$((FAIL + 1)); echo "  ❌ FAIL: $1"; }

echo "═══════════════════════════════════════════════════════════════"
echo "  E2E Smoke Test - $(date)"
echo "  Control Plane: $CONTROL_PLANE_URL"
echo "═══════════════════════════════════════════════════════════════"

# ── 1. Health Check ──────────────────────────────────────────────────────────
echo ""
echo "▶ 1. Health Check"
HEALTH=$(curl -s --max-time 5 "$CONTROL_PLANE_URL/health" 2>&1)
if echo "$HEALTH" | grep -q '"status":"ok"'; then
  pass "Control plane health endpoint"
else
  fail "Control plane health endpoint: $HEALTH"
fi

# ── 2. Modal Health Check ────────────────────────────────────────────────────
echo ""
echo "▶ 2. Modal Health Check"
MODAL_HEALTH=$(curl -s --max-time 10 "https://kivo360--open-inspect-api-health.modal.run" 2>&1)
if echo "$MODAL_HEALTH" | grep -q '"healthy"'; then
  pass "Modal health endpoint"
else
  fail "Modal health endpoint: $MODAL_HEALTH"
fi

# ── 3. Modal Sandbox Creation ────────────────────────────────────────────────
echo ""
echo "▶ 3. Modal Sandbox Creation"
if [ -n "${MODAL_TOKEN:-}" ]; then
  TOKEN="$MODAL_TOKEN"
else
  echo "  ⚠️  No MODAL_TOKEN set. Run gen_token.py first:"
  echo "     cd packages/modal-infra && uv run modal run gen_token.py"
  echo "     export MODAL_TOKEN='Bearer <token>'"
  fail "Modal sandbox creation (no token)"
  MODAL_TOKEN="MISSING"
fi

SANDBOX_RESP=$(curl -s --max-time 120 -X POST \
  "https://kivo360--open-inspect-api-create-sandbox.modal.run" \
  -H "Authorization: $MODAL_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "session_id": "smoke-test-'$(openssl rand -hex 4)'",
    "repo_owner": "omoios",
    "repo_name": "agent-coordinator",
    "control_plane_url": "'$CONTROL_PLANE_URL'",
    "sandbox_auth_token": "smoke-test-token-'$(openssl rand -hex 8)'"
  }')

if echo "$SANDBOX_RESP" | grep -q '"success":true'; then
  MODAL_ID=$(echo "$SANDBOX_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin).get('data',{}).get('modal_object_id','unknown'))")
  pass "Sandbox created (Modal ID: $MODAL_ID)"
else
  fail "Sandbox creation: $SANDBOX_RESP"
fi

# ── 4. Control Plane Deploy ──────────────────────────────────────────────────
echo ""
echo "▶ 4. Deployed Version"
WORKER_RESP=$(curl -s --max-time 5 "$CONTROL_PLANE_URL/" 2>&1)
if echo "$WORKER_RESP" | grep -q "agent-coordinator"; then
  pass "Worker responds"
else
  fail "Worker response: $WORKER_RESP"
fi

# ── Summary ──────────────────────────────────────────────────────────────────
echo ""
echo "═══════════════════════════════════════════════════════════════"
echo "  Results: $PASS passed, $FAIL failed"
echo "═══════════════════════════════════════════════════════════════"

if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
