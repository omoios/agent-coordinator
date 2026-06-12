#!/usr/bin/env bash
# scan-with-subagents.sh — emit a delegation brief for the current FAIL set.
#
# The grep/test tiers tell you WHICH claims fail; they cannot tell you WHY
# (bad check vs true delta). This script runs the code+test tiers, collects
# the failing claim ids, groups them into independent clusters, and prints a
# ready-to-paste `explore`-agent brief per cluster. Hand each cluster to a
# read-only `explore` agent (in one parallel `task` batch); each agent returns,
# per claim:
#
#   <ID>: <CHECK_BUG | TRUE_DELTA>
#     truth:       <what the code actually does>
#     evidence:    <file:line>
#     fixed_check: <a shell expr that PASSes, or n/a>
#
# Then the orchestrator replaces CHECK_BUG checks in claims.json with the
# returned fixed_check, and records each TRUE_DELTA in the report.
#
# This script does NOT spawn agents itself (the harness owns that) — it
# produces the brief so the fan-out is one copy-paste. Use --json to get the
# raw failing-id list for programmatic batching.

set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CLAIMS="$ROOT/scripts/verify-claims/claims.json"

JSON=0
[ "${1:-}" = "--json" ] && JSON=1

command -v jq >/dev/null 2>&1 || { echo "jq required" >&2; exit 2; }

# Run the cheap tiers, capture failing ids from the report's JSON sidecar.
REPORT="$ROOT/.sisyphus/verify-scan.md"
bash "$ROOT/scripts/verify-claims/verify-claims.sh" --no-build --json \
  --report "$REPORT" >/dev/null 2>&1 || true
SIDE="${REPORT%.md}.json"

if [ ! -f "$SIDE" ]; then
  echo "no report sidecar produced ($SIDE) — run verify-claims.sh --json first" >&2
  exit 1
fi

FAIL_IDS=$(jq -r '.results[] | select(.status=="FAIL") | .id' "$SIDE")

if [ -z "$FAIL_IDS" ]; then
  echo "✓ no failing claims — nothing to scan."
  exit 0
fi

if [ "$JSON" -eq 1 ]; then
  jq -c '[.results[] | select(.status=="FAIL") | .id]' "$SIDE"
  exit 0
fi

# Cluster by the claim's `task` prefix family.
cluster_of() {
  case "$1" in
    T2.*|T3.*|T5.*|GW.*) echo "web-sdk-gateway" ;;
    INV.*|BIF.*|ADAPT.*|PG.*) echo "invariants-security" ;;
    DOC.*) echo "doc-rot" ;;
    *) echo "misc" ;;
  esac
}

echo "# Subagent scan brief — $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo
echo "Failing claims grouped into clusters. Hand each cluster to one read-only"
echo "\`explore\` agent in a single parallel \`task\` batch. Required return per claim:"
echo
echo '  <ID>: <CHECK_BUG | TRUE_DELTA>'
echo '    truth: <what the code actually does>  evidence: <file:line>  fixed_check: <shell expr | n/a>'
echo

for cl in web-sdk-gateway invariants-security doc-rot misc; do
  ids=""
  for id in $FAIL_IDS; do
    [ "$(cluster_of "$id")" = "$cl" ] && ids="$ids $id"
  done
  [ -z "$ids" ] && continue
  echo "## Cluster: $cl"
  echo
  for id in $ids; do
    jq -r --arg id "$id" '.[] | select(.id==$id) |
      "- **\(.id)** (\(.kind)): \(.claim)\n    current check: `\(.check)`\n    hint: \(.evidence_hint)"' "$CLAIMS"
  done
  echo
done
