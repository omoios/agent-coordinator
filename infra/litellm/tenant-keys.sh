#!/usr/bin/env bash
# Prototype: the org → team → per-person virtual-key hierarchy on the LiteLLM
# gateway. Mirrors what the control plane will do from the Better-Auth identity
# model (organization → team → member/user) so each person gets their OWN
# gateway key to "send out", with spend attributable person → team → org.
#
# All three levels are open-source LiteLLM (confirmed on main-stable). The only
# Enterprise-gated piece is dynamic BYOK route registration (/model/new) — see
# PROTOTYPING.md § BYOK.
#
#   ./infra/litellm/tenant-keys.sh provision <org> <team> <person...>
#   ./infra/litellm/tenant-keys.sh cleanup <org_id> <team_id> [key...]
#
# Env: MODELS (comma list the keys may use; default dev-mock = zero spend),
#      PERSON_BUDGET (max_budget per person key; default 5).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
MK="$(grep -E '^LITELLM_MASTER_KEY=' "$ROOT/infra/litellm/.env" | head -1 | cut -d= -f2-)"
B="${LITELLM_BASE_URL:-http://localhost:4000}"
MODELS="${MODELS:-dev-mock}"
PERSON_BUDGET="${PERSON_BUDGET:-5}"

post(){ curl -sS -X POST "$B$1" -H "Authorization: Bearer $MK" -H 'Content-Type: application/json' -d "$2"; }
g(){ python3 -c "import sys,json;d=json.load(sys.stdin);print(d$1)" 2>/dev/null; }
# JSON array literal from a comma list: dev-mock,foo -> ["dev-mock","foo"]
models_json(){ python3 -c "import sys,json;print(json.dumps(sys.argv[1].split(',')))" "$MODELS"; }

provision(){
  local org_alias="$1" team_alias="$2"; shift 2
  local mj; mj="$(models_json)"

  echo "▶ org   '$org_alias'  (models=$MODELS)"
  local org; org=$(post /organization/new "{\"organization_alias\":\"$org_alias\",\"models\":$mj}")
  local org_id; org_id=$(printf '%s' "$org" | g "['organization_id']")
  [ -n "$org_id" ] || { echo "✗ org create failed: $org" >&2; exit 1; }
  echo "  org_id=$org_id"

  echo "▶ team  '$team_alias'  under org"
  local team; team=$(post /team/new "{\"team_alias\":\"$team_alias\",\"organization_id\":\"$org_id\",\"models\":$mj}")
  local team_id; team_id=$(printf '%s' "$team" | g "['team_id']")
  [ -n "$team_id" ] || { echo "✗ team create failed: $team" >&2; exit 1; }
  echo "  team_id=$team_id"

  echo "▶ per-person keys (budget=$PERSON_BUDGET each):"
  local keys=()
  for person in "$@"; do
    local k; k=$(post /key/generate \
      "{\"team_id\":\"$team_id\",\"user_id\":\"$person\",\"key_alias\":\"$org_alias-$person\",\"models\":$mj,\"max_budget\":$PERSON_BUDGET,\"metadata\":{\"org\":\"$org_alias\",\"team\":\"$team_alias\",\"person\":\"$person\"}}")
    local key; key=$(printf '%s' "$k" | g "['key']")
    [ -n "$key" ] || { echo "  ✗ $person: $k" >&2; continue; }
    keys+=("$key")
    printf '  %-22s %s\n' "$person" "$key"
  done

  echo
  echo "  These are the keys to send out (each: OPENAI_API_KEY for the gateway at $B/v1)."
  echo "  Inspect/teardown:  ./infra/litellm/tenant-keys.sh cleanup $org_id $team_id ${keys[*]:-}"
}

cleanup(){
  local org_id="$1" team_id="$2"; shift 2 || true
  [ "$#" -gt 0 ] && { post /key/delete "{\"keys\":$(python3 -c 'import sys,json;print(json.dumps(sys.argv[1:]))' "$@")}" >/dev/null && echo "  keys deleted"; }
  post /team/delete "{\"team_ids\":[\"$team_id\"]}" >/dev/null && echo "  team deleted"
  post /organization/delete "{\"organization_ids\":[\"$org_id\"]}" >/dev/null && echo "  org deleted"
}

cmd="${1:-}"; shift || true
case "$cmd" in
  provision) [ "$#" -ge 3 ] || { echo "usage: tenant-keys.sh provision <org> <team> <person...>" >&2; exit 2; }; provision "$@";;
  cleanup)   [ "$#" -ge 2 ] || { echo "usage: tenant-keys.sh cleanup <org_id> <team_id> [key...]" >&2; exit 2; }; cleanup "$@";;
  *) echo "usage: tenant-keys.sh provision|cleanup …" >&2; exit 2;;
esac
