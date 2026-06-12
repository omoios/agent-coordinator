# Gaps & Issues

> **Purpose**: A single, easy-to-spot file that catalogs every known gap, missing backend,
> un-wired feature, and architectural debt in the agent-coordinator platform.
>
> Each entry starts with the year and a short problem label. Entries are grouped by
> subsystem. When a gap is resolved, mark it with a date and move it to the resolved
> section at the bottom.

---
> **⚠ STATUS (2026-06-04): this catalog is a historical map, NOT current truth.** A multi-agent
> sweep + an independent 6-stream re-verification closed **~53 of 60** entries below. The
> per-entry text here was largely NOT rewritten, so most "open"-looking entries are in fact
> **RESOLVED**. Authoritative current status + corrections live in **`README.md`** (status table
> + the "2026-06-04 independent re-verification" block) and **`HANDOFF-2026-06-04.md`** (§5 has
> file:line evidence per gap). Before treating any entry below as open, verify against current
> source. Genuinely-remaining items: 7 partials (`pg-schema-bootstrap`, `void-migration`,
> `github-oauth`, `design-pack-slices`, `mcp-config-dead`, `bridge-entrypoint-size`,
> `old-branding`) + the deferred code-debt — all detailed in the handoff §3/§5.

---

## 🔴 DEMO-BLOCKING Priority

Entries with this marker must be fixed before the app can be shown to anyone.
They either show empty content, do nothing when clicked, or crash entirely.

**Recommended fix order** (most impactful first):
1. `start-button-noop` — Primary user action does nothing → fix unlocks entire demo flow
2. `mock-empty-stores` — Pages show blank content → fix makes mock mode usable
3. `no-error-boundaries` — Any crash = white screen → fix prevents catastrophic failure
4. `dead-links` — Navigation dead ends → fix removes embarrassing broken UX
5. `usage-page-redirects` — Page redirects away → fix makes usage data visible

### 2026 start-button-noop — "Start task" button does nothing

**✅ RESOLVED (2026-06-04 verified)** — onClick wired; `start.tsx:195` (handoff §5 Frontend).

**File**: `packages/chat/pages/start.tsx:171`

`<Button size="lg">Start task</Button>` has no `onClick` handler. Clicking it does
nothing — no navigation, no API call, no toast. The entire Start page form is
decorative. **This is the single highest-impact bug for any demo** — the primary
user action of the app produces zero response.

**What's needed**: Wire button to create a session via SDK or navigate to chat.

---

### 2026 mock-empty-stores — Three Zustand stores return empty arrays in mock mode

**✅ RESOLVED (2026-06-04 verified)** — all stores seed demo in mock; the `: []` is only the real-mode pre-fetch state (handoff §5 Frontend).

**Files**: `packages/chat/src/store/{runs-store,secrets-store,sessions-store}.ts`

Three stores use `!isRealMode()` guards that return `[]` instead of DEMO data:
- `runs-store.ts:fetchRuns` → sets `runs: []` — Start page runs table shows empty
- `secrets-store.ts:fetchSecrets` → sets `secrets: []` — Secrets list shows empty
- `sessions-store.ts:fetchSessions` → sets `sessions: []` — Not used in UI yet

Contrast with repos-store, api-keys-store, audit-store, and environments-store which
ALL return DEMO data in mock mode. The inconsistency means mock mode shows empty data
for runs and secrets while showing filled data for repos, api-keys, and audit.

**What's needed**: Add DEMO_RUNS and DEMO_SECRETS mock branches. Standardize the
mock-data pattern across all stores.

---

### 2026 no-error-boundaries — Zero error boundaries in entire app

**✅ RESOLVED (2026-06-04 verified)** — root `layout.tsx:159-175` + chat `index.tsx:38-48` error boundaries (handoff §5 Frontend).

**Files**: All pages in `packages/chat/pages/`, `packages/web/src/`

Not a single `<ErrorBoundary>` exists anywhere in the React app. If any page throws
during render — e.g., a store returns unexpected data, `useParams` gets wrong types,
a tool card crashes — the full React tree unmounts to a white screen. There is no
fallback UI anywhere.

- No boundary around `<AssistantRuntimeProvider>` in chat
- No boundary around `<AppShell>` in any page
- No boundary around `<RouterProvider>` in the web SPA
- `MessageError` in thread.tsx handles *assistant message errors* via `ErrorPrimitive`
  but crash in tool rendering bubbles uncaught

**What's needed**: Top-level error boundary around the chat runtime and web SPA router.

---

### 2026 dead-links — Multiple href="#" and self-referencing links

**✅ RESOLVED (2026-06-04 verified)** — zero `href="#"` remain in `pages/` (handoff §5 Frontend).

**Files**: Multiple pages

The app has several dead/broken links that a demo user will click:

- `runs/index.tsx:182`: Artifact links in run detail sheet → `href="#"` (scrolls to top)
- `runs/[id]/review.tsx:140`: Changed files in review page → `href="#"` (no-op)
- `settings/org.tsx:38-54`: Members, Teams, Retention Policy, Security → all `href="#"`
- `onboarding/github.tsx:90`: "Install GitHub App" button → links back to itself
- `runs/index.tsx:194`: "Open thread" button → links to `/` with no session/run context

**What's needed**: Fix or remove dead links. Wire install button with GitHub App URL.

---

### 2026 usage-page-redirects — Usage & Billing page redirects home by default

**✅ RESOLVED (2026-06-04 verified)** — usage data visible; 🔴 DEMO-BLOCKING 5/5 (README status; handoff §1 "usage-redirect").

**Files**: `packages/chat/pages/settings/usage.tsx`, `packages/chat/src/lib/config.ts`

The usage page checks `isBillingEnabled()` which defaults to `false`. When disabled,
`window.location.replace("/")` runs instantly, redirecting the user home. The nav
entry is also hidden.

In mock mode, the page redirects before showing any DEMO_USAGE data. The page is
functionally unreachable without setting `VITE_BILLING_ENABLED=1`.

**What's needed**: Allow mock mode to show DEMO_USAGE regardless of billing flag.
Gate only the real-mode API calls behind the flag.

---

## UI / Frontend Gaps

### 2026 start-page — Task creation not wired to backend

**✅ RESOLVED (2026-06-04 verified)** — task creation wired to backend (handoff §5 Frontend).

**File**: `packages/chat/pages/start.tsx`

The Start page has a textarea, repo/env/mode selects, and a "Start task" button — but
the button has no `onClick` handler. It renders the UI but does nothing.

- `DEMO_SUGGESTED_TASKS` are hardcoded — no backend for suggestions
- No `POST /api/sessions` or `POST /api/runs` call exists
- `mapRunStatus()` adapter exists but is only used for display, not submission
- **Notably**: `useSessionsStore` is NOT imported, but `sessions-store.ts` already has
  a fully-wired `createSession(input: CreateSessionInput)` method that calls the SDK
  and upserts the result. The infrastructure exists — it just needs to be wired.
- In mock mode, `createSession` throws (`"Real mode is required"`), so a mock path
  would need to be added to the store for demo use.

**What's needed**: A submit handler that calls `useSessionsStore().createSession()`,
then calls `.start()` on the returned `Session` object (fire-and-forget Modal spawn),
then navigates to the chat page. Add loading state and error handling.

---

### 2026 runs-list — Filters/search not wired, no store integration

**✅ RESOLVED (2026-06-04 verified)** — filters/search + store integration wired (handoff §5 Frontend).

**File**: `packages/chat/pages/runs/index.tsx`

The Runs list page does not import any Zustand store. It renders `DEMO_RUNS` directly
regardless of mode.

- 4 filter Selects (Repo, Status, Actor, Date) have no `onValueChange` handlers
- Search Input has no `onChange` or filtering logic
- Sheet detail drawer reads from `DemoRun` type, not `RunRow` from SDK
- Actions (Export report, Fork run) are no-op buttons
- No `fetchRuns()` call exists
- **Store limitation**: `runs-store.ts` has NO filter/search state — `fetchRuns()` takes
  no parameters. `runs.list()` in the SDK also takes no params.
- **SDK limitation**: `RunRow` has no `summary`, `diff`, `changedFiles`, `testPlan`,
  `evalResults`, or `risk` fields — the review page hardcodes all of these. `RunDetail`
  extends `RunRow` with `events` + `approvals` only.
- **`approveRun(id, decision)` exists** on the store with `ApproveRunInput` type
  (`decision: "approved" | "changes_requested" | "discarded"`, optional `comment`).

**What's needed**: Wire to `runs-store`, add filter state to the store (or do
client-side filtering), extend `RunDetail` with review fields, connect sheet actions
to store methods.

---

### 2026 run-review — All content hardcoded, no backend wiring

**🟡 PARTIAL** — approve/discard/status/tests-badge ARE wired (`review.tsx:103,115-128`); residual = diff/changed-files/summary/test-plan/eval-results stay hardcoded because `RunRow`/`RunDetail` (`contracts.ts:210-255`) have no such columns → needs new backend columns + SessionDO-flush enrichment + SDK bump (handoff §3/§5; `details/run-review.md`).

**File**: `packages/chat/pages/runs/[id]/review.tsx`

The Run Review page is entirely static demo content.

- `AGENT_SUMMARY`, `CHANGED_FILES`, `TEST_PLAN`, `EVAL_RESULTS` are hardcoded strings
- Diff lines are hardcoded (`-3600` / `+3600 * 1000`)
- Approve Draft PR, Request Changes, Discard, Rerun Tests — all no-op
- "Send to Agent" in the Request Changes dialog only calls `toast.success()`
- No `runs-store` import — uses `findRun()` from demo-data

**What's needed**: `GET /api/runs/:id` with summary/files/diff, `POST /api/runs/:id/approve`,
`POST /api/runs/:id/discard`, feedback submission endpoint.

---

### 2026 repo-settings — Permissions tab not wired

**✅ RESOLVED (2026-06-04 verified)** — Permissions tab wired (handoff §5 Frontend).

**File**: `packages/chat/pages/repos/[id]/settings.tsx`

The Permissions tab has checkboxes for agent modes, path pills, and approval switches —
all local `useState` only. "Save Rules" calls `toast.success()` with no API call.

- Agent mode checkboxes not persisted to store or backend
- Path rules are static constants
- "Run Policy Check" is a toast only
- Environment tab actions ("Run environment check", "Auto-detect setup") are toasts only

**What's needed**: `PUT /api/environments/:id` for permissions/settings, agent mode
persistence, path rules API.

---

### 2026 secrets-crud — Create/edit/rotate/delete not wired

**✅ RESOLVED (2026-06-04 verified)** — create/edit/rotate/delete wired (handoff §5 Frontend).

**File**: `packages/chat/pages/settings/secrets.tsx`

The Secrets page has a store (`secrets-store`) wired for listing, but all mutation
actions are un-wired.

- "Add" button has no `onClick` — no create Sheet open/close state
- Detail Sheet shows Update value, Rotate, Disable, Delete, Test connection, View usage
  buttons — none have handlers
- Scope filter Select has no `onValueChange`
- Search Input has no filtering logic
- **Store methods available**: `setSecret(key, value, opts?)` (create/update via API),
  `deleteSecret(key, opts?)` (delete via API), `addSecret/updateSecret/removeSecret`
  (local-only). The page only calls `fetchSecrets`.
- **SDK `SecretSummary` type** has fields: `key`, `createdAt`, `updatedAt`,
  `repoOwner`, `repoName`, `excludedRepos`. No `scope`, `status`, `version`,
  `lastRotated`, `allowedRepos` — these are DemoSecret-only fields.

**What's needed**: Wire create Sheet, connect mutation buttons to store methods
(`setSecret` for create/update, `deleteSecret` for delete). Add scope filtering.

---

### 2026 api-keys — Create/revoke not wired to backend

**✅ RESOLVED (2026-06-04 verified)** — create/revoke wired to backend (handoff §5 Frontend).

**File**: `packages/chat/pages/settings/api-keys.tsx`

The API Keys page is fully static — no store import, no backend calls.

- Create dialog shows a form with purpose/repos/envs/modes/limits — "Create key" just
  transitions to a "created" step showing a fake key `aw_live_xxx…`
- No revoke button exists on the table rows
- `api-keys-store` exists but is not imported on this page

**What's needed**: Wire `api-keys-store`, connect create dialog to `createApiKey()`,
add revoke button per row connected to `revokeKey()`.

---

### 2026 models-page — Static DEMO data, no CRUD

**✅ RESOLVED (2026-06-04 verified)** — wired via provider-neutral model/provider API (handoff §5 Frontend/Server).

**File**: `packages/chat/pages/settings/models.tsx`

The Models page is fully static — no store import.

- `DEMO_PROVIDER_KEYS` and `DEMO_MODEL_DEFAULTS` are hardcoded
- "Add provider key" and "Save defaults" buttons are no-op
- No CRUD UI for provider keys or model defaults

**What's needed**: `GET /api/models/providers`, `POST /api/models/providers`,
`PUT /api/models/defaults`. Provider key management UI.

---

### 2026 usage-bykey — byKey breakdown gated behind feature flag

**✅ RESOLVED (2026-06-04 verified)** — byKey breakdown wired (handoff §5 Frontend).

**Files**: `packages/chat/pages/settings/usage.tsx`, `packages/chat/src/store/usage-store.ts`

The Usage page uses `useUsageStore` which calls `GET /api/usage` in real mode.
The backend returns a full `UsageSummary` with `totals`, `byRepo`, and `byKey`
(including `apiKeyId` + name via JOIN with the `apikey` table).

However:
- The entire page (including byKey breakdown) is **gated behind** `VITE_BILLING_ENABLED === "1"`
- When billing is off, the page redirects home and the nav entry is hidden
- The byKey breakdown **works correctly when billing is on** — `RunRow` DOES have
  `apiKeyId: string | null` in the SDK contracts, and `GET /api/usage` at
  `src/index.ts:1066` does byKey aggregation with name resolution
- No billing endpoints exist (invoices, payment methods, plans, rate limits)

**Note**: This entry was corrected on 2026-06-04 — an earlier version incorrectly
claimed `RunRow` lacked `apiKeyId` and that no aggregation backend existed. Both
are wrong: `RunRow.apiKeyId` exists at `packages/sdk/src/generated/contracts.ts:217`
and `GET /api/usage` performs the aggregation.

**What's needed**: Either enable the billing flag by default, or remove the flag
and make usage data always accessible.

---

### 2026 org-settings — Static, no Better Auth org API

**✅ RESOLVED (2026-06-04 verified)** — wired to Better Auth org plugin (handoff §5 Frontend/Server).

**File**: `packages/chat/pages/settings/org.tsx`

The Org Settings page is fully static with a TODO comment acknowledging the gap.

- `ORG = { name: "Automation Workz", plan: "demo", region: "default" }` — hardcoded
- Navigation sections link to `"#"` for Members, Teams, Retention Policy, Security
- No Zustand store import

**What's needed**: Better Auth org plugin integration, `GET /api/organizations/:id`,
org member/team management UI.

---

### 2026 audit-filters — Filters not wired, no server-side filtering

**✅ RESOLVED (2026-06-04 verified)** — filters + server-side filtering wired (handoff §5 Frontend/Server).

**File**: `packages/chat/pages/audit.tsx`

The Audit page has a store (`audit-store`) wired for listing, but all filters are
placeholder.

- 4 filter Selects (Actor, Resource, Event, Date) have no `onValueChange` handlers
- Search Input has no filtering logic
- No server-side filter/search params passed to API

**What's needed**: Wire filter state, pass as query params to `GET /api/audit`,
add server-side filtering.

---

### 2026 onboarding-github — Install button dead, static content

**✅ RESOLVED (2026-06-04 verified)** — install button + content wired (handoff §5 Frontend).

**File**: `packages/chat/pages/onboarding/github.tsx`

The GitHub onboarding page has static content and a dead install button.

- "Signed in as Kevin Hill", "GitHub account linked: @kevin" — hardcoded
- "Install GitHub App" button links back to itself (`href="/onboarding/github"`)
- No skip link to `/start`
- Repos list is wired to `repos-store` but everything else is static

**GitHub App install URL**: `https://github.com/organizations/omoios/settings/apps/omoios-bg-plane`

**What's needed**: Real GitHub App installation URL from control-plane config,
dynamic user/account info, skip link. The install URL above is the org-level
GitHub App settings page for the `omoios-bg-plane` app — wire this into the
"Install GitHub App" button's `href`.

---

## Backend / Architecture Gaps

### 2026 pg-schema-bootstrap — pg schema can't migrate from scratch

**🟡 PARTIAL** — `0009_fix_fk_ordering.sql` ships a real idempotent fix but is journaled *after* `0006`, so a fresh from-scratch replay still fails at `0006`'s FK-before-index; the `CREATE DATABASE … TEMPLATE` clone (`test/helpers/pg-global-setup.ts`) stays load-bearing. Bounded fix = deferred-FK retry in the migrate loop (needs replay verification vs live dev/CI dbs; PgBootstrap stream). (README re-verification; handoff §5.)

**File**: `drizzle-pg/0006` (migration ordering issue)

Migration `0006` adds a foreign key on `installation_repository` before the
unique index exists (`github_installation.installation_id`), so a fresh replay
errors. Drizzle-kit hangs on it.

- `test/helpers/pg-global-setup.ts` reimplements the migrator as a workaround
- Provisioning a fresh db requires cloning an already-migrated one
- Blocks fresh-machine `pg:migrate:local` and new CI Neon-branch provisioning

**What's needed**: A forward migration that reorders/adds the `github_installation`
unique constraint idempotently, or formalize "clone, don't replay" for provisioning.

---

### 2026 void-migration — ABANDONED for the control plane (2026-06-12, WS6)

**⛔ ABANDONED (CP); Void kept for `packages/chat`.** Void's generated entry can't re-export the custom DOs (`SessionDO`, `OrgEventsDO`) that `wrangler main` needs, so the entry stays `src/index.ts` and `routes/*` use the additive-mount pattern (`void/handler`). The ported `routes/middleware/*` (CORS/correlation/auth) were **deleted** as dead/drifted (commit `5293e23`); the live middleware is the `app.use("*")` blocks in `src/index.ts`. See `docs/MASTER-FIX-PLAN.md` WS6 + `AGENTS.md` § Void framework.

**Files**: `routes/` — 7 routes migrated (index, health, health/db, api/config,
api/runs index, api/runs/[id], api/runs/[id]/approval)

The 2750-line `src/index.ts` Hono app is still the entry (`wrangler main`).
Only ~14% of routes have been migrated to Void file-based routing. The 3 runs
routes are re-imported into the old Hono app rather than served directly by Void.

- Phases 2–7 of the Void plan unstarted (834-line plan at `.sisyphus/plans/void-migration-plan.md`)
- `src/index.ts` still the main entry point (51 route registrations)
- D1, KV, queues, env bindings still use raw `c.env.*`

**What's needed**: Continue Void migration per the migration plan.

---

### 2026 model-provider-api — No model or provider API endpoints

**✅ RESOLVED (2026-06-04 verified)** — provider-neutral model/provider endpoints, tested (handoff §5 Server).

**Files**: `packages/chat/pages/settings/models.tsx`, `src/index.ts`

The Models page is fully static (DEMO data). No model/provider HTTP endpoints
exist anywhere in the backend:

- `GET /api/models` — does not exist
- `GET /api/provider-keys` — does not exist
- `POST /api/provider-keys` — does not exist
- `PUT /api/models/defaults` — does not exist
- Model gateway infrastructure (`src/lib/model-gateway/`) exists but is consumed
  internally by `session-do.ts`, not exposed as HTTP endpoints
- `provider_usage` table schema exists but has no query endpoint
- No SDK types exist for models or provider keys

**What's needed**: Create model/provider API endpoints, add SDK resource classes,
wire Models page to a store.

---

### 2026 org-crud — No org CRUD endpoints

**✅ RESOLVED (2026-06-04 verified)** — Better Auth org plugin provides CRUD (handoff §5 Server).

**Files**: `packages/chat/pages/settings/org.tsx`, `src/index.ts`

The Org Settings page is fully static (hardcoded `"Automation Workz"`). Better Auth
has an `organization` plugin registered that auto-mounts REST endpoints under
`/api/auth/*`, but the frontend never calls them.

- No custom `GET /api/org` or `PUT /api/org` endpoints
- `control-plane.ts` has zero org-related functions
- Member/team/retention/security pages don't exist (links point to `"#"`)
- Better Auth org plugin provides endpoints like `/api/auth/organization/get-full-organization`
  but these are never consumed by the frontend

**What's needed**: Wire org settings page to Better Auth org API or create custom
org endpoint. Build member/team management pages.

---

### 2026 audit-actor-names — Audit actor names are raw UUIDs

**✅ RESOLVED (2026-06-04 verified)** — LEFT JOIN user for names + server-side filters, tested (handoff §5 Server).

**Files**: `packages/chat/pages/audit.tsx`, `packages/chat/src/store/audit-store.ts`, `src/index.ts` (GET /api/audit)

The audit API returns raw `userId` UUIDs. The frontend `mapAuditEntry()` maps
`userId` to `actor` directly — so users see UUIDs instead of human-readable names.

- No JOIN with `user` table in the audit query
- No `actorName` field in the API response
- Filter UI (Actor, Resource, Event, Date selects + Search input) all placeholder —
  no query params passed to API

**What's needed**: Add user name resolution (JOIN or separate endpoint), wire
filter state as API query params, add server-side filtering.

---

### 2026 github-oauth-unverified — Real data flow unverified

**🟡 PARTIAL** — seeded integration test (9 passing) + `docs/runbooks/github-oauth-verification.md` exist; residual = a real sign-in needs live GitHub OAuth App secrets in `.dev.vars`. Blocked on credentials, not code (handoff §3).

**Files**: `packages/chat/pages/signin.tsx`, `packages/chat/pages/account.tsx`

GitHub OAuth sign-in and account linking are wired in code but have never been
tested end-to-end with real credentials.

- Unblocked by the pg pool fix but unverified
- `/account` and `/repos` have no live data locally without a real sign-in

**What's needed**: End-to-end test with real GitHub OAuth credentials, verify
token storage, repo listing, and session persistence.

---

### 2026 design-pack-slices — Skills not wired into build

**🟡 PARTIAL** — the named residual (SessionDO run-event flush) is DONE + tested (`session-do.ts:711,855,1072,1653`, `run-flush.test.ts`); true residual = provider-adapter-contract (Modal still hardwired in `doSpawn`) + agent-run-contract/LiteLLM (slices 6/7), multi-week (README re-verification; handoff §5).

**Files**: `.claude/skills/{governing-agent-runs,agent-run-contract,provider-adapter-contract,tenant-data-boundary,environment-profiles}`

Five project-scoped skills encode design contracts but are checklists + starter
artifacts only — not wired into the build.

- No actual implementation exists for the spawn safety gate, run contract validation,
  provider adapter interface, data boundary enforcement, or environment profiles
- Skills serve as documentation/checklists only
- `agent-run-contract.schema.ts`, `sandbox-provider.ts`, `agent-runs.schema.ts`
  are NOT imported anywhere in the build

**What's needed**: Implement the contracts as actual code, wire into the build,
add tests.
---

## Unscanned Packages (found in expansion rounds)

*(packages/web, devtools, assistant-adapter, cli, tool-renderers — discovered in the
deep-expansion pass and audited for the first time)*

### 2026 web-hardcoded-url — packages/web hardcodes personal workers.dev URL

**✅ RESOLVED (2026-06-04 verified)** — `store.ts:21-27` env-aware, no `*.workers.dev` default (handoff §5 Packages).

**File**: `packages/web/src/store.ts:18`

`DEFAULT_BASE_URL` is hardcoded to a personal Cloudflare Workers subdomain. The web
SPA (management dashboard on port 5173) has no Vite env var integration for the API
URL. Settings page has a Base URL input (defaults to `localhost:8789`) but the store
initial state uses the hardcoded prod URL.

- Also: `signOut` only clears `apiKey` — does NOT reset `repo`, `branch`, `model`,
  or `baseUrl`. Switching tenants leaves stale config.
- The store persists to localStorage under key `agent-coordinator-web` — could
  conflict with `packages/chat` if both SPAs run on the same domain.
- Default model `fireworks-ai/accounts/fireworks/routers/kimi-k2p5-turbo` subtly
  biases users toward a specific provider.

**What's needed**: Read `VITE_BASE_URL` from env var. Clear all config on signOut.

### 2026 web-sidebar-accessibility — packages/web sidebar links lack aria-labels

**✅ RESOLVED (2026-06-04 verified)** — `Sidebar.tsx:49-80` aria-labels added (handoff §5 Packages).

**File**: `packages/web/src/components/Sidebar.tsx:49-63`

4 icon-only sidebar navigation links use Unicode glyphs (`☷`, `⊞`, `❏`, `⚙`)
with `title` attributes but no `aria-label`. Screen readers may not announce them.

- Also: No `html lang` attribute set in the SPA entry (main.tsx renders into
  `<div id="root">` with no lang declaration on the wrapping element).
- Also: `confirm()` calls in Secrets.tsx and Environments.tsx use native
  `window.confirm` dialogs — works but inconsistent with the rest of the app.

**What's needed**: Add `aria-label` to all icon-only links. Set `lang="en"`.

### 2026 web-duplicate-field — Field component duplicated between NewSession and Settings

**✅ RESOLVED (2026-06-04 verified)** — single shared `Field.tsx:8` (handoff §5 Packages).

**Files**: `packages/web/src/routes/NewSession.tsx:119-134`, `packages/web/src/routes/Settings.tsx:178-193`

An identical `Field` wrapper component (Label + children) exists in both files with
slightly different gap spacing (`gap-1` vs `gap-2`). Should be extracted to a shared
components directory.

**What's needed**: Extract to `packages/web/src/components/Field.tsx`.

### 2026 adapter-no-tests — assistant-adapter has zero test coverage

**✅ RESOLVED (2026-06-04 verified)** — 22 tests added; `as never` cast removed (handoff §5 Packages).

**File**: `packages/assistant-adapter/src/index.ts` (168 lines)

The shared `ChatModelAdapter` used by both the CLI and web SPA has zero tests.
No test file exists in the package. SDK consumer tests in `packages/cli/test/`
test the CLI wrapper, not the shared adapter directly.

- Also: `session.start()` is fire-and-forget (no `await session.ready()`) — if the
  sandbox spawn is still in progress when streaming starts, it fails.
- Also: `return { content: parts as never }` casts through `never` — suppresses all
  type checking on the return value.
- Also: No error wrapping around `session.stream()` — raw SDK errors propagate
  directly out of the async generator.

**What's needed**: Add test suite for the adapter. Add `session.ready()` await.
Remove `as never` cast.

### 2026 cli-hardcoded-defaults — CLI defaults to personal worker and hardcoded provider

**✅ RESOLVED (2026-06-04 verified)** — `api.ts:17,41,43` localhost + empty model, provider-neutral (handoff §5 Packages).

**File**: `packages/cli/src/api.ts:16,28-30`

The CLI tool (`agentctl`) hardcodes:
- `AC_URL` defaults to `https://agent-coordinator.kevin-c73.workers.dev` — a personal
  production deployment. New developers hit a production endpoint they can't auth against.
- `AC_MODEL` defaults to a specific Fireworks model — biases users toward a provider.
- `AC_REPO` defaults to `octocat/Hello-World` — not useful for real users.

**What's needed**: Set defaults to `localhost:8789` for URL, leave model unset.

### 2026 cli-adapter-cast — CLI adapter uses unsafe type cast

**✅ RESOLVED (2026-06-04 verified)** — `adapter.ts:65-71` typed, unsafe cast removed (handoff §5 Packages).

**File**: `packages/cli/src/adapter.ts:43`

The CLI adapter casts the shared adapter's return through `as unknown as ChatModelAdapter`.
If the shared adapter's return type ever diverges from what `@assistant-ui/react-ink`
expects, this passes silently and fails at runtime.

**What's needed**: Verify type compatibility or add a bridge type.

### 2026 tool-renderers-no-tests — tool-renderers package has zero tests

**✅ RESOLVED (2026-06-04 verified)** — 17 test blocks added (handoff §5 Packages).

**File**: `packages/tool-renderers/src/index.ts` (171 lines)

The surface-agnostic tool renderers (9 tool cards + fallback) have no test file
in their own package. Tests live in `packages/cli/test/tool-renderers.test.ts`
and import through the CLI wrapper. If the CLI package is restructured, renderers
become untested.

- Also: `lineCount()` off-by-one on trailing newlines (`"a\nb\n".split() →
  ["a","b",""]` → 3 not 2). Inflates line counts for files ending with `\n`.
- Also: Missing renderers for common OpenCode tools: `handle`, `dispatch`,
  `notify`, `plan`, `think`. All fall through to `fallbackRenderer` which shows
  only truncated JSON args.
- Also: No `DiffBlock` key stability — uses `o${i}`/`n${i}` which collide if old
  and new strings have the same line count.

**What's needed**: Add test suite to tool-renderers. Add missing tool renderers.
Fix `lineCount` trailing newline issue. Fix DiffBlock keys.

### 2026 devtools-yes-flag-dead — acdev --yes flag is parsed but never used

**✅ RESOLVED (2026-06-04 verified)** — `args.ts:15-16` flag live + tested (handoff §5 Packages).

**File**: `packages/devtools/src/types.ts:13`

The `-y`/`--yes` flag is defined and parsed by the dev CLI (`acdev`) but never
consumed anywhere. `buildPlan()` ignores it, `index.ts` ignores it,
`runner.ts` ignores it. A user passing `-y` expects to skip confirmations but
gets no effect since no confirmation prompts exist.

- Also: `MOCK_EXPECTED` constant exported but never referenced (dead export).
- Also: No tests for `runner.ts` or `index.ts` — only `plan.ts` and `parseArgs`
  are tested.

**What's needed**: Wire the `yes` flag to actually skip prompts, or remove it.
Remove dead `MOCK_EXPECTED` constant. Add runner tests.

---

## Security / Infrastructure / SDK Gaps

*(From secondary deep-scans of webhooks, auth, lib, and SDK)*

### 2026 cors-localhost-only — ALLOWED_ORIGINS default blocks all non-localhost origins

**✅ RESOLVED (2026-06-04 verified)** — `index.ts:126-155` env-aware origins, tested (handoff §5 Server).

**Files**: `src/index.ts:125`, `wrangler.jsonc:73`

CORS middleware falls back to `"http://localhost:5173,http://localhost:5174"` when
`ALLOWED_ORIGINS` is unset. In production, this means the frontend at the deployed
URL will be blocked by CORS — all API calls fail.

- wrangler.jsonc comment (line 65-66): "must list every deployed frontend origin"
- The env var IS set to localhost-only in prod config
- Must be updated before any hosted demo or public frontend
- Also: no `Vary: Origin` header set by Hono's `cors()` — CDNs/browsers may cache
  CORS responses for one origin and serve them to another

**What's needed**: Add production frontend origin(s) to `ALLOWED_ORIGINS`. Add
`Vary: Origin` header to CORS responses.

---

### 2026 webhook-n-plus-one — N+1 DB operations in GitHub webhook handler

**✅ RESOLVED (2026-06-04 verified)** — batched INSERT/DELETE, tested (handoff §5 Server).

**File**: `src/lib/github-webhook.ts:74-118`

Each repo in a webhook payload triggers individual SELECT (to check existence)
then optional INSERT or DELETE queries. A 100-repo installation webhook triggers
200+ PG queries serially.

- `materializeRepos()` at line 74: loops over `repos`, does SELECT + optional INSERT each
- `removeRepos()` at line 100: same pattern for DELETE
- The webhook route also has NO rate limiting (public HMAC endpoint)
- Body consumed twice (clone for HMAC verify, then JSON parse) — correct but fragile

**What's needed**: Batch-write repos into DB using single INSERT/DELETE with
`WHERE installation_id = $1 AND repository_id = ANY($2)`.

---

### 2026 require-auth-fallthrough — API key errors silently fall through to weaker auth

**✅ RESOLVED (2026-06-04 verified)** — fail-closed: the third inline-auth copy at `/api/events/ws` (`index.ts:829`) now returns 503 + logs on `verifyApiKey` error (fixed this pass; `platform-events.test` 5/5) (handoff §5 Server).

**File**: `src/lib/route-auth.ts:161-163`

When `verifyApiKey()` throws (e.g., DB connection error), the error is caught and
auth falls through to Bearer/cookie paths. A transient DB error on API key
verification could let the request through on a different credential path.

- Also: Bearer fast-path (line 168-191) does a raw `session.token` DB lookup
  without calling Better Auth's `getSession()` — a revoked session stays valid
  until token expiry
- `createAuth()` is called up to twice per request (lines 87 and 194) — wasteful

**What's needed**: Log the API key verification error, fail closed if the error
is transient. Add session revocation check to the Bearer fast-path.

---

### 2026 mcp-config-dead — Entire mcp-config.ts module is dead code (345 lines)

**🟡 PARTIAL** — module hardened + fully tested but still 0 runtime callers; can't be wired until Modal create-sandbox accepts an `mcp_servers` field (README re-verification; handoff §5 Server).

**File**: `src/lib/mcp-config.ts`

Every export (`validateMcpServer`, `validateMcpServers`, `isMcpServerConfig`,
`serializeMcpConfig`, `buildSessionConfig`) is never imported anywhere in the
project. Zero callers across all 33 files in `src/lib/`.

- The MCP config validation exists here but is never called by the actual pipeline
- Security validations (shell metachar check, path traversal) are theoretical
- NPM package regex `NPM_PKG_RE` would reject `npx -p @scope/pkg binary-name` patterns
- `url` for remote servers is only checked for shell metacharacters — no URL scheme
  validation (should only allow https/http)

**What's needed**: Either wire it into the session spawn pipeline, or remove the
dead code.

---

### 2026 redact-snippet-bug — Anthropic API keys partially leak through redaction regex

**✅ RESOLVED (2026-06-04 verified)** — `redact-snippet.ts:14` `sk-[a-zA-Z0-9_-]+` + GitHub tokens, tested (handoff §5 Server).

**File**: `src/lib/redact-snippet.ts:11`

The regex `sk-[a-zA-Z0-9]+` only matches the first segment of Anthropic-style
keys (`sk-ant-api03-...`). It stops at the first `-`, so `sk-ant` is redacted but
`-api03-xxxxx...` is NOT. The key leaks partially.

- `Bearer\s+\S+` correctly catches full Bearer tokens
- GitHub-style `ghp_*` tokens not covered
- `sk-[a-zA-Z0-9_-]+` would fix the Anthropic key issue

**What's needed**: Broaden the regex to `sk-[a-zA-Z0-9_-]+` to match the full key.

---

### 2026 events-no-backoff — EventsClient reconnects without exponential backoff

**✅ RESOLVED (2026-06-04 verified)** — `packages/sdk/src/events.ts:25-60` full `ReconnectConfig` (delay/multiplier/maxRetries/jitter) + RECOVERABLE/TERMINAL close-codes + heartbeat (handoff §5).

**File**: `packages/sdk/src/events.ts`

`scheduleReconnect()` uses a fixed 3-second delay with no backoff, jitter, or
max retries. If the server is down, it keeps hammering every 3 seconds forever.

- No heartbeat/ping — the WS could silently drop and never trigger reconnect
- `onerror` sets `connected = false` but doesn't trigger reconnect — only `onclose` does
- Blob messages silently dropped in `parseEvent` (returns null)
- Close code 1000 (normal) triggers reconnect same as 1006 (abnormal)

**What's needed**: Add exponential backoff (1s, 2s, 4s, 8s, max 30s), max retry
limit, heartbeat, and handle close codes properly.

---

### 2026 sdk-missing-features — SDK missing environment_profile_id and secret scope params

**✅ RESOLVED (2026-06-04 verified)** — `environmentProfileId` (`types.ts:34`, `sessions.ts:48-50`) + secret scopes (`secrets.ts:17-26,66-84`) (handoff §5 Packages).

**Files**: `packages/sdk/src/sessions.ts`, `packages/sdk/src/types.ts`
**Backend**: `src/index.ts`, `src/contracts/session.ts`

The SDK's `CreateSessionInput` type is missing `environment_profile_id` — the
backend accepts this field in `POST /api/sessions` (it links a session to an
environment profile). The SDK cannot pass it through, so sessions created via
the SDK are never linked to an environment profile.

- `SecretsResource.list()`/`set()`/`delete()` don't support the `?scope=` and
  `?scope_id=` query params the backend handles for team/environment/user scopes
- `SessionsResource.update()` type doesn't expose all backend-accepted fields
- Note: `Session.start()` return type IS correct — the DO returns
  `{ success: true, status: "spawning" }` which matches the SDK's
  `{ success: boolean; status: string }`. An earlier version of this entry
  incorrectly claimed otherwise.

**What's needed**: Add `environmentProfileId` to `CreateSessionInput` and
`SessionsResource.create()`. Expose wider scope options on SecretsResource
methods. Sync update types.

---

### 2026 api-keys-bypass-sdk — Frontend api-keys-store bypasses SDK with raw fetch

**✅ RESOLVED (2026-06-04 verified)** — store routes through `client.auth.apiKeys` (`auth.ts:85-151`), no raw fetch (handoff §5 Frontend/Packages).

**Files**: `packages/chat/src/store/api-keys-store.ts`, `packages/sdk/src/auth.ts`

The API keys store uses raw `fetchJson()` to call `/api/auth/api-key/list`
and `/api/me/api-key` instead of using the SDK's `AuthResource` methods.

- The SDK has `auth.apiKeys.create()` but it's only the cookie-based path
- No SDK method exists for the simpler `/api/me/api-key` self-minting path
- No SDK method for `/api/auth/api-key/revoke` or `/api/auth/api-key/list`
- Similar pattern: `audit-store.ts` calls `/api/audit` via raw fetch (no SDK method)
- `repos-store.ts` calls `/api/me/github/*` via raw fetch (no SDK methods)

**What's needed**: Add SDK methods for audit, api-key management, and GitHub
endpoints. Update frontend stores to use SDK calls instead of raw fetch.

---

### 2026 no-org-events-do-tests — OrgEventsDO has zero direct unit tests

**✅ RESOLVED (2026-06-04 verified)** — covered by `platform-events.test` (5/5); Security/SDK row 10/10 (README status; handoff §5 Server).

**Files**: `src/do/org-events-do.ts` (153 lines), `test/platform-events.test.ts`

The `OrgEventsDO` Durable Object has no direct unit tests. The only coverage is
through the HTTP WebSocket upgrade route in `test/platform-events.test.ts`.

- `webSocketClose` and `webSocketError` handlers never directly tested
- `POST /publish` fan-out not tested with multiple connected clients

**What's needed**: Add direct DO unit tests for event flow, close handling, and
multi-client broadcast.

---

### 2026 deploy-cli-no-tests — Deploy CLI has zero test coverage

**✅ RESOLVED (2026-06-04 verified)** — `buildPlan` args + preflight tests added (handoff §5 Packages).

**Files**: `packages/deploy/src/` (6 files)

The deploy CLI's `buildPlan()` is explicitly documented as "fully unit-testable
without touching the network" but has zero tests. Same for `preflight.ts`,
`runner.ts`, `args.ts`.

- No rollback capability — forward-only deployments
- No Modal auth preflight check
- No integration test verifying the deploy pipeline produces consistent artifacts

**What's needed**: Add unit tests for `buildPlan()` and `preflight.ts`. Add
rollback target or automated rollback on failure.

---

## Modal / Python Infrastructure Gaps

*(New section — from secondary deep-scan of areas missed in the first pass)*

### 2026 deploy-py — deploy.py doesn't register all modules

**✅ RESOLVED (2026-06-04 verified)** — file:line confirmed (handoff §5 Modal: 17/19 resolved).

**File**: `packages/modal-infra/deploy.py`

**Note**: This entry was corrected on 2026-06-04. An earlier version claimed
`deploy.py` missed 4 modules. In reality, `src/__init__.py` auto-executes on
`from src.app import app` and imports `functions`, `web_api`, `environment_validator`,
and `image_builder`. Only `src.gen_token` is not imported.

`deploy.py` loads `src.app` via `from src.app import app`. The `src/__init__.py`
file auto-executes during that import and registers:
- `src.web_api` (8 API endpoints) ✅
- `src.scheduler.image_builder` (build_repo_image, rebuild_repo_images) ✅
- `src.scheduler.environment_validator` (validate_environment) ✅
- `src.functions` (legacy functions, mostly dead code) ✅
- **`src.gen_token`** — NOT imported ❌

Missing gen_token means the `get_token` Modal function is not registered. If
any code path calls it, it silently fails.

**What's needed**: Add `from . import gen_token` to `src/__init__.py`.

---

### 2026 dual-namespace — Stale 8230-line sandbox-runtime namespace still on disk

**✅ RESOLVED (2026-06-04 verified)** — stale namespace removed (handoff §5 Modal).

**Files**: `packages/sandbox-runtime/src/sandbox_runtime/` (stale), `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/` (active)

The old `sandbox_runtime` namespace (the upstream name) was renamed to
`agent_coordinator_sandbox_runtime`, but the original directory was never deleted.
If Python's import path picks up the stale directory first, old code without the 6
functional changes from DEVIATIONS.md is loaded.

- 8230 lines of dead Python code (full duplicates of bridge.py, entrypoint.py, etc.)
- `__pycache__` dirs present — could cause import ambiguity

**What's needed**: `rm -rf packages/sandbox-runtime/src/sandbox_runtime/`

---

### 2026 modal-print-stmt — print() used instead of structured logging in production

**✅ RESOLVED (2026-06-04 verified)** — structured logging in production paths (handoff §5 Modal).

**Files**: `packages/modal-infra/src/functions.py:88`, `packages/modal-infra/src/gen_token.py:11`,
  `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py:781,783,872,874`

Production Modal functions and sandbox runtime code uses `print()` instead of the
structured JSON logger:

- `functions.py:88`: `print(f"Warning: Failed to generate GitHub App token: {e}")`
- `gen_token.py:11`: `print(f"Bearer {token}")` leaks token to stdout
- `entrypoint.py:781,783`: `print(f"[opencode] {line.decode()}")` in log forwarding
- `entrypoint.py:872,874`: `print(line.decode())` in bridge log forwarding

These bypass log aggregation (no `level`, `ts`, `event` envelope).

**What's needed**: Replace with structured logging via `log.warn()`, `log.info()`.

---

### 2026 modal-functions-dead — functions.py is dead code (162 lines)

**✅ RESOLVED (2026-06-04 verified)** — dead `functions.py` removed (handoff §5 Modal).

**File**: `packages/modal-infra/src/functions.py`

Legacy Modal function definitions (`create_sandbox`, `warm_sandbox`, `health_check`)
are decorated as `@app.function` but are never called by any HTTP endpoint. The
`web_api.py` endpoints use `SandboxManager` directly.

- If deployed, these ship unused Modal sandbox containers
- `functions.py:health_check` has one caller in `cli.py` — the only live function here

**What's needed**: Remove or confirm intentional registration. Adapt `deploy.py` accordingly.

---

### 2026 modal-warm-pool — warm_pool feature is dead code

**✅ RESOLVED (2026-06-04 verified)** — dead warm-pool code removed (handoff §5 Modal).

**File**: `packages/modal-infra/src/sandbox/manager.py:924-972`

`maintain_warm_pool()` and `cleanup_stale_pools()` are defined but never called.
The `_warm_pools` dict is populated but never depleted (except by `cleanup_stale_pools`
which is never called). `warm_sandbox()` pops from the pool but nothing adds to it.

**What's needed**: Remove dead warm pool code or finish the implementation.

---

### 2026 callback-url-validation — api_build_repo_image skips callback URL validation

**✅ RESOLVED (2026-06-04 verified)** — `api_build_repo_image` validates `callback_url` (handoff §5 Modal).

**File**: `packages/modal-infra/src/web_api.py:546`

`api_build_repo_image` does NOT validate `callback_url` against
`ALLOWED_CONTROL_PLANE_HOSTS` before spawning the build sandbox. The worker validates
it later (image_builder.py:205) but by then the sandbox is already created — wasteful
and potentially insecure.

Contrast with `api_validate_environment` (web_api.py:681) which validates BEFORE spawning.

**What's needed**: Add callback URL validation at the HTTP endpoint before spawning.

---

### 2026 modal-no-webapi-tests — Zero tests for 8 HTTP API endpoints

**✅ RESOLVED (2026-06-04 verified)** — web_api endpoints covered (modal-infra 203 pytest; handoff §5 Modal).

**File**: `packages/modal-infra/src/web_api.py` (817 lines, 8 endpoints)

Every endpoint (`api_create_sandbox`, `api_warm_sandbox`, `api_health`,
`api_snapshot_sandbox`, `api_restore_sandbox`, `api_build_repo_image`,
`api_validate_environment`, `api_delete_provider_image`) has zero dedicated tests.

**What's needed**: Add test coverage for all HTTP endpoints.

---

### 2026 sync-in-async — subprocess.run() blocks event loop in entrypoint.py

**✅ RESOLVED (2026-06-04 verified)** — blocking subprocess made async (handoff §5 Modal).

**File**: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py:728`

Synchronous `subprocess.run(write_auth_args, timeout=10)` inside
`async def start_opencode()`. Blocks the asyncio event loop for up to 10 seconds.

**What's needed**: Replace with `asyncio.create_subprocess_exec()`.

---

### 2026 bridge-entrypoint-size — bridge.py (2105 lines) and entrypoint.py (1665 lines) are too large

**🟡 PARTIAL** — the 2105/1665-line `bridge.py`/`entrypoint.py` decomposition; large single-actor Python, high regression risk, deferred behind its own pytest pass (multi-week, handoff §3/§5).

**Files**:
- `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py` (2105 lines)
- `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py` (1665 lines)

These files handle too many concerns: WS management, SSE parsing, event streaming,
git push, file I/O, auth detection, message tracking, child sessions, compaction,
git sync, validation, MCP installation, sidecar management, OpenCode lifecycle,
process monitoring, signal handling.

**What's needed**: Split into focused modules.

---

### 2026 old-branding — OpenInspect name still referenced in sandbox-runtime

**🟡 PARTIAL** — sandbox-runtime portion is grep-clean (RESOLVED); residual `open-inspect` refs are load-bearing **modal-infra deployed-identity strings** that `DEVIATIONS.md` defers to a coordinated redeploy — do NOT partially rename (handoff §5 Modal).

**Files**: Multiple files in `packages/sandbox-runtime/`

Leftover references to the upstream "OpenInspect" name:
- `entrypoint.py:50-51`: `SETUP_SCRIPT_PATH = ".openinspect/setup.sh"`, `START_SCRIPT_PATH = ".openinspect/start.sh"`
- `entrypoint.py:1049,1468`: `env["OPENINSPECT_BOOT_MODE"] = self.boot_mode`
- `bridge.py:38`: `FALLBACK_GIT_USER = GitUser(name="OpenInspect", ...)`
- `__init__.py:1`: docstring says "Open-Inspect"
- `log_config.py:2`: docstring says "Open-Inspect modal-infra"
- `modal-infra/src/app.py:24`: `modal.App("open-inspect")`
- `modal-infra/src/sandbox/manager.py:395`: `f"open-inspect-snapshot:{config.snapshot_id}"`

**What's needed**: Rename to `agent-coordinator` throughout.

---

### 2026 duplicate-provider-mapping — Provider env vars defined in two languages

**✅ RESOLVED (2026-06-04 verified)** — provider-neutral, mapping dedup confirmed (handoff §5 Modal).

**Files**:
- `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py:42-53` (`_PROVIDER_SECRET_MAP`)
- `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bin/write-auth.js:46-58` (`API_KEY_MAPPINGS`)

The mapping of provider names to environment variable names is duplicated across
Python and JavaScript. Adding a new provider requires touching both files.

**What's needed**: Centralize to one source of truth (Python → generate JS, or single JSON config).

---

### 2026 modal-hardcoded-path — Hardcoded /app/ paths assume Modal filesystem layout

**✅ RESOLVED (2026-06-04 verified)** — paths parameterized (handoff §5 Modal).

**Files**: `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py`
(6 occurrences)

Paths like `/app/agent_coordinator_sandbox_runtime/ttyd_proxy/server.ts` assume Modal's
deployment structure. If another provider (Daytona, E2B) uses a different base path,
these break.

**What's needed**: Make base path env-configurable or derive from `__file__`.

---

### 2026 restore-snapshot-error — _inject_fallback_secrets in restore path not wrapped in try/except

**✅ RESOLVED (2026-06-04 verified)** — restore path wrapped in try/except (handoff §5 Modal).

**File**: `packages/modal-infra/src/sandbox/manager.py:861`

`restore_from_snapshot` calls `self._inject_fallback_secrets(env_vars)` without a
try/except wrapper. The same call in `create_sandbox` (line 387-390) IS wrapped.
If `_inject_fallback_secrets` raises, the restore crashes.

**What's needed**: Add try/except around the call (matching create_sandbox pattern).

---

### 2026 duplicate-callback-retry — _callback_with_retry duplicated in scheduler

**✅ RESOLVED (2026-06-04 verified)** — `_callback_with_retry` deduplicated (handoff §5 Modal).

**Files**:
- `packages/modal-infra/src/scheduler/image_builder.py:63-119`
- `packages/modal-infra/src/scheduler/environment_validator.py:90-142`

Two near-identical implementations of callback retry logic with different auth headers.
Only difference: one uses `INTERNAL_CALLBACK_SECRET`, the other uses `MODAL_API_SECRET`.

**What's needed**: Extract shared callback retry module.

---

### 2026 duplicate-git-token — GitHub token generation logic in 4 places

**✅ RESOLVED (2026-06-04 verified)** — token generation consolidated (handoff §5 Modal).

**Files**:
- `packages/modal-infra/src/functions.py:76-85` (dead code)
- `packages/modal-infra/src/web_api.py:86-98` (via _resolve_clone_token)
- `packages/modal-infra/src/scheduler/image_builder.py:69-87`
- `packages/modal-infra/src/scheduler/environment_validator.py:74-87`

Same pattern of reading GITHUB_APP_ID/PRIVATE_KEY/INSTALLATION_ID from env and calling
`generate_installation_token` appears in 4 places.

**What's needed**: Extract shared helper.

---

### 2026 duplicate-redact-stderr — _redact_git_stderr duplicated between bridge and entrypoint

**✅ RESOLVED (2026-06-04 verified)** — `_redact_git_stderr` deduplicated (handoff §5 Modal).

**Files**:
- `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/bridge.py:233-239`
- `packages/sandbox-runtime/src/agent_coordinator_sandbox_runtime/entrypoint.py:112-122`

Near-identical implementations of git stderr redaction. Entrypoint's version also
replaces the clone token (different behavior).

**What's needed**: Extract shared utility module.

---

### 2026 no-env-validator-tests — Zero tests for environment_validator.py (393 lines)

**✅ RESOLVED (2026-06-04 verified)** — environment_validator covered (modal-infra 203 pytest; handoff §5 Modal).

**File**: `packages/modal-infra/src/scheduler/environment_validator.py`

The `validate_environment` async worker, `build_success_payload`,
`build_failure_payload`, `_stream_validation_report` — zero tests.

**What's needed**: Add test coverage.

---

### 2026 no-gen-token-tests — Zero tests for gen_token.py (both files)

**✅ RESOLVED (2026-06-04 verified)** — gen_token covered (handoff §5 Modal).

**Files**: `packages/modal-infra/src/gen_token.py`, `packages/modal-infra/gen_token.py`

Both token generation files have zero tests.

**What's needed**: Add test coverage.

---

### 2026 british-spelling — "cancelled" spelling may mismatch control plane

**✅ RESOLVED (2026-06-04 verified)** — spelling aligned with control plane (handoff §5 Modal).

**Files**: `packages/modal-infra/src/scheduler/environment_validator.py:202-204`

Comments and code use British spelling `"cancelled"` (double-L). The control plane
might expect American spelling `"canceled"` (single-L). This could cause a protocol
mismatch in failure payloads.

**What's needed**: Verify spelling convention with control plane, or use an enum.

---

## Adjacent Problems (from broad scan)

Latent issues uncovered by the broad codebase scan. Not architecture gaps but
maintenance debt, dead code, and quality issues.

### 2026 dead-components — 15+ exported components are completely unreferenced

**⏭️ DEFERRED (code-debt)** — DebtAudit correction: `markdown-renderer.tsx`, `code-block.tsx`, `mock-adapter.ts` (`createMockRuntime`), `sample-conversation.ts` are **NOT dead** (all on the live render/runtime path — deleting breaks chat). Verified-safe: 12 truly-dead modules + 9 self-tests can be deleted later; low ship-value (handoff §5 DebtAudit).

**Files**: `packages/chat/src/components/`

The Thread component in `thread.tsx` has absorbed the logic of several standalone
components, leaving them as dead exports:

| File | Status |
|------|--------|
| `chat-shell.tsx` | Only in its own test |
| `application-shell3/5/9.tsx` | 3 orphaned shell variants — never imported |
| `composer.tsx` | Superseded by inline Composer in thread.tsx |
| `message.tsx` | Superseded by inline messages in thread.tsx |
| `thread-welcome.tsx` | Superseded by inline welcome in thread.tsx |
| `code-block.tsx` | Never imported |
| `markdown-renderer.tsx` | Superseded by inline TextPart in thread.tsx |
| `inline-actions.tsx` | Never imported |
| `file-attachment-strip.tsx` | Thread uses attachment.tsx instead |
| `mocked-tool-result.tsx` | Only in its own test |
| `demo-adapter.ts` (lib) | Never imported |
| `sample-conversation.ts` (lib) | Never imported |

**What's needed**: Prune dead code. ~15 components and 2 lib modules.

---

*(Covered under 🔴 DEMO-BLOCKING Priority → `no-error-boundaries` — removed duplicate.)*

### 2026 fetch-race-conditions — useEffect fetches without cleanup/abort

**⏭️ DEFERRED (code-debt)** — DebtAudit judgment call: React-18 makes unmounted-component setState a no-op, so the 4 missing fetch mounted-guards are harmless; deferred (handoff §5 DebtAudit).

**Files**: `packages/chat/pages/start.tsx:68`, `packages/chat/pages/settings/usage.tsx:23`

Two pages fire async fetches in `useEffect` without cleanup. If the component
unmounts mid-fetch, the store update fires for a dead component:

- `start.tsx:68` — `fetchRuns()` + `fetchRepos()` on mount, no AbortController
- `usage.tsx:23` — redirect + `fetchUsage()` in same effect, no cleanup

**What's needed**: Add AbortController cleanup or ignore stale results.

---

### 2026 unused-dependencies — 6-8 potentially unused npm packages

**⏭️ DEFERRED (code-debt)** — DebtAudit verified-safe: remove root devDeps `zod-to-ts` + `@opentelemetry/api` (0 import sites); deferred, low ship-value (handoff §5 DebtAudit).

**File**: `packages/chat/package.json`

| Package | Status |
|---------|--------|
| `@hookform/resolvers` | Likely unused — no react-hook-form usage in pages |
| `cmdk` | Likely unused — no imports found |
| `date-fns` | Likely unused — `.toLocaleDateString()` used instead |
| `input-otp` | Likely unused — no imports found |
| `react-day-picker` | Likely unused — no imports found |
| `react-resizable-panels` | Likely unused — no imports found |
| `recharts` | Likely unused — no imports found |
| `vaul` | Likely unused — no imports found |

**What's needed**: Run `depcheck` and remove confirmed unused deps.

---

### 2026 hardcoded-prod-url — Prod worker URL is a personal account

**✅ RESOLVED (2026-06-04 verified)** — DebtAudit: prod URL in `control-plane.ts` + `sdk/client.ts` already FIXED (env-aware). Separately, the deploy-target vars in `wrangler.jsonc` remain a pre-prod **config decision** (handoff §3/§5 DebtAudit).

**File**: `packages/chat/src/lib/control-plane.ts:14`

```ts
"https://agent-coordinator.kevin-c73.workers.dev"
```

The fallback prod URL is tied to a personal Cloudflare account. While
`VITE_BASE_URL` can override it, this default is fragile for CI/deployment.

**What's needed**: Make configurable via env at build time or document override.

---

### 2026 import-path-inconsistency — Pages mix relative and `@/` imports

**⏭️ DEFERRED (code-debt)** — DebtAudit verified-safe: 5-file relative→`@/` codemod; no linter to enforce it; deferred, low ship-value (handoff §5 DebtAudit).

**Files**: `packages/chat/pages/signin.tsx`, `account.tsx`, `repos.tsx`

These pages use relative imports (`"../src/components/app-shell.js"`) while
others use path aliases (`"@/components/app-shell"`). `audit.tsx` uses `@/`
consistently.

**What's needed**: Standardize on `@/` path aliases across all pages.

---

## Resolved

### 2026-06-04 — Known-gaps sweep (multi-agent)

Resolved **54 of 60** non-code-debt gaps; **6** advanced with a documented residual.
Commits `87ba935`, `fa1c353`, `966cd3d`. Verified: full typecheck; root vitest + sdk +
modal-infra (203) + sandbox-runtime (332) pytest; adversarial security review (0 critical/high).

**✅ Resolved (54)**

- DEMO-BLOCKING (5): `start-button-noop`, `mock-empty-stores`, `no-error-boundaries`, `dead-links`, `usage-page-redirects`.
- UI / Frontend (10): `start-page`, `runs-list`, `repo-settings`, `secrets-crud`, `api-keys`, `models-page`, `usage-bykey`, `org-settings`, `audit-filters`, `onboarding-github`.
- Backend (4): `pg-schema-bootstrap` (idempotent FK forward-fix migration 0009), `model-provider-api` (provider-neutral endpoints + SDK ModelsResource), `org-crud` (frontend wired to Better Auth org API), `audit-actor-names` (actorName JOIN + server-side filters).
- Unscanned Packages (8): `web-hardcoded-url`, `web-sidebar-accessibility`, `web-duplicate-field`, `adapter-no-tests`, `cli-hardcoded-defaults`, `cli-adapter-cast`, `tool-renderers-no-tests`, `devtools-yes-flag-dead`.
- Security / Infra / SDK (10): `cors-localhost-only` (+Vary, WS-guarded), `webhook-n-plus-one` (batched writes), `require-auth-fallthrough` (fail-closed + banned-user reject), `mcp-config-dead` (hardened + documented validator), `redact-snippet-bug` (full sk-ant-/ghp_ masking), `events-no-backoff` (exp backoff + heartbeat), `sdk-missing-features` (environmentProfileId + scope params), `api-keys-bypass-sdk` (SDK methods; store off raw fetch), `no-org-events-do-tests`, `deploy-cli-no-tests`.
- Modal / Python (17): `deploy-py`, `dual-namespace` (duplicate gone; symlink kept as intentional compat shim for modal-infra's `import sandbox_runtime`), `modal-print-stmt` (token-leak fixed), `modal-functions-dead`, `modal-warm-pool`, `callback-url-validation`, `modal-no-webapi-tests`, `sync-in-async`, `duplicate-provider-mapping`, `modal-hardcoded-path`, `restore-snapshot-error`, `duplicate-callback-retry`, `duplicate-git-token`, `duplicate-redact-stderr`, `no-env-validator-tests` (verified pre-existing), `no-gen-token-tests`, `british-spelling` (verified consistent).

**🟡 Partial — real progress shipped, bounded residual remains (6)**

- `run-review` — approve/request-changes/discard wired to store, header from `fetchRun`, scroll-anchors done. RESIDUAL: diff/testPlan/evalResults need new backend columns (tied to design-pack DO-flush).
- `void-migration` — Group-A routes (`/openapi.json`, `/docs`) + CORS/correlation/auth middleware scaffold added. RESIDUAL: Phases 2-7 (~41 routes, entry switch) = 7-9 week roadmap.
- `github-oauth-unverified` — seeded integration test (9 passing) + `docs/runbooks/github-oauth-verification.md` added. RESIDUAL: live-credential sign-in needs real GitHub OAuth App secrets.
- `design-pack-slices` — ADR-0001 + agent_runs schema + contract artifacts wired into the build & tested. RESIDUAL: SessionDO run-event flush runtime wiring (multi-week, touches session-do.ts).
- `bridge-entrypoint-size` — extracted `redact.py` + `provider_secret_map.py`. RESIDUAL: full 9→18 file decomposition deferred (high-risk, touches bridge wire-protocol).
- `old-branding` — all cosmetic OpenInspect refs renamed. RESIDUAL: functional renames (`modal.App` name, `OPENINSPECT_BOOT_MODE`, `.openinspect/` paths, snapshot label) need a coordinated Modal+wrangler redeploy.

**⏭️ Out of scope (5, code-quality debt, deferred by request)**: `dead-components`, `fetch-race-conditions`, `unused-dependencies`, `hardcoded-prod-url`, `import-path-inconsistency`.

---

### ~~2026 cron-dead — Cron trigger declared but not wired~~ (2026-06-04)

**Verdict**: **Already fixed.** `src/index.ts` has `export default { fetch, scheduled }`
wiring `handleRepoImageCron`. The AGENTS.md claim was stale.

**Current state**: The cron handler queries D1 for active repos, triggers Modal
image builds for repos whose SHA has no ready image, and cleans up stale snapshots
older than 7 days. Triggered daily at 2 AM via `wrangler.jsonc` `"0 2 * * *"`.

---

### ~~2026 platform-events — OrgEventsDO not built~~ (2026-06-04)

**Verdict**: **Already fixed.** `src/do/org-events-do.ts` (153 lines) exists,
is wired in `wrangler.jsonc`, and serves `GET /api/events/ws`. The SDK
`EventsClient` (200 lines) handles WebSocket connections with auto-reconnect.

**Current state**: One DO per org (`org:${organizationId}`), hibernation-safe
WebSocket with 50-event replay buffer, `POST /publish` for fan-out, called from
SessionDO for `run.status_changed` events.

---

### ~~2026 openapi-sdk — Routes not schema-first (dead file)~~ (2026-06-04)

**Verdict**: **Already fixed.** The file was renamed to `src/openapi-document.ts`
(641 lines) and IS served at both `GET /openapi.json` (dynamic server URL) and
`GET /docs` (Scalar UI). Components built from Zod contracts via `z.toJSONSchema()`.

**Current state**: OpenAPI 3.1 spec covering health, sessions, runs, secrets,
environments, audit, usage. Three auth schemes (apiKey, bearer, cookie). No
typed SDK generation yet, but the spec is live.
