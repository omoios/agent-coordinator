#!/usr/bin/env bash
set -euo pipefail

# ── Apply the provider_usage migration ───────────────────────────────────────
# `provider_usage` (src/db/app-schema.ts) records per-prompt cost. Its migration
# is drizzle/0008_provider_usage.sql — hand-authored to match what db:generate
# would emit, because drizzle-kit's snapshot is drifted (the Better Auth
# migrations 0004-0006 were added as plain .sql outside drizzle-kit), which makes
# `drizzle-kit generate` prompt interactively. wrangler/vitest apply by globbing
# the .sql files, so the committed migration applies cleanly with no TTY needed.
#
# Usage (from anywhere in the repo):
#   bash test/e2e/db-add-provider-usage.sh                  # apply to LOCAL D1
#   APPLY_REMOTE=1 bash test/e2e/db-add-provider-usage.sh   # also apply to prod D1
# ─────────────────────────────────────────────────────────────────────────────

cd "$(dirname "$0")/../.."

echo "==> Applying migrations to LOCAL D1..."
yes | npm run db:migrate:local

if [ "${APPLY_REMOTE:-0}" = "1" ]; then
  echo ""
  echo "==> Applying to REMOTE D1 (requires CLOUDFLARE_API_TOKEN in env)..."
  yes | npm run db:migrate:remote
else
  echo ""
  echo "==> Skipping remote D1 (set APPLY_REMOTE=1 to also apply to production)."
fi

echo ""
echo "==> Verifying provider_usage exists in local D1..."
if npx wrangler d1 execute DB --local \
     --command "SELECT name FROM sqlite_master WHERE type='table' AND name='provider_usage';" 2>/dev/null \
     | grep -q provider_usage; then
  echo "✅ provider_usage present — cost recording will persist."
else
  echo "❌ provider_usage not found. Check the apply output above."
  exit 1
fi
