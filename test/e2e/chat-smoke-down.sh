#!/usr/bin/env bash
# Tear down the chat real-mode smoke stack brought up by chat-smoke-up.sh.
# Kills worker/data-plane/chat dev, reaps orphaned sandbox children, and
# restores the original .dev.vars.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
STATE="${TMPDIR:-/tmp}/ac-chat-smoke"
DEV_VARS="$ROOT/.dev.vars"
BAK="$STATE/dev-vars.bak"
CHAT_PORT=5174

for name in worker dataplane chat; do
  pidf="$STATE/$name.pid"
  if [ -f "$pidf" ]; then
    pid="$(cat "$pidf")"
    kill "$pid" 2>/dev/null && echo "killed $name ($pid)" || true
    rm -f "$pidf"
  fi
done

# free the chat port + reap orphaned sandbox children
lsof -ti tcp:$CHAT_PORT 2>/dev/null | xargs kill 2>/dev/null || true
pkill -f "zai-cli-dataplane.mjs" 2>/dev/null || true
pkill -f "agent_coordinator_sandbox_runtime.bridge" 2>/dev/null || true

# restore the original .dev.vars (servers are down, no reload risk)
if [ -f "$BAK" ]; then mv -f "$BAK" "$DEV_VARS" && echo "restored .dev.vars"; fi

echo "✅ chat smoke stack down"
