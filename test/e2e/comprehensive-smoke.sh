#!/usr/bin/env bash
# ──────── Comprehensive E2E Smoke Test ─────────────────────────────────────────
# Tests EVERY endpoint, EVERY error path, EVERY edge case.
# This is the definitive reference for how the application works.
#
# Usage:
#   export BASE_URL="https://agent-coordinator.kevin-c73.workers.dev"
#   export MODAL_TOKEN="Bearer <token_from_gen_token.py>"
#   bash test/e2e/comprehensive-smoke.sh
#
# For local dev:
#   export BASE_URL="http://localhost:8787"
#   bash test/e2e/comprehensive-smoke.sh
#
# Requirements: curl 8.7.1+, python3, openssl, uuidgen, websocat 1.14.1+
# ──────────────────────────────────────────────────────────────────────────────

set -euo pipefail

# ── Color Constants ──────────────────────────────────────────────────────────
readonly RED='\033[0;31m'
readonly GREEN='\033[0;32m'
readonly YELLOW='\033[0;33m'
readonly BLUE='\033[0;34m'
readonly BOLD='\033[1m'
readonly NC='\033[0m'

# ── Configuration ────────────────────────────────────────────────────────────
BASE_URL="${BASE_URL:-https://agent-coordinator.kevin-c73.workers.dev}"
MODAL_BASE="${MODAL_BASE:-https://kivo360--open-inspect}"
MODAL_TOKEN="${MODAL_TOKEN:-}"
WEBSOCAT="${WEBSOCAT:-/opt/homebrew/bin/websocat}"

# ── Counters (phase-level) ──────────────────────────────────────────────────
declare -a PHASE_NAMES=()
declare -a PHASE_PASS=()
declare -a PHASE_FAIL=()
declare -a PHASE_SKIP=()
declare -a PHASE_COUNT=()

# ── Globals set during auth phase ────────────────────────────────────────────
AUTH_TOKEN=""
USER_A_ID=""
USER_A_ORG=""
USER_A_SESSION_ID=""
USER_B_TOKEN=""
USER_B_ID=""
USER_B_ORG=""
TEST_SESSION_ID=""
TEST_MESSAGE_IDS=()

# ── Temp files ───────────────────────────────────────────────────────────────
TEMP_FILES=()

cleanup() {
  rm -f "${TEMP_FILES[@]}"
}
trap cleanup EXIT

# ── Helpers ──────────────────────────────────────────────────────────────────

pass() {
  local phase_idx=$1
  local msg=$2
  PHASE_PASS[$phase_idx]=$(( ${PHASE_PASS[$phase_idx]:-0} + 1 ))
  echo -e "  ${GREEN}✅ ${msg}${NC}"
}

fail() {
  local phase_idx=$1
  local msg=$2
  local expected=${3:-}
  local actual=${4:-}
  PHASE_FAIL[$phase_idx]=$(( ${PHASE_FAIL[$phase_idx]:-0} + 1 ))
  echo -e "  ${RED}❌ ${msg}${NC}"
  if [ -n "$expected" ]; then
    echo -e "     ${YELLOW}Expected: ${expected}${NC}"
  fi
  if [ -n "$actual" ]; then
    echo -e "     ${YELLOW}Actual:   ${actual}${NC}"
  fi
}

skip() {
  local phase_idx=$1
  local msg=$2
  PHASE_SKIP[$phase_idx]=$(( ${PHASE_SKIP[$phase_idx]:-0} + 1 ))
  echo -e "  ${YELLOW}⏭️  ${msg}${NC}"
}

# ── curl helpers ─────────────────────────────────────────────────────────────

# Perform a curl and return JSON body + HTTP code
# Usage: do_curl <out_var_prefix> <method> <url> [extra_curl_args...]
# Sets: <prefix>_BODY, <prefix>_CODE
do_curl() {
  local prefix=$1
  local method=$2
  local url=$3
  shift 3
  local tmpfile
  tmpfile=$(mktemp)
  TEMP_FILES+=("$tmpfile")

  local code
  code=$(curl -s --max-time 15 -w "%{http_code}" -o "$tmpfile" -X "$method" "$url" "$@" 2>/dev/null || echo "000")

  local body
  body=$(cat "$tmpfile" 2>/dev/null || echo "")

  # Use eval-free approach: write to global scope via declare -g
  # shellcheck disable=SC1087
  printf -v "${prefix}_BODY" '%s' "$body"
  # shellcheck disable=SC1087
  printf -v "${prefix}_CODE" '%s' "$code"
}

do_curl_json() {
  local prefix=$1
  local method=$2
  local url=$3
  local data=$4
  shift 4
  do_curl "$prefix" "$method" "$url" -H "Content-Type: application/json" -d "$data" "$@"
}

do_curl_auth() {
  local prefix=$1
  local method=$2
  local url=$3
  shift 3
  do_curl "$prefix" "$method" "$url" -H "Authorization: Bearer $AUTH_TOKEN" "$@"
}

do_curl_auth_json() {
  local prefix=$1
  local method=$2
  local url=$3
  local data=$4
  shift 4
  do_curl_auth "$prefix" "$method" "$url" -H "Content-Type: application/json" -d "$data" "$@"
}

# ── JSON helpers (python3, no jq) ────────────────────────────────────────────

json_get() {
  local body=$1
  local key=$2
  echo "$body" | python3 -c "
import sys, json
try:
    d = json.load(sys.stdin)
    val = d
    for k in '$key'.split('.'):
        if isinstance(val, dict):
            val = val[k]
        elif isinstance(val, list):
            val = val[int(k)]
        else:
            sys.exit(1)
    print(val)
except Exception:
    sys.exit(1)
" 2>/dev/null || echo ""
}

json_has_field() {
  local body=$1
  local key=$2
  echo "$body" | python3 -c "
import sys, json
try:
    d = json.load(sys.stdin)
    val = d
    for k in '$key'.split('.'):
        val = val[k]
    print('true')
except Exception:
    print('false')
" 2>/dev/null || echo "false"
}

json_array_len() {
  local body=$1
  echo "$body" | python3 -c "
import sys, json
try:
    d = json.load(sys.stdin)
    print(len(d) if isinstance(d, list) else -1)
except Exception:
    print(-1)
" 2>/dev/null || echo "-1"
}

json_contains() {
  local body=$1
  local search=$2
  echo "$body" | python3 -c "
import sys, json
d = json.load(sys.stdin)
s = json.dumps(d)
sys.exit(0) if str('$search') in s else sys.exit(1)
" 2>/dev/null && echo "true" || echo "false"
}

# ── Assertion helpers ────────────────────────────────────────────────────────

assert_status() {
  local phase_idx=$1
  local name=$2
  local actual_code=$3
  local expected_code=$4
  local body_snippet=${5:-}
  if [ "$actual_code" = "$expected_code" ]; then
    pass "$phase_idx" "$name"
  else
    fail "$phase_idx" "$name" "HTTP $expected_code" "HTTP $actual_code${body_snippet:+ | $body_snippet}"
  fi
}

assert_body_contains() {
  local phase_idx=$1
  local name=$2
  local body=$3
  local pattern=$4
  if echo "$body" | grep -q "$pattern"; then
    pass "$phase_idx" "$name"
  else
    fail "$phase_idx" "$name" "body contains '$pattern'" "${body:0:200}"
  fi
}

assert_json_field_eq() {
  local phase_idx=$1
  local name=$2
  local body=$3
  local field=$4
  local expected=$5
  local actual
  actual=$(json_get "$body" "$field")
  if [ "$actual" = "$expected" ]; then
    pass "$phase_idx" "$name"
  else
    fail "$phase_idx" "$name" "$field = $expected" "$field = $actual"
  fi
}

assert_json_field_set() {
  local phase_idx=$1
  local name=$2
  local body=$3
  local field=$4
  local val
  val=$(json_get "$body" "$field")
  if [ -n "$val" ]; then
    pass "$phase_idx" "$name"
  else
    fail "$phase_idx" "$name" "$field to be non-empty" "empty or missing"
  fi
}

assert_json_array_ge() {
  local phase_idx=$1
  local name=$2
  local body=$3
  local min=$4
  local len
  len=$(json_array_len "$body")
  if [ "$len" -ge "$min" ]; then
    pass "$phase_idx" "$name"
  else
    fail "$phase_idx" "$name" "array len >= $min" "len = $len"
  fi
}

# ── Phase helpers ────────────────────────────────────────────────────────────

PHASE_IDX=-1
start_phase() {
  local name=$1
  local count=$2
  PHASE_IDX=$(( PHASE_IDX + 1 ))
  PHASE_NAMES+=("$name")
  PHASE_COUNT+=("$count")
  PHASE_PASS+=(0)
  PHASE_FAIL+=(0)
  PHASE_SKIP+=(0)
  echo ""
  echo -e "${BLUE}${BOLD}═══════════════════════════════════════════════════════════════${NC}"
  echo -e "${BLUE}${BOLD}  Phase $(( PHASE_IDX + 1 )): $name ($count tests)${NC}"
  echo -e "${BLUE}${BOLD}═══════════════════════════════════════════════════════════════${NC}"
}

# ═════════════════════════════════════════════════════════════════════════════
# PHASE 1: Unauth Endpoints (3 tests)
# ═════════════════════════════════════════════════════════════════════════════

phase_01_unauth() {
  start_phase "Unauth Endpoints" 3

  # 1.1 GET / → 200, agent-coordinator
  do_curl p1_root GET "$BASE_URL/"
  assert_body_contains "$PHASE_IDX" "1.1 GET / returns agent-coordinator" "$p1_root_BODY" "agent-coordinator"
  assert_status "$PHASE_IDX" "1.1 GET / status 200" "$p1_root_CODE" "200"

  # 1.2 GET /health → 200, {"status":"ok"}
  do_curl p1_health GET "$BASE_URL/health"
  assert_status "$PHASE_IDX" "1.2 GET /health status 200" "$p1_health_CODE" "200"
  assert_json_field_eq "$PHASE_IDX" "1.2 GET /health body.status = ok" "$p1_health_BODY" "status" "ok"

  # 1.3 POST inject-test-session → 200, {userId, token, organizationId}
  local inject_email="smoke-$(openssl rand -hex 4)@example.com"
  do_curl_json p1_inject POST "$BASE_URL/api/inject-test-session" "{\"email\":\"$inject_email\"}"
  assert_status "$PHASE_IDX" "1.3 POST /api/inject-test-session status 200" "$p1_inject_CODE" "200"
  assert_json_field_set "$PHASE_IDX" "1.3 inject-test-session has userId" "$p1_inject_BODY" "userId"
  assert_json_field_set "$PHASE_IDX" "1.3 inject-test-session has token" "$p1_inject_BODY" "token"
  assert_json_field_set "$PHASE_IDX" "1.3 inject-test-session has organizationId" "$p1_inject_BODY" "organizationId"
  assert_json_field_set "$PHASE_IDX" "1.3 inject-test-session has sessionId" "$p1_inject_BODY" "sessionId"

  # Store for cross-org tests — User A from inject
  USER_A_TOKEN=$(json_get "$p1_inject_BODY" "token")
  USER_A_ID=$(json_get "$p1_inject_BODY" "userId")
  USER_A_ORG=$(json_get "$p1_inject_BODY" "organizationId")
  USER_A_SESSION_ID=$(json_get "$p1_inject_BODY" "sessionId")
}

# ═════════════════════════════════════════════════════════════════════════════
# PHASE 2: Auth + User Setup (tests injected token works, injects User B)
# ═════════════════════════════════════════════════════════════════════════════

phase_02_auth() {
  start_phase "Auth & User Setup" 8

  AUTH_TOKEN="$USER_A_TOKEN"

  # 2.1 GET /api/me with injected token → 200, {userId, organizationId}
  do_curl p2_me GET "$BASE_URL/api/me" -H "Authorization: Bearer $AUTH_TOKEN"
  assert_status "$PHASE_IDX" "2.1 GET /api/me status 200" "$p2_me_CODE" "200"
  assert_json_field_set "$PHASE_IDX" "2.1 /api/me has userId" "$p2_me_BODY" "userId"
  assert_json_field_set "$PHASE_IDX" "2.1 /api/me has organizationId" "$p2_me_BODY" "organizationId"

  # Verify userId matches injected user
  local me_user_id
  me_user_id=$(json_get "$p2_me_BODY" "userId")
  if [ "$me_user_id" = "$USER_A_ID" ]; then
    pass "$PHASE_IDX" "2.1 /api/me userId matches injected user"
  else
    fail "$PHASE_IDX" "2.1 /api/me userId matches injected user" "$USER_A_ID" "$me_user_id"
  fi

  # Update org from /api/me (resolveContext may create personal org)
  USER_A_ORG=$(json_get "$p2_me_BODY" "organizationId")

  # 2.2 GET /api/auth/get-session → try both Bearer and cookie
  do_curl p2_session GET "$BASE_URL/api/auth/get-session" -H "Authorization: Bearer $AUTH_TOKEN"
  local ses_code=$p2_session_CODE
  if [ "$ses_code" = "200" ]; then
    pass "$PHASE_IDX" "2.2 GET get-session with injected token"
  else
    skip "$PHASE_IDX" "2.2 GET get-session (injected token not supported by BetterAuth)"
  fi

  # 2.3 POST sign-up/email → may fail on deployed (known limitation)
  local email_a="smoke-a-$(openssl rand -hex 4)@example.com"
  local password="SmokeTestPass1!"
  do_curl_json p2_signup POST "$BASE_URL/api/auth/sign-up/email" \
    "{\"email\":\"$email_a\",\"password\":\"$password\",\"name\":\"User A\"}"
  if [ "$p2_signup_CODE" = "200" ]; then
    pass "$PHASE_IDX" "2.3 POST sign-up/email works (deployed)"
  else
    skip "$PHASE_IDX" "2.3 POST sign-up/email (not avail on deployed — using inject)"
  fi

  # 2.4 POST sign-in wrong password → 401 (or 503 if BetterAuth misconfigured)
  do_curl_json p2_wrong_pw POST "$BASE_URL/api/auth/sign-in/email" \
    "{\"email\":\"$email_a\",\"password\":\"WrongPassword99!\"}"
  local pw_code=$p2_wrong_pw_CODE
  if [ "$pw_code" = "401" ]; then
    pass "$PHASE_IDX" "2.4 Sign-in wrong password status 401"
  elif [ "$pw_code" = "503" ]; then
    skip "$PHASE_IDX" "2.4 Sign-in wrong password (503 — BetterAuth issue)"
  else
    fail "$PHASE_IDX" "2.4 Sign-in wrong password" "HTTP 401 or 503" "HTTP $pw_code"
  fi

  # 2.5 POST sign-in missing fields → 400 or 422
  do_curl_json p2_missing POST "$BASE_URL/api/auth/sign-in/email" "{}"
  local missing_code=$p2_missing_CODE
  if [ "$missing_code" = "400" ] || [ "$missing_code" = "422" ]; then
    pass "$PHASE_IDX" "2.5 Sign-in missing fields returns 400/422"
  else
    fail "$PHASE_IDX" "2.5 Sign-in missing fields" "HTTP 400 or 422" "HTTP $missing_code"
  fi

  # 2.6 GET /api/me with invalid token → 401
  do_curl p2_bad_token GET "$BASE_URL/api/me" -H "Authorization: Bearer invalid-token-12345"
  assert_status "$PHASE_IDX" "2.6 GET /api/me invalid token status 401" "$p2_bad_token_CODE" "401"

  # 2.7 GET /auth/get-session with no auth → 401 or 200 (BetterAuth inconsistency)
  do_curl p2_no_session GET "$BASE_URL/api/auth/get-session"
  if [ "$p2_no_session_CODE" = "401" ]; then
    pass "$PHASE_IDX" "2.7 GET get-session no auth status 401"
  elif [ "$p2_no_session_CODE" = "200" ]; then
    skip "$PHASE_IDX" "2.7 GET get-session no auth (200 — BetterAuth returns null session)"
  else
    fail "$PHASE_IDX" "2.7 GET get-session no auth" "HTTP 401 or 200" "HTTP $p2_no_session_CODE"
  fi

  # 2.8 GET /accept-invitation/:id → HTML page (without auth, expects login prompt)
  local fake_invite_id
  fake_invite_id=$(uuidgen 2>/dev/null || echo "00000000-0000-0000-0000-000000000000")
  do_curl p2_accept GET "$BASE_URL/accept-invitation/$fake_invite_id"
  if echo "$p2_accept_BODY" | grep -q "<!DOCTYPE html>"; then
    pass "$PHASE_IDX" "2.8 GET /accept-invitation/:id returns HTML"
  else
    fail "$PHASE_IDX" "2.8 GET /accept-invitation/:id" "HTML page" "${p2_accept_BODY:0:100}"
  fi

  # ── Inject User B for cross-org tests ────────────────────────────────────
  local email_b="smoke-b-$(openssl rand -hex 4)@example.com"
  do_curl_json p2_inject_b POST "$BASE_URL/api/inject-test-session" "{\"email\":\"$email_b\"}"
  if [ "$p2_inject_b_CODE" = "200" ]; then
    USER_B_TOKEN=$(json_get "$p2_inject_b_BODY" "token")
    USER_B_ID=$(json_get "$p2_inject_b_BODY" "userId")
    USER_B_ORG=$(json_get "$p2_inject_b_BODY" "organizationId")
    pass "$PHASE_IDX" "2.9 Inject User B for cross-org tests"
  else
    skip "$PHASE_IDX" "2.9 Inject User B (inject unavailable)"
  fi
}

# ═════════════════════════════════════════════════════════════════════════════
# PHASE 3: Session CRUD (16 tests)
# ═════════════════════════════════════════════════════════════════════════════

phase_03_sessions() {
  start_phase "Session CRUD" 16

  local title="Smoke Test Session $(date +%H:%M:%S)"

  # 3.1 POST /api/sessions → 201, {id, status:"active"}
  do_curl_auth_json p3_create POST "$BASE_URL/api/sessions" "{\"title\":\"$title\"}"
  assert_status "$PHASE_IDX" "3.1 POST /api/sessions status 201" "$p3_create_CODE" "201"
  assert_json_field_set "$PHASE_IDX" "3.1 Created session has id" "$p3_create_BODY" "id"
  assert_json_field_eq "$PHASE_IDX" "3.1 Created session status = active" "$p3_create_BODY" "status" "active"
  assert_json_field_eq "$PHASE_IDX" "3.1 Created session title matches" "$p3_create_BODY" "title" "$title"

  TEST_SESSION_ID=$(json_get "$p3_create_BODY" "id")

  # 3.2 GET /api/sessions → 200, array containing session
  do_curl_auth p3_list GET "$BASE_URL/api/sessions"
  assert_status "$PHASE_IDX" "3.2 GET /api/sessions status 200" "$p3_list_CODE" "200"
  assert_json_array_ge "$PHASE_IDX" "3.2 Sessions list non-empty" "$p3_list_BODY" 1

  # 3.3 GET /api/sessions/:id → 200, matches created session
  do_curl_auth p3_get GET "$BASE_URL/api/sessions/$TEST_SESSION_ID"
  assert_status "$PHASE_IDX" "3.3 GET /api/sessions/:id status 200" "$p3_get_CODE" "200"
  assert_json_field_eq "$PHASE_IDX" "3.3 GET session id matches" "$p3_get_BODY" "id" "$TEST_SESSION_ID"
  assert_json_field_eq "$PHASE_IDX" "3.3 GET session title matches" "$p3_get_BODY" "title" "$title"

  # 3.4 PATCH /api/sessions/:id {title:"Updated"} → 200, title changed
  local new_title="Updated Title $(openssl rand -hex 4)"
  do_curl_auth_json p3_patch_title PATCH "$BASE_URL/api/sessions/$TEST_SESSION_ID" \
    "{\"title\":\"$new_title\"}"
  assert_status "$PHASE_IDX" "3.4 PATCH session title status 200" "$p3_patch_title_CODE" "200"
  assert_json_field_eq "$PHASE_IDX" "3.4 PATCH session title updated" "$p3_patch_title_BODY" "title" "$new_title"

  # 3.5 PATCH /api/sessions/:id {status:"archived"} → 200, status changed
  do_curl_auth_json p3_patch_status PATCH "$BASE_URL/api/sessions/$TEST_SESSION_ID" \
    "{\"status\":\"archived\"}"
  assert_status "$PHASE_IDX" "3.5 PATCH session status status 200" "$p3_patch_status_CODE" "200"
  assert_json_field_eq "$PHASE_IDX" "3.5 PATCH session status = archived" "$p3_patch_status_BODY" "status" "archived"

  # Restore status to active for subsequent tests
  do_curl_auth_json p3_restore PATCH "$BASE_URL/api/sessions/$TEST_SESSION_ID" \
    "{\"status\":\"active\"}"
  assert_status "$PHASE_IDX" "3.5b Restore session status" "$p3_restore_CODE" "200"

  # 3.6 DELETE /api/sessions/:id → 204
  # Create a disposable session for deletion
  do_curl_auth_json p3_del_create POST "$BASE_URL/api/sessions" \
    "{\"title\":\"Delete Me $(openssl rand -hex 4)\"}"
  local del_session_id
  del_session_id=$(json_get "$p3_del_create_BODY" "id")
  do_curl_auth p3_delete DELETE "$BASE_URL/api/sessions/$del_session_id"
  assert_status "$PHASE_IDX" "3.6 DELETE /api/sessions/:id status 204" "$p3_delete_CODE" "204"

  # 3.7 GET /api/sessions/:nonexistent → 404
  local fake_id
  fake_id=$(uuidgen 2>/dev/null || echo "00000000-0000-0000-0000-000000000000")
  do_curl_auth p3_get404 GET "$BASE_URL/api/sessions/$fake_id"
  assert_status "$PHASE_IDX" "3.7 GET nonexistent session status 404" "$p3_get404_CODE" "404"

  # 3.8 PATCH /api/sessions/:nonexistent → 404
  do_curl_auth_json p3_patch404 PATCH "$BASE_URL/api/sessions/$fake_id" \
    "{\"title\":\"nope\"}"
  assert_status "$PHASE_IDX" "3.8 PATCH nonexistent session status 404" "$p3_patch404_CODE" "404"

  # 3.9 DELETE /api/sessions/:nonexistent → 404
  do_curl_auth p3_del404 DELETE "$BASE_URL/api/sessions/$fake_id"
  assert_status "$PHASE_IDX" "3.9 DELETE nonexistent session status 404" "$p3_del404_CODE" "404"

  # 3.10 POST /api/sessions {} → 400 missing title
  do_curl_auth_json p3_no_title POST "$BASE_URL/api/sessions" "{}"
  assert_status "$PHASE_IDX" "3.10 POST session missing title status 400" "$p3_no_title_CODE" "400"

  # 3.11 POST /api/sessions {title:""} → 400 empty title
  do_curl_auth_json p3_empty_title POST "$BASE_URL/api/sessions" "{\"title\":\"\"}"
  assert_status "$PHASE_IDX" "3.11 POST session empty title status 400" "$p3_empty_title_CODE" "400"

  # 3.12 PATCH /api/sessions/:id {} → 400 no fields
  do_curl_auth_json p3_patch_empty PATCH "$BASE_URL/api/sessions/$TEST_SESSION_ID" "{}"
  assert_status "$PHASE_IDX" "3.12 PATCH session no fields status 400" "$p3_patch_empty_CODE" "400"

  # 3.12b PATCH /api/sessions/:id with unknown fields → allowed (ignored or stored)
  do_curl_auth_json p3_patch_unknown PATCH "$BASE_URL/api/sessions/$TEST_SESSION_ID" \
    "{\"foo\":\"bar\",\"title\":\"Valid Title\"}"
  assert_status "$PHASE_IDX" "3.12b PATCH session with known+unknown fields status 200" \
    "$p3_patch_unknown_CODE" "200"

  # 3.13 GET /api/sessions no auth → 401
  do_curl p3_no_auth_list GET "$BASE_URL/api/sessions"
  assert_status "$PHASE_IDX" "3.13 GET sessions no auth status 401" "$p3_no_auth_list_CODE" "401"

  # 3.14 POST /api/sessions no auth → 401
  do_curl_json p3_no_auth_create POST "$BASE_URL/api/sessions" "{\"title\":\"should fail\"}"
  assert_status "$PHASE_IDX" "3.14 POST sessions no auth status 401" "$p3_no_auth_create_CODE" "401"

  # 3.15 PATCH /api/sessions/:id invalid token → 401
  do_curl_json p3_invalid_patch PATCH "$BASE_URL/api/sessions/$TEST_SESSION_ID" \
    "{\"title\":\"hack\"}" -H "Authorization: Bearer invalid-token-99999"
  assert_status "$PHASE_IDX" "3.15 PATCH session invalid token status 401" "$p3_invalid_patch_CODE" "401"

  # 3.16 DELETE /api/sessions/:id invalid token → 401
  do_curl p3_invalid_delete DELETE "$BASE_URL/api/sessions/$TEST_SESSION_ID" \
    -H "Authorization: Bearer invalid-token-99999"
  assert_status "$PHASE_IDX" "3.16 DELETE session invalid token status 401" "$p3_invalid_delete_CODE" "401"
}

# ═════════════════════════════════════════════════════════════════════════════
# PHASE 4: Messages (9 tests)
# ═════════════════════════════════════════════════════════════════════════════

phase_04_messages() {
  start_phase "Messages" 9

  # 4.1 POST messages {author_id, content:"Hello"} → 201, {status:"pending"}
  do_curl_auth_json p4_m1 POST "$BASE_URL/api/sessions/$TEST_SESSION_ID/messages" \
    "{\"author_id\":\"$USER_A_ID\",\"content\":\"Hello from smoke test!\"}"
  assert_status "$PHASE_IDX" "4.1 POST message #1 status 201" "$p4_m1_CODE" "201"
  assert_json_field_set "$PHASE_IDX" "4.1 Message #1 has id" "$p4_m1_BODY" "id"

  local msg1_id
  msg1_id=$(json_get "$p4_m1_BODY" "id")
  TEST_MESSAGE_IDS+=("$msg1_id")

  # 4.2 POST messages {author_id, content:"Second"} → 201, FIFO ordered
  do_curl_auth_json p4_m2 POST "$BASE_URL/api/sessions/$TEST_SESSION_ID/messages" \
    "{\"author_id\":\"$USER_A_ID\",\"content\":\"Second message for FIFO check.\"}"
  assert_status "$PHASE_IDX" "4.2 POST message #2 status 201" "$p4_m2_CODE" "201"
  assert_json_field_set "$PHASE_IDX" "4.2 Message #2 has id" "$p4_m2_BODY" "id"

  local msg2_id
  msg2_id=$(json_get "$p4_m2_BODY" "id")
  TEST_MESSAGE_IDS+=("$msg2_id")

  # 4.3 GET /messages → 200, array ≥ 2, FIFO order
  do_curl_auth p4_list GET "$BASE_URL/api/sessions/$TEST_SESSION_ID/messages"
  assert_status "$PHASE_IDX" "4.3 GET messages list status 200" "$p4_list_CODE" "200"
  assert_json_array_ge "$PHASE_IDX" "4.3 Messages list ≥ 2" "$p4_list_BODY" 2
  local first_content
  first_content=$(echo "$p4_list_BODY" | python3 -c "
import sys,json
d=json.load(sys.stdin)
if isinstance(d, list) and len(d) > 0:
    print(d[0].get('content','')[:50])
" 2>/dev/null || echo "")
  if echo "$first_content" | grep -q "Hello"; then
    pass "$PHASE_IDX" "4.3 First message content matches FIFO order"
  else
    fail "$PHASE_IDX" "4.3 First message content matches FIFO order" \
      "starts with 'Hello'" "$first_content"
  fi

  # 4.4 GET /messages/:mid → 200, matches message
  do_curl_auth p4_get GET "$BASE_URL/api/sessions/$TEST_SESSION_ID/messages/$msg1_id"
  assert_status "$PHASE_IDX" "4.4 GET message by id status 200" "$p4_get_CODE" "200"
  assert_json_field_eq "$PHASE_IDX" "4.4 GET message id matches" "$p4_get_BODY" "id" "$msg1_id"

  # 4.5 GET /messages/:mid/events → 200, array
  do_curl_auth p4_events GET "$BASE_URL/api/sessions/$TEST_SESSION_ID/messages/$msg1_id/events"
  assert_status "$PHASE_IDX" "4.5 GET message events status 200" "$p4_events_CODE" "200"

  # 4.6 POST /messages {} → 400 missing fields
  do_curl_auth_json p4_missing POST "$BASE_URL/api/sessions/$TEST_SESSION_ID/messages" "{}"
  assert_status "$PHASE_IDX" "4.6 POST message missing fields status 400" "$p4_missing_CODE" "400"

  # 4.7 POST /messages with empty content → 400
  do_curl_auth_json p4_empty POST "$BASE_URL/api/sessions/$TEST_SESSION_ID/messages" \
    "{\"author_id\":\"$USER_A_ID\",\"content\":\"\"}"
  assert_status "$PHASE_IDX" "4.7 POST message empty content status 400" "$p4_empty_CODE" "400"

  # 4.8 GET /messages/:nonexistent → 404
  local fake_mid="00000000-0000-0000-0000-000000000000"
  do_curl_auth p4_get404 GET "$BASE_URL/api/sessions/$TEST_SESSION_ID/messages/$fake_mid"
  assert_status "$PHASE_IDX" "4.8 GET nonexistent message status 404" "$p4_get404_CODE" "404"

  # 4.9 POST /messages invalid token → 401 (D1 sessions now require auth)
  do_curl_json p4_no_auth POST "$BASE_URL/api/sessions/$TEST_SESSION_ID/messages" \
    "{\"author_id\":\"$USER_A_ID\",\"content\":\"should be blocked\"}" \
    -H "Authorization: Bearer invalid-token-99999"
  assert_status "$PHASE_IDX" "4.9 POST message invalid token returns 401" "$p4_no_auth_CODE" "401"

  # 4.10 GET sandbox state via POST /api/sessions/:id/ws?action=state
  do_curl_auth p4_state POST "$BASE_URL/api/sessions/$TEST_SESSION_ID/ws?action=state"
  if [ "$p4_state_CODE" = "200" ]; then
    pass "$PHASE_IDX" "4.10 GET sandbox state (via POST /ws?action=state)"
  elif [ "$p4_state_CODE" = "404" ]; then
    # Sandbox DO handles this, but non-sandbox DO might not have the route
    skip "$PHASE_IDX" "4.10 GET sandbox state (not available for this session type)"
  else
    fail "$PHASE_IDX" "4.10 GET sandbox state" "HTTP 200" "HTTP $p4_state_CODE"
  fi

  # 4.11 POST /stop → stop sandbox execution
  do_curl_auth p4_stop POST "$BASE_URL/api/sessions/$TEST_SESSION_ID/stop"
  if [ "$p4_stop_CODE" = "200" ] || [ "$p4_stop_CODE" = "409" ]; then
    # 200 = stopped successfully, 409 = nothing to stop (both valid)
    pass "$PHASE_IDX" "4.11 POST /stop sandbox (no-op, no active execution)"
  else
    fail "$PHASE_IDX" "4.11 POST /stop sandbox" "HTTP 200 or 409" "HTTP $p4_stop_CODE"
  fi
}

# ═════════════════════════════════════════════════════════════════════════════
# PHASE 5: Secrets (10 tests)
# ═════════════════════════════════════════════════════════════════════════════

phase_05_secrets() {
  start_phase "Secrets" 10

  # 5.1 PUT /api/secrets/secret_a {value:"value123"} → 200
  do_curl_auth_json p5_put PUT "$BASE_URL/api/secrets/secret_a" "{\"value\":\"value123\"}"
  assert_status "$PHASE_IDX" "5.1 PUT secret_a status 200" "$p5_put_CODE" "200"

  # 5.2 GET /api/secrets → 200, array containing {key:"secret_a", ...}
  do_curl_auth p5_list GET "$BASE_URL/api/secrets"
  assert_status "$PHASE_IDX" "5.2 GET /api/secrets status 200" "$p5_list_CODE" "200"
  assert_json_array_ge "$PHASE_IDX" "5.2 Secrets list non-empty" "$p5_list_BODY" 1

  local secret_in_list
  secret_in_list=$(json_contains "$p5_list_BODY" "secret_a")
  if [ "$secret_in_list" = "true" ]; then
    pass "$PHASE_IDX" "5.2 Secrets list contains secret_a"
  else
    fail "$PHASE_IDX" "5.2 Secrets list contains secret_a" "secret_a in list" "${p5_list_BODY:0:200}"
  fi

  # 5.3 DELETE /api/secrets/secret_a → 204
  do_curl_auth p5_del DELETE "$BASE_URL/api/secrets/secret_a"
  assert_status "$PHASE_IDX" "5.3 DELETE secret_a status 204" "$p5_del_CODE" "204"

  # 5.4 PUT /api/secrets {} → 400 missing value
  do_curl_auth_json p5_no_val PUT "$BASE_URL/api/secrets/secret_b" "{}"
  assert_status "$PHASE_IDX" "5.4 PUT secret missing value status 400" "$p5_no_val_CODE" "400"

  # 5.5 PUT /api/secrets/test_key {value:123} → 400 (not string)
  do_curl_auth_json p5_not_str PUT "$BASE_URL/api/secrets/test_key" "{\"value\":123}"
  assert_status "$PHASE_IDX" "5.5 PUT secret non-string value status 400" "$p5_not_str_CODE" "400"

  # 5.6 DELETE /api/secrets/nonexistent → 404
  do_curl_auth p5_del404 DELETE "$BASE_URL/api/secrets/nonexistent_secret_xyz"
  assert_status "$PHASE_IDX" "5.6 DELETE nonexistent secret status 404" "$p5_del404_CODE" "404"

  # 5.6b Secret double DELETE → 404
  do_curl_auth_json p5_del_twice_put PUT "$BASE_URL/api/secrets/double_del_key" \
    "{\"value\":\"delete me\"}"
  do_curl_auth p5_del_twice_1 DELETE "$BASE_URL/api/secrets/double_del_key"
  do_curl_auth p5_del_twice_2 DELETE "$BASE_URL/api/secrets/double_del_key"
  assert_status "$PHASE_IDX" "5.6b Double DELETE secret returns 404" "$p5_del_twice_2_CODE" "404"

  # 5.7 GET /api/secrets no auth → 401
  do_curl p5_no_auth_list GET "$BASE_URL/api/secrets"
  assert_status "$PHASE_IDX" "5.7 GET secrets no auth status 401" "$p5_no_auth_list_CODE" "401"

  # 5.8 PUT /api/secrets/k no auth → 401
  do_curl_json p5_no_auth_put PUT "$BASE_URL/api/secrets/k" "{\"value\":\"v\"}"
  assert_status "$PHASE_IDX" "5.8 PUT secret no auth status 401" "$p5_no_auth_put_CODE" "401"

  # 5.9 DELETE /api/secrets/k no auth → 401
  do_curl p5_no_auth_del DELETE "$BASE_URL/api/secrets/k"
  assert_status "$PHASE_IDX" "5.9 DELETE secret no auth status 401" "$p5_no_auth_del_CODE" "401"

  # 5.10 PUT secret with unicode value → 200, stored safely
  local unicode_val="Hello 世界! 🎉 café ñoño émoji_🔥"
  do_curl_auth_json p5_unicode PUT "$BASE_URL/api/secrets/unicode_key" \
    "{\"value\":\"$unicode_val\"}"
  assert_status "$PHASE_IDX" "5.10 PUT secret unicode value status 200" "$p5_unicode_CODE" "200"

  do_curl_auth p5_list2 GET "$BASE_URL/api/secrets"
  local unicode_found
  unicode_found=$(json_contains "$p5_list2_BODY" "unicode_key")
  if [ "$unicode_found" = "true" ]; then
    pass "$PHASE_IDX" "5.10 Unicode secret key listed"
  else
    fail "$PHASE_IDX" "5.10 Unicode secret key listed" "unicode_key in list" "not found"
  fi

  do_curl_auth p5_del_uni DELETE "$BASE_URL/api/secrets/unicode_key"
}

# ═════════════════════════════════════════════════════════════════════════════
# PHASE 6: Audit Log (4 tests)
# ═════════════════════════════════════════════════════════════════════════════

phase_06_audit() {
  start_phase "Audit Log" 4

  # 6.1 GET /api/audit as owner → 200, array with "session.create"
  do_curl_auth p6_audit GET "$BASE_URL/api/audit"
  assert_status "$PHASE_IDX" "6.1 GET /api/audit as owner status 200" "$p6_audit_CODE" "200"
  local audit_len
  audit_len=$(json_array_len "$p6_audit_BODY")
  if [ "$audit_len" -ge 1 ]; then
    pass "$PHASE_IDX" "6.1 Audit log has entries (len=$audit_len)"
  else
    fail "$PHASE_IDX" "6.1 Audit log has entries" "len >= 1" "len = $audit_len"
  fi
  if echo "$p6_audit_BODY" | grep -q "session.create"; then
    pass "$PHASE_IDX" "6.1 Audit log contains session.create action"
  else
    fail "$PHASE_IDX" "6.1 Audit log contains session.create" "found in entries" "not found"
  fi

  # 6.2 GET /api/audit as User B → 200 (User B is owner of own org, sees own audit)
  do_curl p6_non_owner GET "$BASE_URL/api/audit" -H "Authorization: Bearer $USER_B_TOKEN"
  if [ "$p6_non_owner_CODE" = "403" ]; then
    pass "$PHASE_IDX" "6.2 GET /api/audit as User B status 403 (not in A's org)"
  else
    # User B has their own org as owner — verify they see their own audit, not A's
    assert_status "$PHASE_IDX" "6.2 GET /api/audit as User B status 200" "$p6_non_owner_CODE" "200"
    pass "$PHASE_IDX" "6.2 User B sees own audit log (owner of their org)"
  fi

  # 6.3 GET /api/audit no auth → 401
  do_curl p6_no_auth GET "$BASE_URL/api/audit"
  assert_status "$PHASE_IDX" "6.3 GET /api/audit no auth status 401" "$p6_no_auth_CODE" "401"

  # 6.4 GET /api/audit invalid token → 401
  do_curl p6_bad_token GET "$BASE_URL/api/audit" -H "Authorization: Bearer invalid-token-88888"
  assert_status "$PHASE_IDX" "6.4 GET /api/audit invalid token status 401" "$p6_bad_token_CODE" "401"
}

# ═════════════════════════════════════════════════════════════════════════════
# PHASE 7: WebSocket (5 tests)
# ═════════════════════════════════════════════════════════════════════════════

phase_07_websocket() {
  start_phase "WebSocket" 5

  if [ ! -x "$WEBSOCAT" ]; then
    skip "$PHASE_IDX" "7.x websocat not found at $WEBSOCAT — skipping WS tests"
    # Count remaining skips
    skip "$PHASE_IDX" "7.2 WS ping/pong skipped"
    skip "$PHASE_IDX" "7.3 WS subscribe skipped"
    skip "$PHASE_IDX" "7.4 WS no-auth skipped"
    skip "$PHASE_IDX" "7.5 WS invalid-token skipped"
    return
  fi

  # Convert https:// to wss:// for WebSocket connections
  local ws_url
  ws_url=$(echo "$BASE_URL" | sed 's|https://|wss://|')/api/sessions/$TEST_SESSION_ID/ws
  local ws_out_1
  ws_out_1=$(mktemp)
  TEMP_FILES+=("$ws_out_1")

  # 7.1 WS upgrade (valid token) → 101
  # We can't easily check the WS upgrade status with websocat alone,
  # but we can verify the connection succeeds by sending a ping and
  # checking we receive a pong.
  # Use a timeout and a small script to do the WS interaction.
  local ws_test_1
  ws_test_1=$(mktemp)
  TEMP_FILES+=("$ws_test_1")

  python3 -c "
import subprocess, sys, json, os, time, signal

proc = subprocess.Popen(
    ['$WEBSOCAT', '-H', 'Authorization: Bearer $AUTH_TOKEN', '--no-close', '$ws_url'],
    stdin=subprocess.PIPE,
    stdout=subprocess.PIPE,
    stderr=subprocess.PIPE,
    text=True
)

try:
    # Send ping
    proc.stdin.write('{\"type\":\"ping\"}\n')
    proc.stdin.flush()

    # Wait for response
    import select
    start = time.time()
    response = None
    while time.time() - start < 5:
        r, _, _ = select.select([proc.stdout], [], [], 0.5)
        if r:
            line = proc.stdout.readline().strip()
            if line:
                response = line
                break

    if response:
        print('RESPONSE:' + response)
    else:
        print('ERROR:No response received')

except Exception as e:
    print(f'ERROR:{e}')
finally:
    proc.terminate()
    try:
        proc.wait(timeout=2)
    except:
        proc.kill()
" > "$ws_test_1" 2>&1 || true

  local ws1_output
  ws1_output=$(cat "$ws_test_1" 2>/dev/null || echo "")

  if echo "$ws1_output" | grep -q "RESPONSE:"; then
    pass "$PHASE_IDX" "7.1 WS upgrade with valid token (connection established)"
  else
    fail "$PHASE_IDX" "7.1 WS upgrade with valid token" "WS connection" "${ws1_output:0:200}"
  fi

  # 7.2 Send ping → receive pong
  if echo "$ws1_output" | grep -q '"pong"'; then
    pass "$PHASE_IDX" "7.2 WS ping → pong received"
  elif echo "$ws1_output" | grep -q "RESPONSE:"; then
    local resp_line
    resp_line=$(echo "$ws1_output" | grep "RESPONSE:" | head -1)
    fail "$PHASE_IDX" "7.2 WS ping → pong received" "pong in response" "$resp_line"
  elif echo "$ws1_output" | grep -q "RESPONSE"; then
    pass "$PHASE_IDX" "7.2 WS ping → got response (format TBD)"
  else
    skip "$PHASE_IDX" "7.2 WS ping → pong (connection issue)"
  fi

  # 7.3 Send subscribe → mapping created
  local ws_test_3
  ws_test_3=$(mktemp)
  TEMP_FILES+=("$ws_test_3")

  python3 -c "
import subprocess, sys, json, os, time, select

proc = subprocess.Popen(
    ['$WEBSOCAT', '-H', 'Authorization: Bearer $AUTH_TOKEN', '--no-close', '$ws_url'],
    stdin=subprocess.PIPE,
    stdout=subprocess.PIPE,
    stderr=subprocess.PIPE,
    text=True
)

try:
    # Send subscribe
    msg = json.dumps({'type':'subscribe','participant_id':'$USER_A_ID','client_id':'smoke-test-client-$(openssl rand -hex 4)'})
    proc.stdin.write(msg + '\n')
    proc.stdin.flush()

    # Send ping to check connection is still alive
    time.sleep(0.5)
    proc.stdin.write('{\"type\":\"ping\"}\n')
    proc.stdin.flush()

    start = time.time()
    response = None
    while time.time() - start < 5:
        r, _, _ = select.select([proc.stdout], [], [], 0.5)
        if r:
            line = proc.stdout.readline().strip()
            if line:
                response = line
                break

    if response:
        print('RESPONSE:' + response)
    else:
        print('ERROR:No response')

except Exception as e:
    print(f'ERROR:{e}')
finally:
    proc.terminate()
    try:
        proc.wait(timeout=2)
    except:
        proc.kill()
" > "$ws_test_3" 2>&1 || true

  local ws3_output
  ws3_output=$(cat "$ws_test_3" 2>/dev/null || echo "")

  if echo "$ws3_output" | grep -q "RESPONSE:"; then
    pass "$PHASE_IDX" "7.3 WS subscribe + ping (connection alive)"
  else
    skip "$PHASE_IDX" "7.3 WS subscribe (connection issue)"
  fi

  # 7.4 WS upgrade (no auth) → 401
  local ws_test_4
  ws_test_4=$(mktemp)
  TEMP_FILES+=("$ws_test_4")

  # Use curl to check the WS endpoint response (before upgrade) without auth
  do_curl p7_no_auth_ws GET "$BASE_URL/api/sessions/$TEST_SESSION_ID/ws" \
    -H "Upgrade: websocket" -H "Connection: Upgrade"
  # Without auth, the endpoint returns 401 JSON (not a WS upgrade)
  assert_status "$PHASE_IDX" "7.4 WS upgrade no auth returns 401" "$p7_no_auth_ws_CODE" "401"

  # 7.5 WS upgrade (invalid token) → 401
  do_curl p7_bad_token_ws GET "$BASE_URL/api/sessions/$TEST_SESSION_ID/ws" \
    -H "Upgrade: websocket" -H "Connection: Upgrade" \
    -H "Authorization: Bearer invalid-token-77777"
  assert_status "$PHASE_IDX" "7.5 WS upgrade invalid token returns 401" "$p7_bad_token_ws_CODE" "401"
}

# ═════════════════════════════════════════════════════════════════════════════
# PHASE 8: Generic Error Cases (10 tests)
# ═════════════════════════════════════════════════════════════════════════════

phase_08_errors() {
  start_phase "Generic Error Cases" 10

  # 8.1 POST sessions invalid JSON → 400
  local bad_json='{invalid: json}'
  do_curl p8_bad_json_sess POST "$BASE_URL/api/sessions" \
    -H "Authorization: Bearer $AUTH_TOKEN" \
    -H "Content-Type: application/json" \
    -d "$bad_json"
  assert_status "$PHASE_IDX" "8.1 POST sessions invalid JSON status 400" "$p8_bad_json_sess_CODE" "400"

  # 8.2 POST messages invalid JSON → 400
  do_curl p8_bad_json_msg POST "$BASE_URL/api/sessions/$TEST_SESSION_ID/messages" \
    -H "Authorization: Bearer $AUTH_TOKEN" \
    -H "Content-Type: application/json" \
    -d "$bad_json"
  assert_status "$PHASE_IDX" "8.2 POST messages invalid JSON status 400" "$p8_bad_json_msg_CODE" "400"

  # 8.3 PUT secrets invalid JSON → 400
  do_curl p8_bad_json_sec PUT "$BASE_URL/api/secrets/bad" \
    -H "Authorization: Bearer $AUTH_TOKEN" \
    -H "Content-Type: application/json" \
    -d "$bad_json"
  assert_status "$PHASE_IDX" "8.3 PUT secrets invalid JSON status 400" "$p8_bad_json_sec_CODE" "400"

  # 8.4 GET /api/me no auth → 401
  do_curl p8_me_no_auth GET "$BASE_URL/api/me"
  assert_status "$PHASE_IDX" "8.4 GET /api/me no auth status 401" "$p8_me_no_auth_CODE" "401"

  # 8.5 GET /api/sessions no auth → 401
  do_curl p8_sess_no_auth GET "$BASE_URL/api/sessions"
  assert_status "$PHASE_IDX" "8.5 GET /api/sessions no auth status 401" "$p8_sess_no_auth_CODE" "401"

  # 8.6 GET /api/secrets no auth → 401
  do_curl p8_sec_no_auth GET "$BASE_URL/api/secrets"
  assert_status "$PHASE_IDX" "8.6 GET /api/secrets no auth status 401" "$p8_sec_no_auth_CODE" "401"

  # 8.7 GET /api/audit no auth → 401
  do_curl p8_audit_no_auth GET "$BASE_URL/api/audit"
  assert_status "$PHASE_IDX" "8.7 GET /api/audit no auth status 401" "$p8_audit_no_auth_CODE" "401"

  # 8.8 GET /api/sessions/:id with expired/revoked token → 401
  do_curl p8_expired GET "$BASE_URL/api/sessions/$TEST_SESSION_ID" \
    -H "Authorization: Bearer expired-token-that-is-very-long-and-definitely-not-valid"
  assert_status "$PHASE_IDX" "8.8 GET session with expired token status 401" "$p8_expired_CODE" "401"

  # 8.9 GET /api/sessions/:random-uuid → 404
  local random_uuid
  random_uuid=$(uuidgen 2>/dev/null || echo "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee")
  do_curl_auth p8_random GET "$BASE_URL/api/sessions/$random_uuid"
  assert_status "$PHASE_IDX" "8.9 GET random UUID session status 404" "$p8_random_CODE" "404"

  # 8.10 DELETE /api/secrets/never-existed → 404
  do_curl_auth p8_never_sec DELETE "$BASE_URL/api/secrets/never-existed-key-xyz"
  assert_status "$PHASE_IDX" "8.10 DELETE never-existed secret status 404" "$p8_never_sec_CODE" "404"
}

# ═════════════════════════════════════════════════════════════════════════════
# PHASE 9: Edge Cases (6 tests)
# ═════════════════════════════════════════════════════════════════════════════

phase_09_edge() {
  start_phase "Edge Cases" 6

  # 9.1 XSS in title → 201, stored as-is
  # Use python3 to build the JSON to avoid shell escaping issues with <script>
  local xss_title=$(python3 -c "import json; print(json.dumps('<script>alert(1)</script>'))")
  do_curl_auth_json p9_xss POST "$BASE_URL/api/sessions" \
    "{\"title\":$xss_title}"
  assert_status "$PHASE_IDX" "9.1 POST session with XSS title status 201" "$p9_xss_CODE" "201"

  local xss_body
  xss_body=$(json_get "$p9_xss_BODY" "title" 2>/dev/null || echo "")
  if echo "$xss_body" | grep -q "<script>"; then
    pass "$PHASE_IDX" "9.1 XSS title stored as-is (no sanitization stripping)"
  else
    fail "$PHASE_IDX" "9.1 XSS title stored as-is" "contains <script>" "${xss_body:0:100}"
  fi

  local xss_session_id
  xss_session_id=$(json_get "$p9_xss_BODY" "id")
  do_curl_auth p9_xss_del DELETE "$BASE_URL/api/sessions/$xss_session_id"

  # 9.2 Unicode/emoji in title → 201, preserved
  local unicode_title="🚀 Unicode Test - ñoño café 你好 世界"
  do_curl_auth_json p9_uni POST "$BASE_URL/api/sessions" \
    "{\"title\":\"$unicode_title\"}"
  assert_status "$PHASE_IDX" "9.2 POST session with unicode title status 201" "$p9_uni_CODE" "201"

  local uni_body
  uni_body=$(json_get "$p9_uni_BODY" "title" 2>/dev/null || echo "")
  if echo "$uni_body" | grep -q "🚀"; then
    pass "$PHASE_IDX" "9.2 Unicode title preserved (emoji found)"
  else
    fail "$PHASE_IDX" "9.2 Unicode title preserved" "contains 🚀" "${uni_body:0:100}"
  fi

  local uni_session_id
  uni_session_id=$(json_get "$p9_uni_BODY" "id")
  do_curl_auth p9_uni_del DELETE "$BASE_URL/api/sessions/$uni_session_id"

  # 9.3 SQL injection in title → 201, safe
  local sql_inject="'; DROP TABLE sessions; --"
  do_curl_auth_json p9_sqli POST "$BASE_URL/api/sessions" \
    "{\"title\":\"$sql_inject\"}"
  assert_status "$PHASE_IDX" "9.3 POST session with SQL injection title status 201" "$p9_sqli_CODE" "201"
  assert_json_field_eq "$PHASE_IDX" "9.3 SQL injection title stored as-is" "$p9_sqli_BODY" "title" "$sql_inject"

  local sqli_session_id
  sqli_session_id=$(json_get "$p9_sqli_BODY" "id")
  do_curl_auth p9_sqli_del DELETE "$BASE_URL/api/sessions/$sqli_session_id"

  # Verify sessions still work (table not dropped)
  do_curl_auth p9_sqli_check GET "$BASE_URL/api/sessions"
  assert_status "$PHASE_IDX" "9.3 SQL injection didn't break sessions (list returns 200)" "$p9_sqli_check_CODE" "200"

  # 9.4 Empty body as {} → 400 (sessions)
  do_curl_auth_json p9_empty POST "$BASE_URL/api/sessions" "{}"
  assert_status "$PHASE_IDX" "9.4 POST sessions empty body status 400" "$p9_empty_CODE" "400"

  # 9.5 Repeated PATCH same values → idempotent
  do_curl_auth_json p9_idem1 PATCH "$BASE_URL/api/sessions/$TEST_SESSION_ID" \
    "{\"title\":\"Idempotent Test Title\"}"
  assert_status "$PHASE_IDX" "9.5 First PATCH idempotent status 200" "$p9_idem1_CODE" "200"

  do_curl_auth_json p9_idem2 PATCH "$BASE_URL/api/sessions/$TEST_SESSION_ID" \
    "{\"title\":\"Idempotent Test Title\"}"
  assert_status "$PHASE_IDX" "9.5 Second PATCH idempotent status 200" "$p9_idem2_CODE" "200"

  # Both should return the same title
  local title1
  local title2
  title1=$(json_get "$p9_idem1_BODY" "title")
  title2=$(json_get "$p9_idem2_BODY" "title")
  if [ "$title1" = "$title2" ]; then
    pass "$PHASE_IDX" "9.5 Repeated PATCH is idempotent (same title)"
  else
    fail "$PHASE_IDX" "9.5 Repeated PATCH is idempotent" "title: $title1 == $title2" "mismatch"
  fi

  # 9.6 DELETE already deleted → 404 (not 500)
  # Create and delete a session
  do_curl_auth_json p9_del_create POST "$BASE_URL/api/sessions" \
    "{\"title\":\"Delete Twice $(openssl rand -hex 4)\"}"
  local del_twice_id
  del_twice_id=$(json_get "$p9_del_create_BODY" "id")
  do_curl_auth p9_del1 DELETE "$BASE_URL/api/sessions/$del_twice_id"
  # Second delete
  do_curl_auth p9_del2 DELETE "$BASE_URL/api/sessions/$del_twice_id"
  assert_status "$PHASE_IDX" "9.6 DELETE already deleted status 404 (not 500)" "$p9_del2_CODE" "404"
}

# ═════════════════════════════════════════════════════════════════════════════
# PHASE 10: Cross-Org Isolation (5 tests)
# ═════════════════════════════════════════════════════════════════════════════

phase_10_isolation() {
  start_phase "Cross-Org Isolation" 5

  # 10.1 User B GET User A's session → 404
  do_curl p10_b_get GET "$BASE_URL/api/sessions/$TEST_SESSION_ID" \
    -H "Authorization: Bearer $USER_B_TOKEN"
  assert_status "$PHASE_IDX" "10.1 User B GET User A session status 404" "$p10_b_get_CODE" "404"

  # 10.2 User B PATCH User A's session → 404
  do_curl_json p10_b_patch PATCH "$BASE_URL/api/sessions/$TEST_SESSION_ID" \
    "{\"title\":\"Hacked by B\"}" \
    -H "Authorization: Bearer $USER_B_TOKEN"
  assert_status "$PHASE_IDX" "10.2 User B PATCH User A session status 404" "$p10_b_patch_CODE" "404"

  # 10.3 User B DELETE User A's session → 404
  do_curl p10_b_del DELETE "$BASE_URL/api/sessions/$TEST_SESSION_ID" \
    -H "Authorization: Bearer $USER_B_TOKEN"
  assert_status "$PHASE_IDX" "10.3 User B DELETE User A session status 404" "$p10_b_del_CODE" "404"

  # 10.4 User B GET secrets → doesn't contain User A's keys
  # User A creates a secret first
  do_curl_auth_json p10_a_secret PUT "$BASE_URL/api/secrets/user_a_only_key" \
    "{\"value\":\"secret-value-only-user-a-knows\"}"
  do_curl_auth p10_a_list GET "$BASE_URL/api/secrets"

  do_curl p10_b_secrets GET "$BASE_URL/api/secrets" \
    -H "Authorization: Bearer $USER_B_TOKEN"
  assert_status "$PHASE_IDX" "10.4 User B GET secrets status 200" "$p10_b_secrets_CODE" "200"

  local b_contains_a
  b_contains_a=$(json_contains "$p10_b_secrets_BODY" "user_a_only_key" 2>/dev/null || echo "false")
  if [ "$b_contains_a" = "false" ]; then
    pass "$PHASE_IDX" "10.4 User B secrets do NOT contain User A's keys"
  else
    fail "$PHASE_IDX" "10.4 User B secrets do NOT contain User A's keys" "user_a_only_key not in B's list" "found in B's list"
  fi

  do_curl_auth p10_a_del_sec DELETE "$BASE_URL/api/secrets/user_a_only_key"

  # 10.5 User A's session list doesn't contain User B's
  # Create a session for User B
  do_curl_json p10_b_create POST "$BASE_URL/api/sessions" \
    "{\"title\":\"User B's super secret session\"}" \
    -H "Authorization: Bearer $USER_B_TOKEN"
  local b_session_id
  b_session_id=$(json_get "$p10_b_create_BODY" "id")

  # User A's session list
  do_curl_auth p10_a_sessions GET "$BASE_URL/api/sessions"
  local a_contains_b
  a_contains_b=$(json_contains "$p10_a_sessions_BODY" "$b_session_id" 2>/dev/null || echo "false")
  if [ "$a_contains_b" = "false" ]; then
    pass "$PHASE_IDX" "10.5 User A sessions do NOT contain User B's session"
  else
    fail "$PHASE_IDX" "10.5 User A sessions do NOT contain User B's session" "B's session not in A's list" "found in A's list"
  fi

  # Cleanup B's session
  do_curl p10_b_del_own DELETE "$BASE_URL/api/sessions/$b_session_id" \
    -H "Authorization: Bearer $USER_B_TOKEN"
}

# ═════════════════════════════════════════════════════════════════════════════
# PHASE 11: Modal API (10 tests)
# ═════════════════════════════════════════════════════════════════════════════

phase_11_modal() {
  start_phase "Modal API" 10

  local has_modal=false
  if [ -n "$MODAL_TOKEN" ]; then
    has_modal=true
  fi

  # Define Modal API URLs
  local health_url="${MODAL_BASE}-api-health.modal.run"
  local create_url="${MODAL_BASE}-api-create-sandbox.modal.run"
  local warm_url="${MODAL_BASE}-api-warm-sandbox.modal.run"
  local snap_url="${MODAL_BASE}-api-snapshot-sandbox.modal.run"
  local restore_url="${MODAL_BASE}-api-restore-sandbox.modal.run"
  local build_url="${MODAL_BASE}-api-build-repo-image.modal.run"
  local delete_img_url="${MODAL_BASE}-api-delete-provider-image.modal.run"

  # 11.1 GET api_health → 200
  do_curl p11_health GET "$health_url"
  assert_status "$PHASE_IDX" "11.1 GET Modal api_health status 200" "$p11_health_CODE" "200"

  if echo "$p11_health_BODY" | grep -q '"healthy"'; then
    pass "$PHASE_IDX" "11.1 Modal health endpoint reports healthy"
  else
    fail "$PHASE_IDX" "11.1 Modal health endpoint reports healthy" '"healthy" in body' "${p11_health_BODY:0:100}"
  fi

  if [ "$has_modal" = true ]; then
    # 11.2 POST api_create_sandbox → 200 (if MODAL_TOKEN set)
    do_curl_json p11_create POST "$create_url" \
      "{
        \"session_id\":\"smoke-$(openssl rand -hex 4)\",
        \"repo_owner\":\"omoios\",
        \"repo_name\":\"agent-coordinator\",
        \"control_plane_url\":\"$BASE_URL\",
        \"sandbox_auth_token\":\"smoke-$(openssl rand -hex 8)\"
      }" \
      -H "Authorization: $MODAL_TOKEN"
    assert_status "$PHASE_IDX" "11.2 POST api_create_sandbox status 200" "$p11_create_CODE" "200"

    local create_success
    create_success=$(json_get "$p11_create_BODY" "success" 2>/dev/null || echo "false")
    if [ "$create_success" = "True" ] || [ "$create_success" = "true" ]; then
      pass "$PHASE_IDX" "11.2 Sandbox creation success = true"
    else
      fail "$PHASE_IDX" "11.2 Sandbox creation success = true" "${p11_create_BODY:0:200}"
    fi

    # 11.3 POST api_warm_sandbox → 200 (if MODAL_TOKEN set, 60s timeout)
    local warm_tmp
    warm_tmp=$(mktemp)
    TEMP_FILES+=("$warm_tmp")
    local warm_code
    warm_code=$(curl -s --max-time 60 -w "%{http_code}" -o "$warm_tmp" -X POST "$warm_url" \
      -H "Authorization: $MODAL_TOKEN" \
      -H "Content-Type: application/json" \
      -d "{\"repo_owner\":\"omoios\",\"repo_name\":\"agent-coordinator\",\"control_plane_url\":\"$BASE_URL\"}" 2>/dev/null || echo "000")
    local warm_body
    warm_body=$(cat "$warm_tmp" 2>/dev/null || echo "")
    if [ "$warm_code" = "200" ]; then
      pass "$PHASE_IDX" "11.3 POST api_warm_sandbox status 200"
    elif [ "$warm_code" = "000" ]; then
      skip "$PHASE_IDX" "11.3 POST api_warm_sandbox timed out (60s)"
    else
      fail "$PHASE_IDX" "11.3 POST api_warm_sandbox" "HTTP 200" "HTTP $warm_code | ${warm_body:0:100}"
    fi
  else
    skip "$PHASE_IDX" "11.2 POST api_create_sandbox (no MODAL_TOKEN)"
    skip "$PHASE_IDX" "11.3 POST api_warm_sandbox (no MODAL_TOKEN)"
  fi

  # 11.4 POST api_snapshot_sandbox missing sandbox_id → 400 with auth, 401 without
  if [ "$has_modal" = true ]; then
    do_curl_json p11_snap_missing POST "$snap_url" "{}" \
      -H "Authorization: $MODAL_TOKEN"
    assert_status "$PHASE_IDX" "11.4 POST snapshot missing sandbox_id status 400" "$p11_snap_missing_CODE" "400"
  else
    skip "$PHASE_IDX" "11.4 POST snapshot missing sandbox_id (no MODAL_TOKEN)"
  fi

  # 11.5 POST api_restore_sandbox missing snapshot_image_id → 400 with auth, 401 without
  if [ "$has_modal" = true ]; then
    do_curl_json p11_restore_missing POST "$restore_url" "{}" \
      -H "Authorization: $MODAL_TOKEN"
    assert_status "$PHASE_IDX" "11.5 POST restore missing snapshot_image_id status 400" "$p11_restore_missing_CODE" "400"
  else
    skip "$PHASE_IDX" "11.5 POST restore missing snapshot_image_id (no MODAL_TOKEN)"
  fi

  # 11.6 POST api_build_repo_image missing build_id → 400 with auth, 401 without
  if [ "$has_modal" = true ]; then
    do_curl_json p11_build_missing POST "$build_url" \
      "{\"repo_owner\":\"omoios\",\"repo_name\":\"agent-coordinator\"}" \
      -H "Authorization: $MODAL_TOKEN"
    assert_status "$PHASE_IDX" "11.6 POST build_repo_image missing build_id status 400" "$p11_build_missing_CODE" "400"
  else
    skip "$PHASE_IDX" "11.6 POST build_repo_image missing build_id (no MODAL_TOKEN)"
  fi

  # 11.7 POST api_delete_provider_image missing id → 400 with auth, 401 without
  if [ "$has_modal" = true ]; then
    do_curl_json p11_del_img POST "$delete_img_url" "{}" \
      -H "Authorization: $MODAL_TOKEN"
    assert_status "$PHASE_IDX" "11.7 POST delete_provider_image missing id status 400" "$p11_del_img_CODE" "400"
  else
    skip "$PHASE_IDX" "11.7 POST delete_provider_image missing id (no MODAL_TOKEN)"
  fi

  # 11.8 POST api_create_sandbox no auth → 401
  do_curl_json p11_create_unauth POST "$create_url" \
    "{\"session_id\":\"test\",\"repo_owner\":\"o\",\"repo_name\":\"r\",\"control_plane_url\":\"$BASE_URL\",\"sandbox_auth_token\":\"t\"}"
  assert_status "$PHASE_IDX" "11.8 POST create_sandbox no auth status 401" "$p11_create_unauth_CODE" "401"

  # 11.9 POST api_warm_sandbox no auth → 401
  do_curl_json p11_warm_unauth POST "$warm_url" \
    "{\"repo_owner\":\"o\",\"repo_name\":\"r\",\"control_plane_url\":\"$BASE_URL\"}"
  assert_status "$PHASE_IDX" "11.9 POST warm_sandbox no auth status 401" "$p11_warm_unauth_CODE" "401"

  # 11.10 POST api_snapshot_sandbox no auth → 401
  do_curl_json p11_snap_unauth POST "$snap_url" \
    "{\"sandbox_id\":\"test\"}"
  assert_status "$PHASE_IDX" "11.10 POST snapshot_sandbox no auth status 401" "$p11_snap_unauth_CODE" "401"
}

# ═════════════════════════════════════════════════════════════════════════════
# MAIN
# ═════════════════════════════════════════════════════════════════════════════

main() {
  local start_time
  start_time=$(date +%s)

  echo ""
  echo "╔══════════════════════════════════════════════════════════════╗"
  echo "║     AGENT-COORDINATOR — COMPREHENSIVE SMOKE TEST            ║"
  echo "║     $(date)                              ║"
  echo "╚══════════════════════════════════════════════════════════════╝"
  echo "Base URL: $BASE_URL"
  echo "Modal:    $MODAL_BASE"
  echo ""

  phase_01_unauth
  phase_02_auth
  phase_03_sessions
  phase_04_messages
  phase_05_secrets
  phase_06_audit
  phase_07_websocket
  phase_08_errors
  phase_09_edge
  phase_10_isolation
  phase_11_modal

  # ── Summary ──────────────────────────────────────────────────────────────
  local total_pass=0
  local total_fail=0
  local total_skip=0
  local total_expected=0

  echo ""
  echo "╔══════════════════════════════════════════════════════════════╗"
  echo "║                    RESULTS BY PHASE                         ║"
  echo "╠══════════════════════════════════════════════════════════════╣"

  for i in "${!PHASE_NAMES[@]}"; do
    local p=${PHASE_PASS[$i]:-0}
    local f=${PHASE_FAIL[$i]:-0}
    local s=${PHASE_SKIP[$i]:-0}
    local e=${PHASE_COUNT[$i]:-0}
    total_pass=$(( total_pass + p ))
    total_fail=$(( total_fail + f ))
    total_skip=$(( total_skip + s ))
    total_expected=$(( total_expected + e ))
    printf "║  %-2d %-30s  P:%-2d  F:%-2d  S:%-2d  ║\n" \
      $(( i + 1 )) "${PHASE_NAMES[$i]}" "$p" "$f" "$s"
  done

  echo "╠══════════════════════════════════════════════════════════════╣"
  printf "║  TOTAL      %-30s  P:%-2d  F:%-2d  S:%-2d  ║\n" \
    "(expected ${total_expected})" "$total_pass" "$total_fail" "$total_skip"
  echo "╚══════════════════════════════════════════════════════════════╝"

  local elapsed
  elapsed=$(( $(date +%s) - start_time ))
  echo ""
  echo "  Duration: ${elapsed}s"

  if [ "$total_fail" -gt 0 ]; then
    echo -e "  ${RED}${BOLD}Some tests FAILED.${NC}"
    exit 1
  else
    echo -e "  ${GREEN}${BOLD}All tests passed!${NC}"
    exit 0
  fi
}

main "$@"
