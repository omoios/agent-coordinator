#!/usr/bin/env bash
# Worked example: ONE flow, end to end (capture -> generate -> heal).
#
#   BASE_URL=http://localhost:5174 bash scripts/run.sh secrets /settings/secrets
#
# The capture step only arms HAR + bookend snapshots; YOU (or a tribe worker)
# drive the actual flow with agent-browser between the two capture calls, per
# TRIBE-PROMPT.md. `gen` mines the HAR, writes tests/<session>.spec.ts, and
# heals it cold until green.
set -euo pipefail
cd "$(dirname "$0")/.."

SESSION="${1:?usage: run.sh <session-slug> <path>}"
ROUTE="${2:?usage: run.sh <session-slug> <path>}"
URL="${BASE_URL:?set BASE_URL to the running app, e.g. http://localhost:5174}${ROUTE}"

echo "== smoke gate =="
npx tsx scripts/orchestrate.ts smoke

echo "== capture (arm) =="
npx tsx scripts/orchestrate.ts capture --session "$SESSION" --url "$URL"

echo ">> Drive the '$SESSION' flow now with agent-browser, e.g.:"
echo "   agent-browser --session $SESSION snapshot -i -c --json"
echo "   agent-browser --session $SESSION find role button click --name \"...\""
echo "   agent-browser --session $SESSION wait --text \"...\""
echo ">> Press Enter when the flow is complete to finish capture + generate."
read -r _

echo "== capture (finish) =="
npx tsx scripts/orchestrate.ts capture --session "$SESSION" --finish

echo "== generate + heal =="
npx tsx scripts/orchestrate.ts gen --session "$SESSION" --url "$URL"

echo "== gate =="
npx tsx scripts/orchestrate.ts gate --spec "tests/${SESSION}.spec.ts"
