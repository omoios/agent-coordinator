#!/usr/bin/env bash
# ── Full background-agent architecture smoke, driven by the CLI ──────────────
#
# Proves the entire path end-to-end on localhost:
#
#   agentctl (CLI) ─SDK→ worker (wrangler dev) ─WS→ SessionDO
#        └─ /api_create_sandbox → local data plane (test/e2e/zai-cli-dataplane.mjs)
#             └─ isolated $HOME + write-auth(tenant secret) + opencode + REAL bridge
#                  └─ zai-coding-plan/glm-5.1  ── streams tokens + tool calls back ──┐
#   agentctl  ◀──────────────────────────────────────────────────────────────────┘
#
# What it verifies:
#   1. ZAI_CODING_PLAN can be SET for a user via the secrets API (AES-GCM at rest)
#   2. the secret is decrypted + injected into a sandbox spawned ON BEHALF OF the
#      user, and is the ONLY credential the sandbox can use (isolated HOME)
#   3. a glm-5.1 response STREAMS back through the CLI
#   4. a TOOL CALL executes in the sandbox and its output RETURNS through the SDK
#      the CLI is built on, and renders as a tool card in the CLI
#
# Prereqs (already present on this machine): node, opencode (authed is NOT
# required — the tenant secret drives auth), uv, git. The ZAI_CODING_PLAN value
# is read from ./.env.
#
# Usage:  bash test/e2e/zai-cli-smoke.sh
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT" || exit 1
# IMPORTANT: keep all run artifacts OUTSIDE the repo. `wrangler dev` watches the
# project tree and hot-reloads on any file change there — writing logs into the
# repo creates a reload loop that drops the sandbox WS (close 1006) mid-stream.
REPO_OUT="$ROOT/dogfood-output/zai-cli-smoke"
OUT="$(mktemp -d "${TMPDIR:-/tmp}/zai-cli-smoke-XXXX")"
mkdir -p "$OUT" "$REPO_OUT"
CLI="$ROOT/packages/cli/dist/index.js"
DEV_VARS="$ROOT/.dev.vars"
BAK="$ROOT/.dev.vars.smoke-bak"
# Fixed dev encryption key (64 hex = 32 bytes). Local-only; never used in prod.
ENC_KEY="6f6e6c792d612d6c6f63616c2d6465762d656e6372797074696f6e2d6b657921"

MODEL="zai-coding-plan/glm-5.1"
REPO_OWNER="octocat"; REPO_NAME="Hello-World"; BRANCH="master"

pass() { echo "  ✅ $1"; }
fail() { echo "  ❌ $1"; FAILED=1; }
FAILED=0
strip_ansi() { sed -E $'s/\x1b\\[[0-9;]*[mGKHF]//g'; }

# ── load tenant credential from .env ─────────────────────────────────────────
[ -f "$ROOT/.env" ] && set -a && . "$ROOT/.env" && set +a
[ -n "${ZAI_CODING_PLAN:-}" ] || { echo "✗ ZAI_CODING_PLAN missing from .env"; exit 1; }
[ -f "$CLI" ] || { echo "✗ CLI not built ($CLI). Run: (cd packages/cli && npm run build)"; exit 1; }

# ── pick free ports ──────────────────────────────────────────────────────────
read -r WPORT MPORT < <(node -e 'const net=require("net");function f(){return new Promise(r=>{const s=net.createServer();s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>r(p));});});}Promise.all([f(),f()]).then(([a,b])=>console.log(a,b));')
AC_URL="http://localhost:$WPORT"
MODAL_URL="http://localhost:$MPORT"
echo "▶ worker port=$WPORT   data-plane port=$MPORT   model=$MODEL"

# ── non-destructively rewrite .dev.vars for the smoke ────────────────────────
cp "$DEV_VARS" "$BAK"
DEV_VARS="$DEV_VARS" WPORT="$WPORT" MPORT="$MPORT" ENC_KEY="$ENC_KEY" node -e '
const fs=require("fs");const p=process.env.DEV_VARS||".dev.vars";
let lines=fs.readFileSync(p,"utf8").split(/\r?\n/);
const ov={CONTROL_PLANE_URL:`http://localhost:${process.env.WPORT}`,MODAL_API_URL:`http://localhost:${process.env.MPORT}`,MODAL_API_SECRET:"dev-mock-secret",ENCRYPTION_KEY:process.env.ENC_KEY,ALLOW_LOCAL_ORIGIN:"1"};
const seen=new Set();
lines=lines.map(l=>{const m=l.match(/^([A-Z_][A-Z0-9_]*)=/);if(m&&ov[m[1]]!==undefined){seen.add(m[1]);return `${m[1]}=${ov[m[1]]}`;}return l;});
for(const[k,v]of Object.entries(ov))if(!seen.has(k))lines.push(`${k}=${v}`);
fs.writeFileSync(p,lines.filter((l,i,a)=>!(l===""&&a[i-1]===""))?.join("\n"));
'

PIDS=()
cleanup() {
  echo "▶ cleanup"
  for pid in "${PIDS[@]:-}"; do kill "$pid" 2>/dev/null || true; done
  [ -f "$BAK" ] && mv -f "$BAK" "$DEV_VARS"
  # best-effort: reap any leftover opencode/bridge children
  pkill -f "agent_coordinator_sandbox_runtime.bridge" 2>/dev/null || true
  # Copy run artifacts into the repo for inspection (safe now that wrangler is
  # down — copying here can no longer trigger a reload loop).
  cp -f "$OUT"/*.log "$OUT"/*.out "$REPO_OUT"/ 2>/dev/null || true
}
trap cleanup EXIT INT TERM

# ── boot worker (wrangler dev) ───────────────────────────────────────────────
echo "▶ starting worker (wrangler dev) ..."
"$ROOT/node_modules/.bin/wrangler" dev --port "$WPORT" --ip 127.0.0.1 > "$OUT/worker.log" 2>&1 &
PIDS+=($!)
for i in $(seq 1 90); do
  curl -sf "$AC_URL/health" >/dev/null 2>&1 && break
  sleep 1
  [ "$i" = 90 ] && { echo "✗ worker never became healthy; see $OUT/worker.log"; exit 1; }
done
pass "worker healthy ($AC_URL)"

# ── boot secret-aware data plane ─────────────────────────────────────────────
echo "▶ starting data plane ..."
AC_ROOT="$ROOT" MOCK_MODAL_PORT="$MPORT" node "$ROOT/test/e2e/zai-cli-dataplane.mjs" > "$OUT/data-plane.log" 2>&1 &
PIDS+=($!)
for i in $(seq 1 30); do
  curl -sf "$MODAL_URL/api-health" >/dev/null 2>&1 && break
  sleep 1
  [ "$i" = 30 ] && { echo "✗ data plane never healthy; see $OUT/data-plane.log"; exit 1; }
done
pass "data plane healthy ($MODAL_URL)"

# ── mint an api key for a fresh test principal (user + org) ──────────────────
KEY="$(AC_URL="$AC_URL" node "$ROOT/scripts/demo/bootstrap.mjs" 2>"$OUT/bootstrap.err")"
[ -n "$KEY" ] || { echo "✗ api-key mint failed: $(cat "$OUT/bootstrap.err")"; exit 1; }
pass "minted api key (len ${#KEY})"

# ── set the ZAI_CODING_PLAN secret for the user (AES-GCM encrypt path) ────────
CODE=$(curl -s -o "$OUT/secret.out" -w '%{http_code}' -X PUT \
  "$AC_URL/api/secrets/ZAI_CODING_PLAN" -H "x-api-key: $KEY" \
  -H 'Content-Type: application/json' -d "{\"value\":$(node -e 'console.log(JSON.stringify(process.env.ZAI_CODING_PLAN))')}")
[ "$CODE" = "200" ] || [ "$CODE" = "204" ] || { fail "store ZAI_CODING_PLAN -> HTTP $CODE ($(cat "$OUT/secret.out"))"; }
[ "$FAILED" = 0 ] && pass "stored ZAI_CODING_PLAN (encrypted at rest)"
if curl -s "$AC_URL/api/secrets" -H "x-api-key: $KEY" | grep -q "ZAI_CODING_PLAN"; then pass "secret listed for user"; else fail "secret not listed"; fi

# ── create a session bound to glm-5.1, then spawn the sandbox ────────────────
SESS=$(curl -s -X POST "$AC_URL/api/sessions" -H "x-api-key: $KEY" \
  -H 'Content-Type: application/json' \
  -d "{\"title\":\"zai cli smoke\",\"repo_owner\":\"$REPO_OWNER\",\"repo_name\":\"$REPO_NAME\",\"base_branch\":\"$BRANCH\",\"model\":\"$MODEL\"}")
SID=$(node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).id||"")}catch{console.log("")}})' <<<"$SESS")
[ -n "$SID" ] || { echo "✗ session create failed: $SESS"; exit 1; }
pass "created session $SID (model=$MODEL)"

curl -s -X POST "$AC_URL/api/sessions/$SID/start" -H "x-api-key: $KEY" >/dev/null
pass "spawn triggered → data plane builds sandbox on behalf of user"
echo "▶ waiting for sandbox/bridge to connect ..."
sleep 8

export AC_URL AC_MODEL="$MODEL" AC_REPO="$REPO_OWNER/$REPO_NAME" AC_BRANCH="$BRANCH" AC_API_KEY="$KEY"

# ── CHECK 1: streamed response via the CLI ───────────────────────────────────
echo; echo "════════ CHECK 1 — streamed response (CLI ask) ════════"
timeout 180 node "$CLI" ask -s "$SID" "Reply with exactly one word: pong" > "$OUT/check1.out" 2>&1
C1=$(strip_ansi < "$OUT/check1.out")
echo "$C1" | grep -viE '^\s*$' | tail -8
ERRMARK='BridgeError|did not respond|Reloading local server|Node\.js v|at async |execution failed'
if echo "$C1" | grep -q 'agent ▸' && echo "$C1" | grep -qiE 'pong' && ! echo "$C1" | grep -qE "$ERRMARK"; then pass "CHECK 1 — glm-5.1 streamed a reply through the CLI"; else fail "CHECK 1 — no clean streamed reply (see $REPO_OUT/check1.out)"; fi

# ── CHECK 2: tool call returns (authoritative, via the SDK the CLI rides on) ─
echo; echo "════════ CHECK 2 — tool call returns (SDK stream) ════════"
NONCE="SMOKE_$RANDOM$RANDOM"
export AC_ROOT="$ROOT" AC_SESSION_ID="$SID" NONCE="$NONCE"
export PROMPT="Use the bash tool to run exactly this command: echo $NONCE — then reply with only what the command printed."
timeout 180 node "$ROOT/test/e2e/zai-cli-verify-tool.mjs" > "$OUT/check2.out" 2>&1
RC2=$?
cat "$OUT/check2.out"
if [ "$RC2" = 0 ]; then pass "CHECK 2 — tool executed in sandbox and its output ($NONCE) returned"; else fail "CHECK 2 — tool call did not return output (rc=$RC2)"; fi

# ── CHECK 3: tool call renders in the CLI ────────────────────────────────────
echo; echo "════════ CHECK 3 — tool card in the CLI ════════"
NONCE3="CARD_$RANDOM$RANDOM"
timeout 180 node "$CLI" ask -s "$SID" \
  "Use the bash tool to run exactly: echo $NONCE3 ; then tell me what it printed." > "$OUT/check3.out" 2>&1
C3=$(strip_ansi < "$OUT/check3.out")
echo "$C3" | grep -viE '^\s*$' | tail -10
if echo "$C3" | grep -q '🔧' && ! echo "$C3" | grep -qE "$ERRMARK"; then pass "CHECK 3 — CLI rendered a tool card"; else fail "CHECK 3 — no tool card in CLI output (see $REPO_OUT/check3.out)"; fi

echo
echo "════════════════════════════════════════════════════════════"
if [ "$FAILED" = 0 ]; then
  echo "✅ ALL CHECKS PASSED — full architecture works via the CLI with zai-coding-plan/glm-5.1"
  echo "   outputs + logs under $REPO_OUT/"
  exit 0
else
  echo "❌ SMOKE FAILED — inspect $REPO_OUT/{worker.log,data-plane.log,check*.out}"
  exit 1
fi
