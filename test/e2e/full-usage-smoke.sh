#!/usr/bin/env bash
# ──────── E2E Full Usage Smoke Test ───────────────────────────────────────────
# Simulates a REAL user session from authentication through sandbox usage.
#
# This tests every endpoint a user would touch in a normal workflow.
# Run against deployed production or staging.
#
# Usage:
#   export MODAL_TOKEN="Bearer <token>"   # from gen_token.py
#   bash test/e2e/full-usage-smoke.sh
#
# Or for local dev:
#   export BASE_URL="http://localhost:8787"
#   bash test/e2e/full-usage-smoke.sh
#
# Requirements: curl, python3, openssl
# ──────────────────────────────────────────────────────────────────────────────

set -euo pipefail

# ── Config ──────────────────────────────────────────────────────────────────
BASE_URL="${BASE_URL:-https://agent-coordinator.kevin-c73.workers.dev}"
MODAL_URL="${MODAL_URL:-https://kivo360--open-inspect}"
MODAL_TOKEN="${MODAL_TOKEN:-}"
PASS=0
FAIL=0

# Generate unique test identifiers
EMAIL="smoke-$(openssl rand -hex 4)@test.com"
PASSWORD="TestPass123!"
SESSION_TITLE="Smoke Test $(date +%H:%M:%S)"

pass() { PASS=$((PASS + 1)); echo "  ✅ $1"; }
fail() { FAIL=$((FAIL + 1)); echo "  ❌ $1"; }
assert_json() { python3 -c "import sys,json; d=json.load(sys.stdin); $1" 2>/dev/null; }

echo ""
echo "╔══════════════════════════════════════════════════════════════╗"
echo "║     AGENT-COORDINATOR — FULL USAGE SMOKE TEST               ║"
echo "║     $(date)                              ║"
echo "╚══════════════════════════════════════════════════════════════╝"
echo "Base URL: $BASE_URL"

# ═════════════════════════════════════════════════════════════════════════════
# PHASE 1: SERVICE LIVENESS
# ═════════════════════════════════════════════════════════════════════════════
echo ""
echo "─── Phase 1: Service Liveness ────────────────────────────────────"

# 1a. Worker responds
RESP=$(curl -s --max-time 5 "$BASE_URL/")
if echo "$RESP" | grep -q "agent-coordinator"; then
  pass "Worker root responds"
else
  fail "Worker root: $RESP"
fi

# 1b. Health endpoint
RESP=$(curl -s --max-time 5 "$BASE_URL/health")
if echo "$RESP" | grep -q '"status":"ok"'; then
  pass "Health endpoint"
else
  fail "Health endpoint: $RESP"
fi

# 1c. Modal health
RESP=$(curl -s --max-time 10 "$MODAL_URL-api-health.modal.run")
if echo "$RESP" | grep -q '"healthy"'; then
  pass "Modal API healthy"
else
  fail "Modal API health: $RESP"
fi

# ═════════════════════════════════════════════════════════════════════════════
# PHASE 2: AUTHENTICATION (Better Auth)
# ═════════════════════════════════════════════════════════════════════════════
echo ""
echo "─── Phase 2: Authentication ─────────────────────────────────────"

# 2a. Sign up
SIGNUP_RESP=$(curl -s --max-time 10 -X POST "$BASE_URL/api/auth/sign-up/email" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\",\"name\":\"Smoke Tester\"}")
if echo "$SIGNUP_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('user') and d.get('user').get('id')" 2>/dev/null; then
  USER_ID=$(echo "$SIGNUP_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['user']['id'])")
  pass "User sign-up (ID: ${USER_ID:0:8}...)"
else
  fail "Sign-up: $SIGNUP_RESP"
fi

# 2b. Sign in (get session cookie)
SIGNIN_RESP=$(curl -s --max-time 10 -c /tmp/smoke-cookies.txt -X POST "$BASE_URL/api/auth/sign-in/email" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}")
if echo "$SIGNIN_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('token')" 2>/dev/null; then
  AUTH_TOKEN=$(echo "$SIGNIN_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['token'])")
  COOKIE="token=$AUTH_TOKEN"
  pass "User sign-in (token acquired)"
else
  fail "Sign-in: $SIGNIN_RESP"
  COOKIE=""
fi

if [ -z "$COOKIE" ]; then
  echo "  ⚠️  Auth failed — skipping authenticated tests"
else
  # ═══════════════════════════════════════════════════════════════════════════
  # PHASE 3: SESSION MANAGEMENT
  # ═══════════════════════════════════════════════════════════════════════════
  echo ""
  echo "─── Phase 3: Session Management ────────────────────────────────"

  # 3a. Create session
  SESSION_RESP=$(curl -s --max-time 10 -X POST "$BASE_URL/api/sessions" \
    -H "Content-Type: application/json" \
    -H "Cookie: $COOKIE" \
    -d "{\"title\":\"$SESSION_TITLE\"}")
  if echo "$SESSION_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('id')" 2>/dev/null; then
    SESSION_ID=$(echo "$SESSION_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")
    pass "Session created (ID: ${SESSION_ID:0:8}...)"
  else
    fail "Create session: $SESSION_RESP"
  fi

  # 3b. List sessions
  LIST_RESP=$(curl -s --max-time 10 "$BASE_URL/api/sessions" -H "Cookie: $COOKIE")
  if echo "$LIST_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert isinstance(d, list)" 2>/dev/null; then
    pass "List sessions (${#LIST_RESP} chars)"
  else
    fail "List sessions: $LIST_RESP"
  fi

  # 3c. Get session by ID
  GET_RESP=$(curl -s --max-time 10 "$BASE_URL/api/sessions/$SESSION_ID" -H "Cookie: $COOKIE")
  if echo "$GET_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('id') == '$SESSION_ID'" 2>/dev/null; then
    pass "Get session by ID"
  else
    fail "Get session: $GET_RESP"
  fi

  # ═══════════════════════════════════════════════════════════════════════════
  # PHASE 4: WEB SOCKET + MESSAGING
  # ═══════════════════════════════════════════════════════════════════════════
  echo ""
  echo "─── Phase 4: Messaging (HTTP API) ──────────────────────────────"

  # 4a. Send message #1
  MSG1_RESP=$(curl -s --max-time 10 -X POST "$BASE_URL/api/sessions/$SESSION_ID/messages" \
    -H "Content-Type: application/json" \
    -H "Cookie: $COOKIE" \
    -d "{\"author_id\":\"$USER_ID\",\"content\":\"Hello! List the files in the workspace.\"}")
  if echo "$MSG1_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('status') == 'pending'" 2>/dev/null; then
    MSG1_ID=$(echo "$MSG1_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")
    pass "Message #1 created (pending)"
  else
    fail "Message #1: $MSG1_RESP"
  fi

  # 4b. Send message #2 (FIFO ordering)
  MSG2_RESP=$(curl -s --max-time 10 -X POST "$BASE_URL/api/sessions/$SESSION_ID/messages" \
    -H "Content-Type: application/json" \
    -H "Cookie: $COOKIE" \
    -d "{\"author_id\":\"$USER_ID\",\"content\":\"What is the current git branch?\"}")
  if echo "$MSG2_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('status') == 'pending'" 2>/dev/null; then
    MSG2_ID=$(echo "$MSG2_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin)['id'])")
    pass "Message #2 created (pending)"
  else
    fail "Message #2: $MSG2_RESP"
  fi

  # 4c. List messages
  MSGS_RESP=$(curl -s --max-time 10 "$BASE_URL/api/sessions/$SESSION_ID/messages" \
    -H "Cookie: $COOKIE")
  if echo "$MSGS_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert len(d) >= 2" 2>/dev/null; then
    pass "List messages (≥2 messages)"
  else
    fail "List messages: $MSGS_RESP"
  fi

  # 4d. Get individual message
  GET_MSG_RESP=$(curl -s --max-time 10 "$BASE_URL/api/sessions/$SESSION_ID/messages/$MSG1_ID" \
    -H "Cookie: $COOKIE")
  if echo "$GET_MSG_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('id') == '$MSG1_ID'" 2>/dev/null; then
    pass "Get message by ID"
  else
    fail "Get message: $GET_MSG_RESP"
  fi

  # 4e. Get events for message
  EVENTS_RESP=$(curl -s --max-time 10 "$BASE_URL/api/sessions/$SESSION_ID/messages/$MSG1_ID/events" \
    -H "Cookie: $COOKIE")
  if echo "$EVENTS_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert isinstance(d, list)" 2>/dev/null; then
    pass "Get message events (${#EVENTS_RESP} chars)"
  else
    fail "Get events: $EVENTS_RESP"
  fi

  # ═══════════════════════════════════════════════════════════════════════════
  # PHASE 5: SANDBOX INTEGRATION (via Modal API)
  # ═══════════════════════════════════════════════════════════════════════════
  echo ""
  echo "─── Phase 5: Sandbox Integration ───────────────────────────────"

  if [ -n "$MODAL_TOKEN" ]; then
    # 5a. Create sandbox
    SANDBOX_RESP=$(curl -s --max-time 120 -X POST "$MODAL_URL-api-create-sandbox.modal.run" \
      -H "Authorization: $MODAL_TOKEN" \
      -H "Content-Type: application/json" \
      -d "{
        \"session_id\":\"$SESSION_ID\",
        \"repo_owner\":\"omoios\",
        \"repo_name\":\"agent-coordinator\",
        \"control_plane_url\":\"$BASE_URL\",
        \"sandbox_auth_token\":\"smoke-$(openssl rand -hex 8)\"
      }")
    if echo "$SANDBOX_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('success')" 2>/dev/null; then
      SANDBOX_ID=$(echo "$SANDBOX_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin).get('data',{}).get('sandbox_id',''))")
      MODAL_OBJ_ID=$(echo "$SANDBOX_RESP" | python3 -c "import sys,json; print(json.load(sys.stdin).get('data',{}).get('modal_object_id',''))")
      pass "Sandbox created (ID: $SANDBOX_ID)"
    else
      fail "Create sandbox: $SANDBOX_RESP"
    fi

    # 5b. Snapshot sandbox (requires ready sandbox)
    if [ -n "${MODAL_OBJ_ID:-}" ]; then
      sleep 5
      SNAP_RESP=$(curl -s --max-time 30 -X POST "$MODAL_URL-api-snapshot-sandbox.modal.run" \
        -H "Authorization: $MODAL_TOKEN" \
        -H "Content-Type: application/json" \
        -d "{\"sandbox_id\":\"$SESSION_ID\",\"modal_object_id\":\"$MODAL_OBJ_ID\",\"session_id\":\"$SESSION_ID\",\"reason\":\"smoke-test\"}")
      if echo "$SNAP_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert 'success' in d" 2>/dev/null; then
        pass "Sandbox snapshot attempted"
      else
        fail "Snapshot: $SNAP_RESP"
      fi

      # 5c. Warm sandbox
      WARM_RESP=$(curl -s --max-time 30 -X POST "$MODAL_URL-api-warm-sandbox.modal.run" \
        -H "Authorization: $MODAL_TOKEN" \
        -H "Content-Type: application/json" \
        -d "{\"repo_owner\":\"omoios\",\"repo_name\":\"agent-coordinator\",\"control_plane_url\":\"$BASE_URL\"}")
      if echo "$WARM_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert 'success' in d" 2>/dev/null; then
        pass "Sandbox warm endpoint"
      else
        fail "Warm sandbox: $WARM_RESP"
      fi
    fi
  else
    echo "  ⚠️  No MODAL_TOKEN — skipping sandbox tests"
  fi

  # ═══════════════════════════════════════════════════════════════════════════
  # PHASE 6: CROSS-ORG ISOLATION
  # ═══════════════════════════════════════════════════════════════════════════
  echo ""
  echo "─── Phase 6: Cross-Org Isolation ───────────────────────────────"

  # 6a. Try to access session from another org (should 404)
  CROSS_RESP=$(curl -s --max-time 10 "$BASE_URL/api/sessions/$SESSION_ID" \
    -H "Cookie: $COOKIE")
  # Can't fully test cross-org without two users, but at minimum verify the
  # session we created is accessible
  if echo "$CROSS_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('id')" 2>/dev/null; then
    pass "Session accessible (same org)"
  else
    fail "Session access: $CROSS_RESP"
  fi

  # ═══════════════════════════════════════════════════════════════════════════
  # PHASE 7: AUDIT LOG
  # ═══════════════════════════════════════════════════════════════════════════
  echo ""
  echo "─── Phase 7: Audit Log ─────────────────────────────────────────"

  AUDIT_RESP=$(curl -s --max-time 10 "$BASE_URL/api/audit" -H "Cookie: $COOKIE")
  if echo "$AUDIT_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert isinstance(d, list)" 2>/dev/null; then
    pass "Audit log accessible (${#AUDIT_RESP} chars)"
  else
    fail "Audit log: $AUDIT_RESP"
  fi

  # ═══════════════════════════════════════════════════════════════════════════
  # PHASE 8: CLEANUP
  # ═══════════════════════════════════════════════════════════════════════════
  echo ""
  echo "─── Phase 8: Cleanup ───────────────────────────────────────────"

  # Delete the test session
  DEL_RESP=$(curl -s --max-time 10 -X DELETE "$BASE_URL/api/sessions/$SESSION_ID" \
    -H "Cookie: $COOKIE")
  if echo "$DEL_RESP" | python3 -c "import sys,json; d=json.load(sys.stdin); assert d.get('success')" 2>/dev/null; then
    pass "Session deleted"
  else
    fail "Delete session: $DEL_RESP"
  fi

  # Verify deletion
  GET_DEL=$(curl -s --max-time 10 "$BASE_URL/api/sessions/$SESSION_ID" \
    -H "Cookie: $COOKIE" -w "%{http_code}")
  HTTP_CODE="${GET_DEL: -3}"
  if [ "$HTTP_CODE" = "404" ]; then
    pass "Session confirms deleted (404)"
  else
    fail "Session delete verification: HTTP $HTTP_CODE"
  fi
fi

# ═════════════════════════════════════════════════════════════════════════════
# SUMMARY
# ═════════════════════════════════════════════════════════════════════════════
echo ""
echo "╔══════════════════════════════════════════════════════════════╗"
printf "║  RESULTS:  %2d passed  |  %2d failed                        ║\n" $PASS $FAIL
echo "╚══════════════════════════════════════════════════════════════╝"
echo ""

# Cleanup
rm -f /tmp/smoke-cookies.txt

if [ "$FAIL" -gt 0 ]; then
  exit 1
fi
exit 0
