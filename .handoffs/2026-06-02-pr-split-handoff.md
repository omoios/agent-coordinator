# HANDOFF — 2026-06-02 — Multi-tenant PRs open, operator steps remain

## TL;DR
The multi-tenant secret-isolation + provider-neutrality work is **hardened, verified, and
split into two open PRs**. Everything provable in CI is green. Two things remain and both
**need operator/infra inputs** (a prod DB token, a real model key + a Modal-reachable URL).

## Open PRs (both target `main`)
- **PR #2 — multi-tenant core:** https://github.com/omoios/agent-coordinator/pull/2
  branch `multi-tenant-core` · 186 files · NO `packages/chat` · tsc 0, vitest 170/170.
- **PR #1 — chat UI:** https://github.com/omoios/agent-coordinator/pull/1
  branch `chat-ui` · only `packages/chat` · UI/demo, largely mocked runtime.

`multi-tenant-model-analysis` is the integration branch both were cut from (has everything).

## ⚠️ Branch divergence (read before merging PR #2)
Both PR branches descend from `4ea9374`, but `origin/main` has since advanced to
`c8ee90c` ("docs: tenant isolation policy"). GitHub computes the PR diff correctly, but a
**merge may conflict** if `c8ee90c` (or later) touched files this branch also changed.
Resolution: `git switch multi-tenant-core && git fetch && git rebase origin/main`
(or merge `origin/main` in), resolve, re-run `npm run typecheck && npx vitest run`, force-push.

## What this session did (the honest arc)
A prior session self-graded the work **9.50/10**. An independent 16-agent adversarial review
(`.sisyphus/evidence/independent-verification-report.md`) found that inflated (**≈5.0/10**) and
surfaced release-blockers. This session **fixed every one** and verified them:
- secret-repo.ts didn't compile (missing imports) → fixed; `tsc` now 0 errors.
- `POST /api/inject-test-session` was an **unauthenticated owner-session minter** → hard-gated
  on `ALLOW_LOCAL_ORIGIN` (404 in prod).
- vitest couldn't boot (ENAMETOOLONG from a clobbered `node_modules` exclude) → fixed.
- `provider_usage` had no migration → added `drizzle/0008_provider_usage.sql` (applied + verified locally).
- bridge `smoke_test` handler was missing → implemented + unit-tested.
- `secrets.decrypt_failed` didn't fire on the provider-key path → now emitted.
- Added a CI `tsc --noEmit` gate (the missing typecheck that let the red build through).
- Added cross-tenant crypto isolation tests; ruff clean.

## Immediate next steps (ordered)
1. **Review + merge PR #2 (multi-tenant) first, then PR #1 (chat).** Resolve the divergence above.
2. **Apply the cost table to prod D1** (post-merge, needs `CLOUDFLARE_API_TOKEN`):
   `APPLY_REMOTE=1 bash test/e2e/db-add-provider-usage.sh`
3. **Run the live zai round-trip** — the ONLY link not provable in CI (a Modal sandbox can't
   call back to `localhost`). Against a deployed/tunneled worker:
   `ZAI_API_KEY=… CONTROL_PLANE_URL=<deployed-or-tunneled> bash test/e2e/zai-smoke-local.sh`
   Expect `agent > Red, blue, yellow`. (Local run = set `ALLOW_LOCAL_ORIGIN=1` in `.dev.vars`,
   `npm run dev`; it proves the pipeline up to spawn but the round-trip needs a reachable URL.)
4. **Refine the chat PR body** (`.sisyphus/PR/pr-2-chat.md` is a draft assembled from commit
   history, not a line-by-line review of `packages/chat/`).

## Verification status (reproduced this session on `multi-tenant-core`)
- `npm run typecheck` → 0 errors
- `npx vitest run` → 170/170 (10 files)
- `cd packages/modal-infra && uv run pytest` → 121 passed
- `cd packages/sandbox-runtime && uv run pytest` → 313 passed
- `cd packages/sandbox-runtime && uv run ruff check src/ tests/` → clean

## Known follow-ups (non-blocking)
- **drizzle snapshot/journal drift** (repo-wide, pre-existing): the Better-Auth migrations
  `0004–0006` were added as plain `.sql` outside drizzle-kit, so `db:generate` prompts
  interactively (snapshot doesn't reflect reality). `0008` is hand-authored to match
  `db:generate` output and applies via the `.sql`-glob path wrangler+vitest use. Reconciling
  the snapshot so `db:generate` works again is a separate cleanup.
- **`src/lib/mcp-config.ts`** validation is implemented but **unwired** (no MCP API surface);
  wiring it expands the spawn API — out of scope here. Either wire it or drop the claim.

## Constraints (carry forward)
- Provider-neutral: NEVER a hardcoded provider/model default; bare model → `"unknown"`, never
  `"anthropic"`. The 6 layers in `.opencode/rules/provider-neutrality.md`.
- Tenant isolation invariants in `.opencode/rules/multi-tenant-invariants.md`.
- No `as any` / `@ts-ignore`. Don't reorder the `RESERVED_SYSTEM_KEYS` merge.
- Keep the shared Modal `llm-secrets` as fallback-only; tenant keys win.

## Key pointers
- Independent review (the source of truth on what was wrong): `.sisyphus/evidence/independent-verification-report.md`
- PR plan + bodies: `.sisyphus/PR/` (README recommends the split; pr-1 / pr-2 bodies)
- Runnable ops scripts: `test/e2e/db-add-provider-usage.sh`, `test/e2e/zai-smoke-local.sh`
- Prior (now partly superseded) handoff: `.handoffs/2026-06-01-multi-tenant-confidence.md`
- Always-on rules: `.opencode/rules/*.md` (loaded via `opencode.json`)
- Architecture: `CLAUDE.md`, `docs/`, `.sisyphus/drafts/multi-tenant-model-provider/`
