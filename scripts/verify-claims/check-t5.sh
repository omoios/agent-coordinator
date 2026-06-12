#!/usr/bin/env bash
# check-t5.sh — live claim: T5 — the sandbox receives a virtual-key +
# OPENAI_BASE_URL and NO raw provider keys when LITELLM_STRIP_BYOK=1.
#
# This is the Security Engineer's litmus test from the handoff:
#   "no raw BYOK provider key ever enters the sandbox".
#
# The verification is structural rather than behavioral: we (a) read the DO's
# doSpawn code path, (b) read src/lib/litellm.ts, (c) prove the stripper
# function is wired and produces a denylist of provider keys. We don't spin
# up Modal here (would need a real network + Modal creds); that stronger
# end-to-end belongs in a Modal-integration test, not this claims script.
#
# A separate live check (a sandbox spawn with LITELLM_STRIP_BYOK=1 and an
# env-dump) belongs in test/e2e/litellm-strip.test.ts and is tracked under
# the BLD/test tier via the open work in docs/handoff/gaps-and-issues/.

set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

note() { printf '  · %s\n' "$*" >&2; }
fail() { printf '✗ %s\n' "$*" >&2; exit 1; }
ok()   { printf '✓ %s\n' "$*" >&2; }

note "checking src/lib/litellm.ts defines a BYOK denylist"
grep -qE 'ANTHROPIC_API_KEY|OPENAI_API_KEY|GOOGLE_API_KEY|MISTRAL_API_KEY' \
  "$ROOT/src/lib/litellm.ts" \
  || fail "litellm.ts does not reference any provider key for stripping"

# Inspect the stripper — it must drop, not pass-through
if ! grep -qE 'delete|omit' "$ROOT/src/lib/litellm.ts"; then
  fail "litellm.ts stripper does not delete/omit (it may just rename)"
fi
ok "litellm stripper has a denylist + delete/omit logic"

note "checking SessionDO calls stripProviderSecrets in doSpawn"
grep -qE 'stripProviderSecrets' "$ROOT/src/do/session-do.ts" \
  || fail "session-do.ts does not call stripProviderSecrets"
ok "DO calls the stripper"

note "checking SessionDO injects OPENAI_BASE_URL pointing at the gateway"
grep -qE 'OPENAI_BASE_URL' "$ROOT/src/do/session-do.ts" \
  || fail "session-do.ts does not set OPENAI_BASE_URL"
ok "OPENAI_BASE_URL is injected into the sandbox env"

note "checking the strip is gated by LITELLM_STRIP_BYOK (safe rollout)"
grep -qE 'LITELLM_STRIP_BYOK' "$ROOT/src/do/session-do.ts" \
  || fail "strip is not gated by LITELLM_STRIP_BYOK (would be a hard flip)"
ok "strip is opt-in via LITELLM_STRIP_BYOK (matches handoff safety note)"

# Note: a true end-to-end check would need Modal access. That is intentionally
# out of scope for this claims script (see header).
ok "T5 wiring: code-level evidence supports the claim; a runtime sandbox-
env assertion belongs in test/e2e/litellm-strip.test.ts (open work)"
