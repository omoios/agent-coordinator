#!/usr/bin/env bash
# check-modal-image.sh — live claim MOD.4: the Modal composite image builds
# end-to-end and a session spawns from_repo_image, reaching execution_complete.
#
# This is the strongest "the composite-image feature actually works" check. It
# is gated behind two things that are NOT available in a plain checkout:
#   1. a deployed control plane worker (CONTROL_PLANE_URL) with the env-profile
#      routes, AND
#   2. a Modal greenlight (the deploy that carries agent_runtime_layer).
#
# Per docs/gaps-and-issues/2026-06-11-prebuilt-image-live-findings.md this was
# proven live on 2026-06-11 (provider_image_id=im-usDgVjM8TYPy7Y3Q16FAEf,
# reply "GOALSTATE LIVE OK"). This script re-runs that proof when the env is
# present, and fails-closed (clear message, non-zero) when it is not — it
# never fakes a pass.

set -uo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

note() { printf '  · %s\n' "$*" >&2; }
fail() { printf '✗ %s\n' "$*" >&2; exit 1; }
ok()   { printf '✓ %s\n' "$*" >&2; }

# Preconditions — fail-closed, not skip.
[ -f "$ROOT/scripts/goal-state-live.ts" ] || fail "scripts/goal-state-live.ts missing (the live driver)"

: "${CONTROL_PLANE_URL:=}"
: "${OPENROUTER_API_KEY:=}"
if [ -z "$CONTROL_PLANE_URL" ]; then
  fail "CONTROL_PLANE_URL unset — set it to a deployed worker that carries the env-profile routes, then re-run. (This live proof needs prod + a Modal greenlight; see docs/gaps-and-issues/2026-06-11-prebuilt-image-live-findings.md.)"
fi

note "running goal-state live driver against $CONTROL_PLANE_URL"
set +e
out=$(cd "$ROOT" && node scripts/goal-state-live.ts 2>&1); rc=$?
set -e
printf '%s\n' "$out" | tail -30 >&2

[ "$rc" -eq 0 ] || fail "goal-state-live.ts exited $rc"

# The proof: a real provider_image_id + a spawn from_repo_image + a completion.
printf '%s' "$out" | grep -qE 'provider_image_id=im-|from_repo_image|composite_built' \
  || fail "no composite image id / from_repo_image spawn observed in the driver output"
printf '%s' "$out" | grep -qE 'execution_complete|GOALSTATE LIVE OK' \
  || fail "the run did not reach execution_complete"

ok "MOD.4 live: composite built + spawned from_repo_image + run completed"
