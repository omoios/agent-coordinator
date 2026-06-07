#!/usr/bin/env bash
# Tier 2 — local REAL agent (Z.ai Coding Plan via OpenCode), CLI frontend.
# Runs three DISTINCT queries, each its own session/trace, and saves per-query
# output so you can see different logs + responses for each.
#
# Prereqs: `npm run dev` running on :8787 with the .dev.vars from docs/demo.md;
# OpenCode authed for Z.ai (`opencode auth list`); CLI built (packages/cli/dist).
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BASE="${AC_URL:-http://localhost:8787}"
MOCK_PORT="${MOCK_MODAL_PORT:-8790}"
OUT="$ROOT/dogfood-output/demo-local"
mkdir -p "$OUT"

# Model tag from .env (OPENCODE_MODEL_TAG=zai-coding-plan/glm-5.1)
[ -f "$ROOT/.env" ] && set -a && . "$ROOT/.env" && set +a
MODEL="${OPENCODE_MODEL_TAG:-zai-coding-plan/glm-5.1}"

echo "▶ worker check ($BASE)"; curl -sf "$BASE/health" >/dev/null || { echo "✗ run 'npm run dev' first"; exit 1; }

echo "▶ starting local-modal (OpenCode + real bridge) on :$MOCK_PORT"
AC_ROOT="$ROOT" MOCK_MODAL_PORT="$MOCK_PORT" node "$ROOT/scripts/demo/local-modal.mjs" > "$OUT/data-plane.log" 2>&1 &
DP_PID=$!
trap 'kill "$DP_PID" 2>/dev/null || true' EXIT

echo "▶ waiting for OpenCode (:${OPENCODE_PORT:-4096}) ..."
for i in $(seq 1 40); do curl -s "http://127.0.0.1:${OPENCODE_PORT:-4096}/" >/dev/null 2>&1 && break; sleep 1; done

KEY="$(AC_URL="$BASE" node "$ROOT/scripts/demo/bootstrap.mjs" 2>/dev/null)"
echo "▶ api key ready (len ${#KEY}); model=$MODEL"

# Three DISTINCT queries.
Q1="In one sentence, what is a Cloudflare Durable Object?"
Q2="Write a two-line haiku about distributed tracing."
Q3="What is 17 multiplied by 23? Reply with only the number."

i=0
for Q in "$Q1" "$Q2" "$Q3"; do
  i=$((i+1))
  echo
  echo "════════ query $i: $Q ════════"
  AC_URL="$BASE" AC_API_KEY="$KEY" AC_MODEL="$MODEL" AC_REPO="octocat/Hello-World" AC_BRANCH="master" \
    timeout 180 node "$ROOT/packages/cli/dist/index.js" ask "$Q" > "$OUT/q${i}.out" 2>&1
  echo "── response (q$i) ──"
  sed -E 's/\x1b\[[0-9;]*m//g' "$OUT/q${i}.out" | grep -vE '^\s*$' | tail -12
done

echo
echo "▶ per-query outputs saved under $OUT/  (q1.out q2.out q3.out, data-plane.log)"
