#!/usr/bin/env bash
# Fast-iteration harness for LOCAL LiteLLM prototyping.
#
# Two processes in one group, both NATIVE Docker Compose (no external watchexec):
#
#   1. compose watch — the rule in docker-compose.watch.yml (action: restart)
#                      restarts the proxy whenever config.dev.yaml is saved.
#                      (config is volume-mounted, so a restart re-reads it.)
#   2. compose logs -f — streams the proxy's --detailed_debug output (routing,
#                        fallbacks, virtual-key auth, provider calls).
#
# Ctrl-C stops both processes but LEAVES the proxy running — `acdev`/`dev.sh`
# owns the stack's up/down lifecycle.
#
#   ./infra/litellm/watch.sh          # restart-on-save + live debug log
#   ./infra/litellm/watch.sh --logs   # log stream only (no restart-on-save)
#
# Even simpler one-liner (but Ctrl-C tears the proxy down, since `up` is attached):
#   docker compose -f infra/docker-compose.dev.yml -f infra/docker-compose.debug.yml \
#                  -f infra/docker-compose.watch.yml up --watch litellm
#
# Then iterate: edit infra/litellm/config.dev.yaml, save, and run
# ./infra/litellm/smoke.sh <model> to exercise the change.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

COMPOSE=(docker compose -f infra/docker-compose.dev.yml -f infra/docker-compose.debug.yml)
LOGS_ONLY="${1:-}"

echo "▶ ensuring proxy is up with --detailed_debug…" >&2
"${COMPOSE[@]}" up -d litellm-db litellm >&2

# kill the whole process group on exit so neither child is orphaned.
cleanup() { kill 0 2>/dev/null || true; }
trap cleanup EXIT INT TERM

echo "▶ streaming proxy debug log (Ctrl-C to stop)…" >&2
"${COMPOSE[@]}" logs -f --tail=20 litellm &

if [ "$LOGS_ONLY" != "--logs" ]; then
  echo "▶ compose watch — saving infra/litellm/config.dev.yaml restarts the proxy…" >&2
  "${COMPOSE[@]}" -f infra/docker-compose.watch.yml watch --no-up litellm &
fi

wait
