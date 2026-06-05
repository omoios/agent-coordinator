#!/usr/bin/env bash
# Drive + RECORD each UI flow with agent-browser (its CDP clicks fire this app's
# handlers, unlike @playwright/test). Per flow: capture open (HAR+video+snapshot)
# -> wait for render -> best-effort drive -> capture finish (saves flow.webm).
# Drives are best-effort (|| true) so a recording is always produced.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
BASE="${BASE_URL:-http://localhost:5174}"

O() { npx tsx scripts/orchestrate.ts capture --session "$1" --url "$BASE$2" >/dev/null 2>&1; }
F() { npx tsx scripts/orchestrate.ts capture --session "$1" --finish >/dev/null 2>&1; }
AB() { agent-browser --session "$@" >/dev/null 2>&1 || true; }

# per-flow interaction (best-effort). $1 = session/flow name.
drive_chat()    { AB "$1" find role textbox fill "Explain the repository structure"; AB "$1" find role button click --name "Send message"; AB "$1" wait --text "mock response"; }
drive_start()   { AB "$1" find role button click --name "Fix failed CI"; AB "$1" wait 800; }
drive_runs()    { AB "$1" find role cell click --name "Fix checkout tests"; AB "$1" wait --text "Run #1024"; }
drive_secrets() { AB "$1" find role button click --name "Add secret"; AB "$1" wait --text "Stored encrypted"; }
drive_models()  { AB "$1" find role button click --name "Add provider key"; AB "$1" wait 800; }
drive_review()  { :; }   # render-only
drive_apikeys() { :; }
drive_repos()   { :; }
drive_audit()   { :; }
drive_account() { :; }

flow() {
  local f="$1" route="$2" heading="$3"
  O "$f" "$route"
  AB "$f" wait --text "$heading"          # cold route fully rendered before driving
  if declare -F "drive_$f" >/dev/null; then "drive_$f" "$f"; fi
  F "$f"
  echo "recorded: $f ($route)"
}

echo "== warm routes (compile once so parallel captures are fast) =="
for r in / /start /runs /runs/1024/review /settings/secrets /settings/models /settings/api-keys /repos /audit /account; do
  AB _warm open "$BASE$r"; AB _warm wait --load networkidle
done
AB _warm close

echo "== capture+record flows (parallel, 3 at a time) =="
flow chat    "/"                    "Repositories"        &
flow start   "/start"               "What should the agent" &
flow runs    "/runs"                "Run History"         &
wait
flow secrets "/settings/secrets"    "Secrets"             &
flow models  "/settings/models"     "Models and Providers" &
flow review  "/runs/1024/review"    "Draft PR review"     &
wait
flow apikeys "/settings/api-keys"   "API Keys"            &
flow repos   "/repos"               "Repositories"        &
flow audit   "/audit"               "Audit Logs"          &
wait
flow account "/account"             "Account"             &
wait

echo "== done =="
