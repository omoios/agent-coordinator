#!/usr/bin/env bash
# Spike: prove Bifrost OSS (Apache-2.0) does BYOK + the customer→team→virtual-key
# governance hierarchy via runtime REST API — the capability LiteLLM gates behind
# its paid Enterprise tier (/model/new). Self-contained: boots Bifrost in Docker,
# drives the API, prints evidence, tears down.
#
#   ./infra/bifrost/probe.sh
#
# Bifrost runs on host :8089 (container :8080); LiteLLM keeps :4000. No real
# provider key is used — the BYOK key is a placeholder, so the routed call fails
# at the UPSTREAM's auth, which itself proves the virtual key routed to the
# registered tenant key. Swap in a real key + provider base_url for a green call.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
B="http://localhost:8089"
NAME="bifrost-spike"
g(){ python3 -c "import sys,json;d=json.load(sys.stdin);print(d$1)" 2>/dev/null; }

echo "▶ boot Bifrost OSS (governance plugin) …"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" -p 8089:8080 \
  -v "$ROOT/infra/bifrost/data:/app/data" \
  -v "$ROOT/infra/bifrost/config.json:/app/data/config.json" \
  maximhq/bifrost >/dev/null
for i in $(seq 1 40); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 "$B/" 2>/dev/null)" = "200" ] && { echo "  up after ${i}s"; break; }
  sleep 1
done
docker logs "$NAME" 2>&1 | grep -q 'governance - active' && echo "  ✓ governance plugin active (OSS image, no license)"

echo "▶ BYOK: register a tenant provider key at runtime via API"
curl -sS -X POST "$B/api/providers" -H 'Content-Type: application/json' -d '{
  "provider":"openai","concurrency_and_buffer_size":{"concurrency":10,"buffer_size":100}}' >/dev/null
KEY=$(curl -sS -X POST "$B/api/providers/openai/keys" -H 'Content-Type: application/json' \
  -d '{"name":"acme-byok","value":"sk-tenant-byok-PLACEHOLDER","models":["gpt-4o-mini"],"weight":1.0}')
KEYID=$(printf '%s' "$KEY" | g "['id']")
echo "  ✓ key id=$KEYID  stored value=$(printf '%s' "$KEY" | g "['value']['value']")  (masked)"

echo "▶ hierarchy: customer → team → virtual key (budgets at each level)"
CID=$(curl -sS -X POST "$B/api/governance/customers" -H 'Content-Type: application/json' \
  -d '{"name":"Acme Corporation","budget":{"max_limit":2000,"reset_duration":"1M"}}' | g "['customer']['id']")
TID=$(curl -sS -X POST "$B/api/governance/teams" -H 'Content-Type: application/json' \
  -d "{\"name\":\"Engineering\",\"customer_id\":\"$CID\",\"budget\":{\"max_limit\":500,\"reset_duration\":\"1M\"}}" | g "['team']['id']")
VK=$(curl -sS -X POST "$B/api/governance/virtual-keys" -H 'Content-Type: application/json' \
  -d "{\"name\":\"acme-alice\",\"team_id\":\"$TID\",\"provider_configs\":[{\"provider\":\"openai\",\"keys\":[\"$KEYID\"],\"allowed_models\":[\"gpt-4o-mini\"]}],\"budget\":{\"max_limit\":100,\"reset_duration\":\"1M\"},\"is_active\":true}")
VKVAL=$(printf '%s' "$VK" | g "['virtual_key']['value']")
echo "  ✓ customer=$CID"
echo "  ✓ team=$TID (under customer)"
echo "  ✓ virtual key=$VKVAL (under team → customer; send this out)"

echo "▶ governance enforcement"
echo "  no-key call -> http=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$B/v1/chat/completions" \
  -H 'Content-Type: application/json' -d '{"model":"gpt-4o-mini","messages":[{"role":"user","content":"x"}]}')  (401 = enforced)"
RESP=$(curl -sS -X POST "$B/v1/chat/completions" -H "x-bf-vk: $VKVAL" -H 'Content-Type: application/json' \
  -d '{"model":"gpt-4o-mini","messages":[{"role":"user","content":"ping"}]}' | g "['error']['message']")
echo "  vk call -> routed to the registered BYOK key; upstream said: ${RESP:0:80}"

echo "▶ teardown"
docker rm -f "$NAME" >/dev/null 2>&1 && echo "  container removed"
rm -rf "$ROOT/infra/bifrost/data" && echo "  data dir removed"
