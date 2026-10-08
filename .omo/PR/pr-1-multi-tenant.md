# Multi-tenant secret isolation + provider neutrality (hardened & independently verified)

## Summary
Makes the control plane genuinely multi-tenant: per-org **encrypted** secret storage and
delivery, **provider-neutral** model routing (no hard-coded Anthropic default), and
per-tenant sandbox credential injection. Includes the fixes for every release-blocker an
adversarial review surfaced, plus the tests and CI gate that prove them.

> The chat UI feature ships separately as PR **`chat-ui`** — it is orthogonal to this change.

## What it delivers
- **Per-tenant AES-GCM** secret storage with **HKDF per-org key derivation** (`src/lib/crypto.ts`,
  `src/lib/secret-repo.ts`) — one org cannot decrypt another's ciphertext; repo-scoped secrets +
  org-level exclusions; secrets API + typed SDK (`packages/sdk`).
- **SessionDO** decrypts and injects tenant secrets into the sandbox; `write-auth` maps
  `TENANT_*` env vars → OpenCode `auth.json`.
- **Provider neutrality** across 6 layers — provider is derived (`model.split("/")[0]`); a bare
  model maps to `"unknown"`, never `"anthropic"`.
- **Modal data plane** — per-tenant env injection, GitHub-App installation tokens for git,
  shared Modal keys as fallback-only.
- **Observability** — structured events (key **names** only, never values), `provider_usage`
  cost table.

## Critical fixes (from the independent review — the honest arc)
A 16-agent adversarial review (`.sisyphus/evidence/independent-verification-report.md`) found
the prior self-graded **9.50/10 was inflated (independent ≈ 5.0/10)** and surfaced
release-blockers — **all fixed in this branch**:
- 🔴 **Compile break:** `secret-repo.ts` was missing `decrypt`/`SecretError`/`Logger` imports
  (`tsc` was red) → **0 errors**.
- 🔴 **Auth bypass:** `POST /api/inject-test-session` minted owner-role org + 24h session token
  with **no env/auth gate** (comment-only "dev-only") → **hard-gated on `ALLOW_LOCAL_ORIGIN`,
  404 in production**.
- 🔴 **Test runner couldn't boot:** `vitest.config.ts` clobbered vitest's default `node_modules`
  exclusion (`ENAMETOOLONG` from nested `packages/web` copies) → fixed; suite runs.
- 🟠 **`provider_usage` had no migration** (cost insert silently no-op'd) → added
  `drizzle/0008_provider_usage.sql`, applied + verified.
- 🟠 **Bridge `smoke_test` handler missing** (the smoke endpoint always timed out) →
  implemented + unit-tested.
- 🟠 **`decrypt_failed` not observable** on the provider-key path → now emitted before halting spawn.
- ✅ **Added CI `tsc --noEmit` gate** — the missing typecheck that let the red build through.

## Verification (reproduced locally)
- `npm run typecheck` → **0 errors**
- `npx vitest run` → **170/170** (incl. new cross-tenant crypto isolation tests:
  org-B-can't-decrypt-org-A, fresh-IV, tamper detection, rotation fallback)
- `cd packages/modal-infra && uv run pytest` → **121 passed**
- `cd packages/sandbox-runtime && uv run pytest` → **313 passed** (incl. smoke-handler tests)
- `uv run ruff check src/ tests/` → clean

## Security notes
- A captured Modal HMAC bearer token in `.sisyphus/evidence/playbook-08/INTEGRATION-TEST.md`
  was **redacted** before commit.
- `/api/inject-test-session` **fails closed** in production (no `ALLOW_LOCAL_ORIGIN` var there).

## Operator steps (post-merge)
1. **Apply the cost table to prod D1:** `APPLY_REMOTE=1 bash test/e2e/db-add-provider-usage.sh`
   (needs `CLOUDFLARE_API_TOKEN`).
2. **Live model round-trip** — the one link not provable in CI (a Modal sandbox can't call back
   to `localhost`): `ZAI_API_KEY=… CONTROL_PLANE_URL=<deployed-or-tunneled> bash test/e2e/zai-smoke-local.sh`
   → expect `agent > Red, blue, yellow`.

## Known follow-ups (non-blocking)
- drizzle snapshot/journal are drifted repo-wide (the Better-Auth migrations `0004–0006`
  bypassed drizzle-kit), so `db:generate` prompts interactively — a separate cleanup. The
  `0008` migration is hand-authored to match `db:generate` output and applies via the
  `.sql`-glob path that wrangler + vitest already use.
- `src/lib/mcp-config.ts` validation is implemented but intentionally **unwired** (no MCP API
  surface yet) — wiring it would expand the spawn API surface, out of scope here.

## Test plan
- [ ] CI green (tsc + vitest + pytest + ruff)
- [ ] `provider_usage` applied to prod D1
- [ ] Live zai smoke against a deployed/tunneled URL passes
- [ ] Cross-org secret denial confirmed in staging

## Rollback
Per-wave procedures in `.sisyphus/evidence/rollback-runbook.md`.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
