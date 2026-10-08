LABEL: 1. Platform events (OrgEventsDO)
Goal: Give the chat's already-built EventsClient a live server.
Files: `.sisyphus/plans/server-modernization-plan.md` (§5 design), `src/do/session-do.ts` (DO + hibernation-safe WS pattern), `packages/sdk/src/events.ts` (client contract to satisfy), `src/index.ts` (the session WS route + Bindings).
Do: Build the per-org OrgEventsDO + `/api/events/ws` and push to it on session/run/secret changes.
Don't: Disturb the existing SessionDO / session WS, or bypass the org resolver.
Done: A client on `/api/events/ws` receives live org-scoped events, the chat updates in real time, and `npm test` + `npm run typecheck` pass.
===8<===8<===
LABEL: 2. Cron
Goal: Re-enable the dead daily repo-image cron.
Files: `src/cron/repo-image-build.ts` (the handler), bottom of `src/index.ts` (`export default app`), `wrangler.jsonc` (the cron trigger).
Do: Export a `scheduled` handler wired to `handleRepoImageCron`.
Don't: Change the schedule or the handler's logic.
Done: `curl -X POST http://localhost:8789/cdn-cgi/handler/scheduled` runs it without error and `npm run typecheck` passes.
===8<===8<===
LABEL: 3. Usage/billing backend
Goal: Make the usage and models pages show real data instead of empty in real mode.
Files: `src/db/pg/schema.ts` (agent_runs columns), `packages/chat/pages/settings/usage.tsx` (page to wire), `src/index.ts` (an existing authed route to mirror).
Do: Add a usage-aggregation API over the existing `agent_runs` data and wire `settings/usage` to it.
Don't: Leak across tenants (org-scope everything), or invent billing beyond the existing data.
Done: `/api/usage` returns org-scoped aggregates, the page shows real numbers under `VITE_CHAT_MODE=real`, and `npm test` + `npm run typecheck` pass.
===8<===8<===
LABEL: 4. OpenAPI / schema-first SDK
Goal: Make the core route groups schema-first with a generated OpenAPI spec + typed SDK.
Files: `.sisyphus/plans/server-modernization-plan.md` (§2–4 + §10 gaps), `src/openapi.ts` (the dead spec to retire), `packages/sdk/` (where the generated client lands), `src/index.ts` (sessions/runs/secrets handlers).
Do: Define Zod schemas for sessions/runs/secrets, serve `/openapi.json`, generate a typed client, and retire `src/openapi.ts`.
Don't: Migrate the WS or DO-forwarded routes, or break the routes left on raw Hono.
Done: `/openapi.json` validates, the generated client lands in `packages/sdk`, every existing route still responds, and `npm test` + `npm run typecheck` pass.
===8<===8<===
LABEL: 5. Void migration (one slice)
Goal: Prove the Void file-routing pattern by moving one route group out of the monolithic `src/index.ts`.
Files: `.sisyphus/plans/void-migration-plan.md` (Phase 2), `routes/health.ts` + `routes/api/config.ts` (defineHandler templates), `src/index.ts` (the `/api/runs` handlers).
Do: Port `/api/runs` into `routes/` with `defineHandler`, cleanly cutting it over.
Don't: Touch WS / DO-forwarded routes, change response shapes, or leave duplicate handlers registered.
Done: The migrated routes respond identically (verified via `npm run dev:local`) and `npm run typecheck` + `npm test` pass.
===8<===8<===
LABEL: 6. GitHub OAuth real-data (seeded verification)
Goal: Verify the GitHub data pipeline works end-to-end via a seeded local session.
Files: `src/index.ts` (`POST /api/inject-test-session`, `/api/me/github*`), `src/db/pg/app-schema.ts` (`github_installation` + `installation_repository`), `src/lib/github-user.ts`, `packages/chat/pages/account.tsx` + `repos.tsx`.
Do: Seed an installation + repositories for a real local session and confirm the data flows through.
Don't: Attempt the real OAuth handshake — it needs a human login and stays the user's step.
Done: `/account` and `/repos` render the seeded real data under `VITE_CHAT_MODE=real` with no console errors, and the report flags OAuth as the user's remaining step.
===8<===8<===
LABEL: 7. Design-pack slices (one + plan)
Goal: Wire the single highest-value design-pack slice into the build instead of leaving five inert pointers.
Files: `docs/design/agent-architecture-review/recommended-next-slices.md` (which to pick), `.claude/skills/tenant-data-boundary/` (SKILL.md + `agent-runs.schema.ts` + `adr-0001-run-store-and-data-boundary.md`), `src/db/pg/schema.ts` (existing agent_runs).
Do: Implement one slice end-to-end with tests (recommended: tenant-data-boundary's durable run event-sink).
Don't: Attempt all five, or edit already-applied migrations.
Done: The chosen slice is implemented and test-covered (`npm test` + `npm run typecheck` pass), with a short plan for the other four in the report.
