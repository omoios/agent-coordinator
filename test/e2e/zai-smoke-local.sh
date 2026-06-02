#!/usr/bin/env bash
set -euo pipefail

# ── Local zai-coding-plan/glm-5.1 end-to-end smoke ───────────────────────────
# Drives the multi-tenant pipeline:
#   health -> mint test session -> store ZAI_API_KEY (AES-GCM encrypt path)
#   -> create session bound to the model -> spawn -> send prompt -> poll reply.
#
# Usage:
#   npm run dev                       # in another terminal (worker on :8787)
#   export ZAI_API_KEY="<your real key>"
#   bash test/e2e/zai-smoke-local.sh
#
# Env overrides:
#   CONTROL_PLANE_URL  default http://localhost:8787
#   REPO_OWNER/REPO_NAME  default omoios/agent-coordinator
#   MODEL              default zai-coding-plan/glm-5.1
#   PROMPT             default "Name three primary colors, comma-separated."
#   POLL_SECONDS       default 60
#
# TWO PREREQUISITES for local:
#   1. ALLOW_LOCAL_ORIGIN=1 must be in .dev.vars, or /api/inject-test-session 404s
#      (it is hard-gated off in production by design).
#   2. A Modal-cloud sandbox dials back to CONTROL_PLANE_URL over WSS and CANNOT
#      reach http://localhost. Against localhost this proves the control-plane
#      pipeline (secret encrypt/store, session, spawn trigger); the model
#      round-trip will time out. For the FULL round-trip, set CONTROL_PLANE_URL
#      to a deployed or tunneled URL the Modal sandbox can reach.
# ─────────────────────────────────────────────────────────────────────────────

CONTROL_PLANE_URL="${CONTROL_PLANE_URL:-http://localhost:8787}"
REPO_OWNER="${REPO_OWNER:-omoios}"
REPO_NAME="${REPO_NAME:-agent-coordinator}"
MODEL="${MODEL:-zai-coding-plan/glm-5.1}"
PROMPT="${PROMPT:-Name three primary colors, comma-separated.}"
POLL_SECONDS="${POLL_SECONDS:-60}"

ok()   { echo "  ✅ $1"; }
fail() { echo "  ❌ $1"; exit 1; }
jget() { python3 -c "import sys,json; print(json.load(sys.stdin)$1)" 2>/dev/null || true; }

[ -n "${ZAI_API_KEY:-}" ] || fail "Set ZAI_API_KEY first: export ZAI_API_KEY=..."

echo "▶ control plane: $CONTROL_PLANE_URL"
echo "▶ model:         $MODEL"
echo ""

# 1. health
if curl -s --max-time 5 "$CONTROL_PLANE_URL/health" | grep -q '"status":"ok"'; then
  ok "health"
else
  fail "health check failed — is 'npm run dev' running on $CONTROL_PLANE_URL?"
fi

# 2. mint a test session (requires ALLOW_LOCAL_ORIGIN=1 in .dev.vars)
INJECT=$(curl -s --max-time 10 -X POST "$CONTROL_PLANE_URL/api/inject-test-session")
TOKEN=$(echo "$INJECT" | jget "['token']")
USER_ID=$(echo "$INJECT" | jget "['userId']")
[ -n "$TOKEN" ] || fail "inject-test-session returned no token (set ALLOW_LOCAL_ORIGIN=1 in .dev.vars). Resp: $INJECT"
AUTH="Authorization: Bearer $TOKEN"
ok "minted session (user $USER_ID)"

# 3. store ZAI_API_KEY (exercises the per-org AES-GCM encrypt path)
CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 -X PUT \
  "$CONTROL_PLANE_URL/api/secrets/ZAI_API_KEY" -H "$AUTH" -H 'Content-Type: application/json' \
  -d "{\"value\":\"$ZAI_API_KEY\"}")
[ "$CODE" = "200" ] || fail "store ZAI_API_KEY -> HTTP $CODE"
ok "stored ZAI_API_KEY (encrypted at rest)"
if curl -s --max-time 10 "$CONTROL_PLANE_URL/api/secrets" -H "$AUTH" | grep -q "ZAI_API_KEY"; then
  ok "ZAI_API_KEY present in list (key name only, no value)"
else
  fail "ZAI_API_KEY not found in /api/secrets list"
fi

# 4. create a session bound to the zai model
SESS=$(curl -s --max-time 10 -X POST "$CONTROL_PLANE_URL/api/sessions" -H "$AUTH" \
  -H 'Content-Type: application/json' \
  -d "{\"title\":\"zai smoke\",\"repo_owner\":\"$REPO_OWNER\",\"repo_name\":\"$REPO_NAME\",\"base_branch\":\"main\",\"model\":\"$MODEL\"}")
SESSION_ID=$(echo "$SESS" | jget "['id']")
[ -n "$SESSION_ID" ] || fail "session create failed: $SESS"
ok "created session $SESSION_ID"

# 5. spawn the sandbox (fire-and-forget; returns status: spawning)
START=$(curl -s --max-time 30 -X POST "$CONTROL_PLANE_URL/api/sessions/$SESSION_ID/start" -H "$AUTH")
echo "     start -> $START"
ok "spawn triggered"

case "$CONTROL_PLANE_URL" in
  http://localhost*|http://127.0.0.1*)
    echo ""
    echo "  ⚠  CONTROL_PLANE_URL is local: the Modal sandbox cannot dial back to localhost,"
    echo "     so the round-trip below will likely time out. Everything above (the"
    echo "     control-plane multi-tenant pipeline) has PASSED. Point CONTROL_PLANE_URL at"
    echo "     a deployed/tunneled URL for the full model round-trip."
    ;;
esac

# 6. send a prompt
MSG=$(curl -s --max-time 10 -X POST "$CONTROL_PLANE_URL/api/sessions/$SESSION_ID/messages" -H "$AUTH" \
  -H 'Content-Type: application/json' \
  -d "{\"author_id\":\"$USER_ID\",\"content\":\"$PROMPT\"}")
MSG_ID=$(echo "$MSG" | jget "['id']")
[ -n "$MSG_ID" ] || fail "message create failed: $MSG"
ok "sent prompt (message $MSG_ID)"

# 7. poll for the model's reply
echo ""
echo "▶ polling up to ${POLL_SECONDS}s for the reply..."
DEADLINE=$((SECONDS + POLL_SECONDS))
REPLY=""
while [ "$SECONDS" -lt "$DEADLINE" ]; do
  EVENTS=$(curl -s --max-time 10 "$CONTROL_PLANE_URL/api/sessions/$SESSION_ID/messages/$MSG_ID/events" -H "$AUTH")
  REPLY=$(echo "$EVENTS" | python3 -c "
import sys, json
try:
    evs = json.load(sys.stdin)
except Exception:
    evs = []
if not isinstance(evs, list):
    evs = []
toks = [e.get('content', '') for e in evs if isinstance(e, dict) and e.get('type') in ('token', 'text')]
done = any(isinstance(e, dict) and e.get('type') == 'execution_complete' for e in evs)
out = ''.join(t for t in toks if isinstance(t, str)).strip()
print(out if (done and out) else '')
" 2>/dev/null || true)
  [ -n "$REPLY" ] && break
  sleep 3
done

echo ""
if [ -n "$REPLY" ]; then
  echo "═══════════════════════════════════════════════════"
  echo "  model=$MODEL"
  echo "  you   > $PROMPT"
  echo "  agent > $REPLY"
  echo "═══════════════════════════════════════════════════"
  echo "  ✅ FULL END-TO-END PASS"
  exit 0
else
  echo "  ⚠  No model reply within ${POLL_SECONDS}s."
  echo "     Against localhost this is expected (see note above): the control-plane"
  echo "     pipeline up to spawn PASSED; the round-trip needs a Modal-reachable URL."
  exit 2
fi
