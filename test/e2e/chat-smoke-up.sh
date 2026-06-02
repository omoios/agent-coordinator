#!/usr/bin/env bash
# ── Bring up the full stack for the @agent-coordinator/chat real-mode smoke ──
#
# Boots (and LEAVES RUNNING) everything needed to drive the chat web page in
# `real` mode against a live control plane + secret-aware local data plane:
#
#   browser → chat dev server (Vite :5174, VITE_CHAT_MODE=real)
#        └ @agent-coordinator/sdk → worker (wrangler dev) ─WS→ SessionDO
#             └ /api_create_sandbox → local data plane
#                  └ isolated HOME + write-auth(ZAI_CODING_PLAN) + opencode + bridge
#                       └ zai-coding-plan/glm-5.1 ── streams back ──→ browser
#
# Same credential path the CLI smoke proved; this exercises the BROWSER surface
# (CORS preflight + browser WebSocket auth + React rendering of stream parts).
#
# Leaves servers running and writes state to STATE_DIR; tear down with
# test/e2e/chat-smoke-down.sh. Reads ZAI_CODING_PLAN from ./.env.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1
STATE="${TMPDIR:-/tmp}/ac-chat-smoke"
mkdir -p "$STATE"
DEV_VARS="$ROOT/.dev.vars"
BAK="$STATE/dev-vars.bak"
ENC_KEY="6f6e6c792d612d6c6f63616c2d6465762d656e6372797074696f6e2d6b657921"
CHAT_PORT=5174
MODEL="zai-coding-plan/glm-5.1"
REPO_OWNER="octocat"; REPO_NAME="Hello-World"; BRANCH="master"

[ -f "$ROOT/.env" ] && set -a && . "$ROOT/.env" && set +a
[ -n "${ZAI_CODING_PLAN:-}" ] || { echo "✗ ZAI_CODING_PLAN missing from .env"; exit 1; }

read -r WPORT MPORT < <(node -e 'const net=require("net");function f(){return new Promise(r=>{const s=net.createServer();s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>r(p));});});}Promise.all([f(),f()]).then(([a,b])=>console.log(a,b));')
AC_URL="http://localhost:$WPORT"
MODAL_URL="http://localhost:$MPORT"
CHAT_URL="http://localhost:$CHAT_PORT"

echo "▶ worker=$WPORT  data-plane=$MPORT  chat=$CHAT_PORT  model=$MODEL"

# free the chat port (strictPort) from any prior dev server we started
if lsof -ti tcp:$CHAT_PORT >/dev/null 2>&1; then
  lsof -ti tcp:$CHAT_PORT | xargs kill 2>/dev/null || true
  sleep 1
fi

# ── rewrite .dev.vars (localhost control plane + data plane + chat CORS) ──────
cp "$DEV_VARS" "$BAK"
DEV_VARS="$DEV_VARS" WPORT="$WPORT" MPORT="$MPORT" ENC_KEY="$ENC_KEY" CHAT_URL="$CHAT_URL" node -e '
const fs=require("fs");const p=process.env.DEV_VARS;
let lines=fs.readFileSync(p,"utf8").split(/\r?\n/);
const ov={CONTROL_PLANE_URL:`http://localhost:${process.env.WPORT}`,MODAL_API_URL:`http://localhost:${process.env.MPORT}`,MODAL_API_SECRET:"dev-mock-secret",ENCRYPTION_KEY:process.env.ENC_KEY,ALLOW_LOCAL_ORIGIN:"1",ALLOWED_ORIGINS:process.env.CHAT_URL};
const seen=new Set();
lines=lines.map(l=>{const m=l.match(/^([A-Z_][A-Z0-9_]*)=/);if(m&&ov[m[1]]!==undefined){seen.add(m[1]);return `${m[1]}=${ov[m[1]]}`;}return l;});
for(const[k,v]of Object.entries(ov))if(!seen.has(k))lines.push(`${k}=${v}`);
fs.writeFileSync(p,lines.join("\n"));
'

# ── boot worker (logs OUTSIDE the repo so wrangler does not hot-reload) ───────
"$ROOT/node_modules/.bin/wrangler" dev --port "$WPORT" --ip 127.0.0.1 > "$STATE/worker.log" 2>&1 &
echo $! > "$STATE/worker.pid"
for i in $(seq 1 90); do curl -sf "$AC_URL/health" >/dev/null 2>&1 && break; sleep 1; [ "$i" = 90 ] && { echo "✗ worker unhealthy"; exit 1; }; done
echo "  ✅ worker healthy"

# ── boot data plane ──────────────────────────────────────────────────────────
AC_ROOT="$ROOT" MOCK_MODAL_PORT="$MPORT" node "$ROOT/test/e2e/zai-cli-dataplane.mjs" > "$STATE/data-plane.log" 2>&1 &
echo $! > "$STATE/dataplane.pid"
for i in $(seq 1 30); do curl -sf "$MODAL_URL/api-health" >/dev/null 2>&1 && break; sleep 1; [ "$i" = 30 ] && { echo "✗ data plane unhealthy"; exit 1; }; done
echo "  ✅ data plane healthy"

# ── mint api key + store ZAI_CODING_PLAN for the user ────────────────────────
KEY="$(AC_URL="$AC_URL" node "$ROOT/scripts/demo/bootstrap.mjs" 2>"$STATE/bootstrap.err")"
[ -n "$KEY" ] || { echo "✗ api-key mint failed: $(cat "$STATE/bootstrap.err")"; exit 1; }
CODE=$(curl -s -o "$STATE/secret.out" -w '%{http_code}' -X PUT \
  "$AC_URL/api/secrets/ZAI_CODING_PLAN" -H "x-api-key: $KEY" -H 'Content-Type: application/json' \
  -d "{\"value\":$(node -e 'console.log(JSON.stringify(process.env.ZAI_CODING_PLAN))')}")
[ "$CODE" = "200" ] || [ "$CODE" = "204" ] || { echo "✗ store secret HTTP $CODE"; exit 1; }
echo "  ✅ minted key + stored ZAI_CODING_PLAN"

# ── boot chat dev server in REAL mode ────────────────────────────────────────
cd "$ROOT/packages/chat" || exit 1
VITE_CHAT_MODE=real \
VITE_API_KEY="$KEY" \
VITE_BASE_URL="$AC_URL" \
VITE_MODEL="$MODEL" \
VITE_REPO="$REPO_OWNER/$REPO_NAME" \
VITE_BRANCH="$BRANCH" \
  npm run dev > "$STATE/chat-dev.log" 2>&1 &
echo $! > "$STATE/chat.pid"
cd "$ROOT" || exit 1
for i in $(seq 1 60); do curl -sf "$CHAT_URL/" >/dev/null 2>&1 && break; sleep 1; [ "$i" = 60 ] && { echo "✗ chat dev unhealthy"; exit 1; }; done
echo "  ✅ chat dev server healthy (real mode)"

# ── persist state for teardown + browser driving ─────────────────────────────
cat > "$STATE/state.env" <<EOF
AC_URL=$AC_URL
MODAL_URL=$MODAL_URL
CHAT_URL=$CHAT_URL
WPORT=$WPORT
MPORT=$MPORT
KEY=$KEY
MODEL=$MODEL
EOF

echo
echo "════════════════════════════════════════════════════════════"
echo "✅ STACK UP — chat real mode at $CHAT_URL"
echo "   state: $STATE/state.env   logs: $STATE/{worker,data-plane,chat-dev}.log"
echo "   teardown: bash test/e2e/chat-smoke-down.sh"
