#!/usr/bin/env bash
# Regression / smoke harness for the local LiteLLM proxy.
#
# Mirrors the real spawn path: mint a short-lived VIRTUAL key scoped to the
# model (never call the proxy with the master key from "app" code), then send a
# chat completion as the app would. Prints which model actually served the
# request (adaptive routes report it in x-litellm-* headers).
#
#   ./infra/litellm/smoke.sh                 # default: dev-mock (no provider spend)
#   ./infra/litellm/smoke.sh glm-5.1         # real Z.ai route (incurs spend)
#   ./infra/litellm/smoke.sh dev-mock "say hi"
#
# Env overrides: LITELLM_BASE_URL, LITELLM_MASTER_KEY. The master key defaults to
# infra/litellm/.env (the same key the container boots with), falling back to the
# dev default sk-localdev-master.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ENV_FILE="$ROOT/infra/litellm/.env"

# Load the dev master key from .env if the caller didn't pass one.
if [ -z "${LITELLM_MASTER_KEY:-}" ] && [ -f "$ENV_FILE" ]; then
  LITELLM_MASTER_KEY="$(grep -E '^LITELLM_MASTER_KEY=' "$ENV_FILE" | head -1 | cut -d= -f2-)"
fi

BASE_URL="${LITELLM_BASE_URL:-http://localhost:4000}"
MASTER_KEY="${LITELLM_MASTER_KEY:-sk-localdev-master}"
MODEL="${1:-dev-mock}"
PROMPT="${2:-Reply with the single word: ok}"

jqget() { python3 -c "import sys,json; d=json.load(sys.stdin); print(d$1)"; }

echo "── smoke: model=$MODEL  base=$BASE_URL"

# 1. Mint a virtual key scoped to this model (max_budget caps blast radius).
mint=$(curl -sS "$BASE_URL/key/generate" \
  -H "Authorization: Bearer $MASTER_KEY" \
  -H 'Content-Type: application/json' \
  -d "{\"models\":[\"$MODEL\"],\"max_budget\":1,\"metadata\":{\"purpose\":\"local-smoke\"}}")
KEY="$(printf '%s' "$mint" | jqget "['key']" 2>/dev/null || true)"
[ -n "$KEY" ] || { echo "✗ key mint failed: $mint" >&2; exit 1; }
echo "  ✓ minted virtual key ${KEY:0:14}…"

# 2. Call the completion as the app would (virtual key, not master).
resp_headers=$(mktemp)
body=$(curl -sS -D "$resp_headers" "$BASE_URL/v1/chat/completions" \
  -H "Authorization: Bearer $KEY" \
  -H 'Content-Type: application/json' \
  -d "{\"model\":\"$MODEL\",\"messages\":[{\"role\":\"user\",\"content\":\"$PROMPT\"}],\"temperature\":0}")

content="$(printf '%s' "$body" | jqget "['choices'][0]['message']['content']" 2>/dev/null || echo '<no content>')"
served="$(grep -i '^x-litellm-model-id\|^x-litellm-adaptive-router-model' "$resp_headers" | tr -d '\r' || true)"
rm -f "$resp_headers"

echo "  ✓ response: $content"
[ -n "$served" ] && echo "  · $served"
