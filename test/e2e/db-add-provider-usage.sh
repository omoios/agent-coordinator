#!/usr/bin/env bash
set -euo pipefail

# ── Add + apply the provider_usage migration ─────────────────────────────────
# `provider_usage` is declared in src/db/app-schema.ts but has NO migration, so
# the cost-recording insert (session-do.ts cost.provider_recorded) silently
# no-ops and the table is absent in local/remote D1.
#
# drizzle-kit generate needs an interactive TTY here (a snapshot-drift rename
# prompt), so run THIS script in your own terminal — it cannot be generated
# head-less. It keeps drizzle's journal/snapshot consistent (unlike hand-writing
# the SQL, which would collide on the next `db:generate`).
#
# Usage (from anywhere in the repo):
#   bash test/e2e/db-add-provider-usage.sh              # generate + apply local
#   APPLY_REMOTE=1 bash test/e2e/db-add-provider-usage.sh   # also apply to prod D1
# ─────────────────────────────────────────────────────────────────────────────

cd "$(dirname "$0")/../.."

echo "==> 1/4  Generating the migration (drizzle-kit will prompt)..."
echo "         When asked about 'provider_usage': choose CREATE / '+ provider_usage'"
echo "         — it is a NEW table, NOT a rename of an existing one."
echo ""
npm run db:generate

echo ""
echo "==> 2/4  Applying to LOCAL D1..."
npm run db:migrate:local

if [ "${APPLY_REMOTE:-0}" = "1" ]; then
  echo ""
  echo "==> 3/4  Applying to REMOTE D1 (requires CLOUDFLARE_API_TOKEN in env)..."
  npm run db:migrate:remote
else
  echo ""
  echo "==> 3/4  Skipping remote D1 (set APPLY_REMOTE=1 to also apply to production)."
fi

echo ""
echo "==> 4/4  Verifying provider_usage exists in local D1..."
if npx wrangler d1 execute DB --local \
     --command "SELECT name FROM sqlite_master WHERE type='table' AND name='provider_usage';" 2>/dev/null \
     | grep -q provider_usage; then
  echo "✅ provider_usage table present — cost recording will now persist."
else
  echo "❌ provider_usage not found. Re-check the generate/apply output above."
  exit 1
fi
