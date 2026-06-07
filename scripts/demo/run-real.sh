#!/usr/bin/env bash
# Tier 3 — REAL Modal sandbox, CLI frontend. Three DISTINCT queries.
#
# Unlike tiers 1–2 this spawns real, BILLABLE Modal sandboxes. Prereqs:
#
#   1. Deploy this repo's Modal app (so the sandbox image carries trace_id /
#      service=sandbox / the X-Trace-ID handshake — the deployed open-inspect app
#      predates these). First build is ~10 min and billable:
#        (cd packages/modal-infra && modal deploy deploy.py)
#      Reuses existing secrets: internal-api, github-app, llm-api-keys.
#
#   2. Point THIS worker at real Modal in .dev.vars (replace the tier-1/2 mock
#      values), then restart `npm run dev`:
#        MODAL_API_URL=https://<workspace>--open-inspect      # e.g. kivo360--open-inspect
#        MODAL_API_SECRET=<value of the internal-api secret's MODAL_API_SECRET key>
#        CONTROL_PLANE_URL=https://<your-tunnel-or-deployed-worker>   # the sandbox must reach back
#      NOTE: the sandbox dials CONTROL_PLANE_URL over WSS — localhost won't work
#      from Modal. Use a tunnel (cloudflared) or the deployed worker.
#
#   3. Sandbox LLM uses provider=anthropic + llm-api-keys ANTHROPIC_API_KEY, so
#      set AC_MODEL to an Anthropic model below.
#
# Watch logs:
#   control plane: npm run logs -- --trace <id>   (needs CLOUDFLARE_API_TOKEN+ACCOUNT_ID)
#   data plane:    modal app logs open-inspect     (filter by trace_id / sandbox_id)
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
BASE="${AC_URL:-http://localhost:8787}"
MODEL="${AC_MODEL:-anthropic/claude-haiku-4-5}"
OUT="$ROOT/dogfood-output/demo-real"; mkdir -p "$OUT"

echo "▶ worker check ($BASE)"; curl -sf "$BASE/health" >/dev/null || { echo "✗ start the worker (wired to real Modal)"; exit 1; }
KEY="$(AC_URL="$BASE" node "$ROOT/scripts/demo/bootstrap.mjs" 2>/dev/null)"
echo "▶ api key ready (len ${#KEY}); model=$MODEL"

# Three DISTINCT queries (different from tiers 1 and 2).
Q1="Name three primary colors, comma-separated."
Q2="In one line, what does the acronym HMAC stand for?"
Q3="Reverse the word 'sandbox' and reply with only the result."

i=0
for Q in "$Q1" "$Q2" "$Q3"; do
  i=$((i+1))
  echo; echo "════════ query $i: $Q ════════"
  AC_URL="$BASE" AC_API_KEY="$KEY" AC_MODEL="$MODEL" AC_REPO="octocat/Hello-World" AC_BRANCH="master" \
    timeout 300 node "$ROOT/packages/cli/dist/index.js" ask "$Q" > "$OUT/q${i}.out" 2>&1
  echo "── response (q$i) ──"; sed -E 's/\x1b\[[0-9;]*m//g' "$OUT/q${i}.out" | grep -vE '^\s*$' | tail -10
  echo "   (data-plane logs: modal app logs open-inspect | grep <trace_id|sandbox_id>)"
done
echo; echo "▶ outputs under $OUT/"
