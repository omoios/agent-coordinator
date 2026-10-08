# Front-end Completion & Defect Audit — `packages/chat`

> Generated: 2026-06-04
> Scope: `packages/chat/` (Void React SPA). Defect/completion view — what is **broken, dead, or missing**, prioritized for finishing + testing.
> Companion doc: `.sisyphus/plans/chat-ui-data-audit.md` (data→API mapping reference). This doc is the **action/triage** layer; that doc is the **endpoint** layer. Cross-references use `[data-audit §N]`.

---

## 0. TL;DR — the five things blocking a real end-to-end test

1. **Split-brain auth (root cause of "backend doesn't work").** Two incompatible client auth paths in one SPA; SDK-backed pages go dark for a normally signed-in (cookie) user. §1.
2. **No route guard / redirects.** Nothing gates protected pages; root `/` never funnels to signin/start. §2.
3. **Auth screen renders full app chrome.** `signin.tsx` wraps the card in `<AppShell>` → sidebar on the login screen. §3.
4. **The demo funnel is severed.** Start's primary CTA is inert; runs list + review are hardcoded; approve/reject is toast-only. §4.
5. **Stale docs.** README guardrails are fiction; AGENTS.md + the data-audit's "missing" claims are wrong (`/api/usage` and `OrgEventsDO` now exist). §7.

---

## 1. Split-brain auth — THE root cause `[CRITICAL]`

Two client auth mechanisms coexist and do not interoperate:

| Path | Transport | Built from | Stores / pages |
|---|---|---|---|
| **Cookie** | `fetch(..., { credentials: "include" })` via `src/lib/control-plane.ts` | session cookie | repos-store, audit-store, api-keys-store → **repos, audit, api-keys, account, signin, onboarding** |
| **API-key** | `@agent-coordinator/sdk` → `client.ts:92` sets **only** `x-api-key`, no cookie | build-time `import.meta.env.VITE_API_KEY` | runs-store, secrets-store, sessions-store, usage-store, environments-store → **runs, secrets, sessions/chat-real, usage, environments, start** |

**Why it breaks:** the SDK client *requires* an `apiKey` to even construct (`client.ts:58` throws without one) and never sends the cookie (`client.ts:90-96`). The five SDK stores read `import.meta.env.VITE_API_KEY` at call time (e.g. `runs-store.ts:22-28`, `sessions-store.ts:26-32`, `secrets-store.ts:26-32`, `usage-store.ts:17-22`; `environments-store.ts:71-80` via `getChatConfig().real.apiKey`). With no build-time key — the normal interactive case — `getSdkClient()` returns `null` and every fetch **silently returns empty** (`runs-store.ts:53-56`).

**Observable symptom:** sign in via browser → repos / account / audit / api-keys populate (cookie); runs / secrets / sessions / usage / environments stay blank (no key). `start.tsx` shows the seam: `fetchRepos()` works, `fetchRuns()` returns nothing.

**Chat real-mode has the same wall:** `real-adapter.ts:18-23` throws without `opts.apiKey` (← `config.ts:54` ← `VITE_API_KEY`). `layout.tsx:24-33` only `.connect()`s the EventsClient when `apiKey && VITE_CHAT_MODE==="real"`. So live chat + live events are also dark for a cookie user.

**Backend is NOT the blocker:** `requireAuth` accepts cookie OR `x-api-key` on all these routes. The gap is purely client-side.

**Fix directions (pick one, decide in §8):**
- (a) Teach the SDK a cookie/`credentials:"include"` mode (make `apiKey` optional; when absent, send credentials). Smallest blast radius for the browser.
- (b) After signin, mint an API key (`POST /api/me/api-key` already wired in `api-keys-store.ts:184-185`) and inject it into the SDK + config at **runtime** (replace build-time `VITE_API_KEY` with a runtime setter; `config.ts` already has `setChatMode(...)`). Heavier; leaks a long-lived key into the browser.

---

## 2. No route guard / redirects `[CRITICAL]`

- No `packages/chat/middleware/`, no `routing.*` in `void.json` (only target/head/worker config), no auth gate in `pages/layout.tsx` (it only wires cross-tab sync + EventsClient).
- Every protected page renders regardless of session. Only `account.tsx` degrades to a "go sign in" card; chat/start/runs/settings/audit just render empty or demo.
- Redirects that DO exist: signin→`/account` (`signin.tsx:57`), account sign-out→`/signin` (`account.tsx` handler), `/settings/usage`→`/` when billing off (`usage.tsx:25`).
- Root `/` = chat page; never redirects to signin or start. No landing/funnel.
- **Missing:** unauthenticated → `/signin`; authenticated-on-`/signin` → app; a chosen post-login landing (currently `/account`, likely should be `/start` or `/`); deep-link preservation; a 404/catch-all route.

## 3. Auth screen renders full chrome `[HIGH]`

- `signin.tsx:79` wraps the whole card in `<AppShell title="Sign in">`. `AppShell` (`app-shell.tsx:193`) **always** renders the sidebar + header; no bare/auth variant.
- Fix: a `chromeless` prop on AppShell, or render signin (and a future 401/“signed-out” state) without it.
- Note: `void.json:7` hardcodes `htmlAttrs.class:"dark"` even though `layout.tsx` mounts `next-themes` `ThemeProvider` — there is no theme toggle anywhere; the provider is effectively inert. (Design-adjacent; flag only.)

## 4. Dead actions / severed demo funnel `[HIGH]`

| Location | Defect |
|---|---|
| `start.tsx:171` | **"Start task" button has no `onClick`.** Task/repo/env/mode collected, never used. Funnel dies at step 1. No session creation. |
| `runs/index.tsx:99` | Table hardwired to `DEMO_RUNS`; never touches `useRunsStore`. Filter `Select`s (`:62-78`) have no `onValueChange`; search `Input` (`:81`) no state. "Export report" / "Fork run" (`:199-200`) no handler; artifacts → `href="#"`. |
| `runs/[id]/review.tsx` | 100% hardcoded via `findRun()` + module consts: title always "Fix checkout session expiry" (`:103`), static diff (`:158-163`), changed files → `href="#"` (`:140`). **"Approve Draft PR" (`:228`) is a fully dead button — no handler at all** (not even a toast). "Discard"/"Rerun Tests" (`:232-233`) no handler. "Request Changes" (`:229`) opens a dialog whose "Send to Agent"→`sendToAgent()` (`:92-95`) is `toast.success` only. Nothing ever calls `runsStore.approveRun`. In real mode every id 404s (demo ids only). |
| `settings/secrets.tsx` | Reads store (`fetchSecrets`) but every page mutation is dead: "Add" (`:108`), "Add secret"/"Use mock"/"Skip Stripe tests" (`:132-138`), scope `Select` (`:96`), search `Input` (`:107`), plus detail-sheet Update/Rotate/Disable/Delete/Test/View-usage (`:254-271`). secrets-store has 5 mutators; **4 are never called** (`setSecret`/`deleteSecret`/`addSecret`/`removeSecret`); only `updateSecret` is wired — and only via the SSE handler in `layout.tsx:108-110`, never from the page. |
| `settings/api-keys.tsx` | Create flow fully wired (good), but **no revoke UI** — imports `createKey`/`fetchKeys`/`clearError`, not the store's `revokeRemoteKey` (dead method). |
| `settings/org.tsx:38-54` | Members/Teams/Retention/Security rows → `href:"#"`. Org is hardcoded `{name:"Automation Workz", plan:"demo"}` (`:25-29`), not from session. |
| `settings/models.tsx` | 100% static (`DEMO_PROVIDER_KEYS`/`DEMO_MODEL_DEFAULTS`); add-key/save-defaults do nothing; no backend exists. |
| `audit.tsx:24-26` | Filter arrays decorative — `Select`s have no `onValueChange`; store fetch works but no server-side filter params. |
| `onboarding/github.tsx` | "Signed in as Kevin Hill" / "@kevin" / "autoworkz" hardcoded (`:63-83`). **"Install GitHub App" links to `/onboarding/github` (itself)** (`:90`) — should be the GitHub App install URL. |
| `repos/[id]/settings.tsx` | PermissionsTab state is local-only; "Save Rules"→`toast.success` (`:291`), "Run Policy Check"→toast (`:296`). No repo-policy backend. Evals/Memory tabs "coming soon". |

## 5. Static-only pages in real mode (data gaps)

These render demo data even in real mode (cross-ref `[data-audit §6]` for the exact endpoint each needs): runs/index, runs/review, start (partial — repos live, runs/funnel dead), secrets (store wired, mutations dead), models (no backend), org (partial), audit (store wired, filters dead). The data-audit's §12 table is the canonical effort/priority list for *data wiring*; this doc adds the *interaction* defects above.

## 6. Newly surfaced gaps (not in prior audits)

- **Message persistence / session restore.** Chat state is localStorage-only (`useChatStore`); on reload in real mode the SDK Session is lost → next turn forks a new session. No `GET /api/sessions/:id/messages` restore. `[data-audit §7.1, §12 HIGH]`
- **Attachments are stubs** (`ComposerAttachments`/`AddAttachment`/`UserMessageAttachments` return `null`); `POST /api/sessions/:id/files` exists, unwired. `[data-audit §2]`
- **No thread-list / multi-session sidebar** — chat is single-session; `GET /api/sessions` exists. `[data-audit §12 HIGH]`
- **No theme toggle** despite `next-themes` provider + forced dark in `void.json`.
- **Reset-demo button** only renders in demo mode (`index.tsx:50`); fine, but there's no "new chat" in real mode.
- **`application-shell3/5/9.tsx`** are unused reference components shipping in the bundle.

## 7. Stale documentation `[MEDIUM]`

- `packages/chat/README.md` — guardrails ("no auth, no sidebar, single-page") are false; app is a multi-page authed console.
- Root `AGENTS.md` "Known gaps": claims `/api/usage` missing (it exists, `src/index.ts:1066`) and `OrgEventsDO`/`/api/events/ws` missing (both exist: `src/do/org-events-do.ts`, `wrangler.jsonc:40`, route `src/index.ts:741`).
- `chat-ui-data-audit.md` §6.11/§12 say no usage API / no events backend — now both exist; only the **client wiring** (gated behind §1) is missing.

## 8. Open decisions (need a call before building)

1. **§1 fix:** SDK cookie-mode (a) vs runtime-minted API key (b). Recommend **(a)** for the browser (no long-lived key in JS), keep api-key path for programmatic SDK users.
2. **Post-login landing:** `/start` (task funnel) vs `/` (chat). 
3. **Models/Org backends:** build real provider-key + org/members APIs, or ship honest "coming soon" stubs for this pass.

## 9. Prioritized completion plan (maps to the 6 parallel work clusters)

| # | Cluster | Core work | Files (owner-serial = hotspot) |
|---|---|---|---|
| 1 | **Auth data plane** | Resolve §1; runtime key/cookie into SDK + EventsClient + chat real-mode | `sdk/client.ts`, `config.ts`, `layout.tsx`, 5 SDK stores, `real-adapter.ts` |
| 2 | **Routing & shell** | §2 guard/redirects, §3 chromeless signin, post-login landing, 404 | `app-shell.tsx`, `layout.tsx`, `signin.tsx`, new `middleware/` |
| 3 | **Runs funnel** | §4 Start→session, runs list store, review real data + approve/reject | `start.tsx`, `runs/index.tsx`, `runs/[id]/review.tsx`, runs-store |
| 4 | **Secrets / keys / env** | §4 secrets mutations, api-key revoke, environments wiring | `settings/secrets.tsx`, `settings/api-keys.tsx`, env store |
| 5 | **Org / models / audit / usage** | org from session, dead `#` links, audit filters, models stub-or-build | `settings/org.tsx`, `settings/models.tsx`, `audit.tsx`, `usage.tsx` |
| 6 | **Chat surface** | message persistence/restore, attachments, thread-list, new-chat | `chat-store.ts`, `chat-runtime-store.ts`, attachment components |

> Merge-safety: clusters touch mostly disjoint files. Shared hotspots — `app-shell.tsx`, `layout.tsx`, `config.ts`, `sdk/client.ts` — are reserved for serial wiring by the orchestrator after the disjoint work lands.

---

## 10. Adjacent findings (parallel sweep)

> Populated from 6 parallel cluster audits (2026-06-04). All known defects in §1–§7 were **confirmed** (two corrected — see §4 updates). Below = the **adjacent / newly-found** defects, by cluster, HIGH-first. `sev` ∈ CRIT/HIGH/MED/LOW.

### 10.0 Cross-cutting (every cluster hit these)

- **Runtime key injection is architecturally impossible today** `[sharpens §1/§8]`. The 4 data-plane stores (runs/secrets/sessions/usage) read `import.meta.env.VITE_API_KEY` **and** `VITE_CHAT_MODE` *directly at build time*; `config.ts:78 setChatMode()` only mutates `currentConfig`, which these stores never read, and `config.ts:87 getChatMode()` prefers the env var over `currentConfig.mode`. So fix-direction (b) "mint + inject a key at runtime" requires first refactoring all stores to read `getChatConfig().real.apiKey` / `getChatMode()` (as `environments-store` already does). **HIGH.**
- **EventsClient cannot use cookies at all** — browser WS can't set an `x-api-key` header; `events.ts:110` auths only via `?key=` query. So fix-direction (a) "SDK cookie mode" does **not** fix live events unless the WS handshake also accepts a cookie/short-lived query token. **HIGH.**
- **Minted key is a dead end** — `api-keys.tsx:141` only `setCreatedKey()` for display; nothing persists it or calls `setChatMode`. The one post-login mint path doesn't enable real mode. **HIGH.**
- **All 5 SDK pages swallow errors** — `start/secrets/usage/repos[id]` destructure only `{data, fetch}`, never `error`; stores set `error` but no page toasts it (contrast `api-keys.tsx` which does). A 401/expired key shows a blank page, not a notice. **MED.**
- **`zustand persist` masks the empty state** — runs/secrets/sessions/api-keys/environments persist to localStorage; stale (or prior *demo-mode*) rows rehydrate and render before/over a failed real fetch. `api-keys` & `environments` demo data can survive into a real session; audit entries cache org data at-rest (cross-account leak risk on shared machines). **MED.**
- **Divergent base URLs** — the 4 env-var stores default to the SDK `DEFAULT_URL` = **prod worker** (`client.ts:10`); `environments-store:78` falls back to `controlPlaneUrl()` = localhost. In dev with a key but no `VITE_BASE_URL`, 4 stores hit prod while environments hits local. **MED.**
- **Dead code** shipping in the bundle: `application-shell3/5/9.tsx`, `mock-adapter.ts`/`createMockRuntime` (live mock path emits a canned string, never the fixtures), `demo-adapter.ts`, legacy `MessageRenderer.tsx`+`message.tsx`, standalone `composer.tsx`, `file-attachment-strip.tsx`. **LOW.**

### 10.1 Auth data plane
- `getChatMode()` prefers `VITE_CHAT_MODE` over runtime config → real mode is effectively build-time-only even via `setChatMode` — **HIGH**.
- `me()` is never called anywhere → no preflight key validation; invalid/expired key fails silently on first `list()` — **MED**.
- `environments-store` leaves stale `profiles` on a real-mode 401 (catch sets only `{loading,error}`, never clears data) — **MED**.
- Doc drift: README/`client.ts` comment say keys mint at `/api/auth/api-key/create`, real route is `/api/me/api-key` (`src/index.ts:230`, needs `keys:mint` scope — verify cookie sessions carry it) — **LOW**.
- No test covers the apiKey-absent data path, the error→toast gap, or runtime key injection — **untested**.

### 10.2 Routing & shell
- **SSR renders full protected chrome for everyone** (no server auth) → logged-out users get a flash of the whole nav+shell before any client check; makes the split-brain look like "working app, empty pages" — **HIGH**.
- **Signed-out deep-link** to repos/runs/secrets/audit/api-keys → page mounts, fires its fetch, only flips to an inline error card; never redirects to `/signin` (only `usage.tsx:23` implements the redirect-guard pattern) — **HIGH**.
- No 404 / catch-all route (unknown paths hit CF default, not a branded page) — **MED**.
- No sign-out in the sidebar — only on `/account` — **MED**.
- `NavKey` includes `"onboarding"` but NAV has no such item → `/onboarding/github` is orphaned (active highlights nothing, never linked, OAuth lands on `/account`) — **MED**.
- OAuth/link `callbackURL` hardcoded `${origin}/account`; provider error/denied query params unhandled → silent no-op on failure — **MED**.
- Signed-in user on `/signin` sees an "Already signed in" card instead of redirect — **LOW**.
- Three product names in the shell: header "Agent Platform", footer "Automation Workz · demo", signin "Workz" — **LOW**.

### 10.3 Runs funnel
- **No `POST /api/runs`** — runs are *derived* from sessions (`SessionDO.flushRunToPostgres`, `runId = session.id`). Start must `createSession({title, repo, model})` → `session.start()`; the run then appears via `runs.list()`. There is no direct create — **HIGH** (defines the Start fix).
- **`layout.tsx:35 handleRunStatusChanged` clobbers the row** — it rebuilds a *full* RunRow from the SSE payload (prUrl/testsStatus/spend/runtime → null/0) and `updateRun`→`upsertRun` replaces the whole row, wiping previously-fetched fields on every status event — **HIGH** (fix: merge, don't replace).
- **`review.tsx` has no real-mode branch** — `findRun(id)` is demo-only; in real mode every id hits the "Run not found" Empty state — **HIGH**.
- `start.tsx mapRunStatus` not exhaustive vs persisted statuses (`completed/failed/reclaimed/deleted/stopped`): `reclaimed/deleted/stopped` fall through to a green "completed" badge; handles `awaiting_approval/pr_opened/passed` the DO never writes — **MED**.
- `RunRow` has **no task/title field** → the funnel can't show the actual prompt; `start.tsx:94` shows repoName or literal "Run" — **MED**.
- `runs.get` returns `RunDetail` (events+approvals) but the store narrows to `RunRow`, dropping events at the store boundary → review would lose the event log even once wired — **MED**.
- ✓ `POST /api/runs/:id/approval` shape **matches** `ApproveRunInput` exactly — the only gap is nobody calls it.

### 10.4 Secrets / keys / environments
- **Contract truncation starves the UI** — `SecretSummarySchema` (`contracts/secret.ts:3`) omits `status/scopeType/scopeId` that the backend `SecretListItem` returns; so `secrets.tsx:84` hardcodes `scope:'org'` + `status:'active'` for **every** real secret (disabled/revoked always show active) — **HIGH** (fix is contract+SDK, not just the page).
- **API-key env restrictions are unusable** — dialog sends env *names* (`dev/staging/production`) but backend matches `environmentProfileId` UUIDs (`api-key-restrictions.ts:200`) → env-scoped keys deny every run — **HIGH**.
- **`fetchSecretStatus` never called** — `repos[id]/settings` hardcodes every required secret to `active`; the "missing secret" badge is unreachable in real mode — **HIGH**.
- `perRunBudget` unit mismatch — UI sends **cents** (`*100`), backend stores the number verbatim against USD spend → ~100× cap once enforcement ships (currently inert) — **MED**.
- SDK `list()` scope is only `org|repo`; contract+backend support `team/environment/user` (+ ids) → SDK can't request those scopes — **MED**.
- No environments **list** page (only the embedded repo tab); `createProfile/updateProfile/deleteProfile/fetchProfile/fetchSecretStatus` are dead store surface — **MED**.
- api-key create dialog: Repos + Allowed-modes checkboxes are disabled "(soon)"; `restrictions.repos`/`modelRoutes` never sent → minted key gets an empty (= all) repo allowlist; CAN/CANNOT lists are static text, not derived → misleading scope — **MED**.
- `revokeRemoteKey` tries two payload shapes against `/api/auth/api-key/revoke` (swallows the first failure) → Better Auth revoke param name is unverified — **LOW**.
- Scope select offers `org|team|repo|environment` (missing `user/run`); demo adds non-existent `staging` — **LOW**.
- ✓ No raw secret value is shown client-side (good).

### 10.5 Org / models / audit / usage
- **Usage split-brain asymmetry** — `audit-store` uses cookie (works for owner) but `usage-store` uses the api-key SDK → usage is blank-and-silent without `VITE_API_KEY`, even though `/api/usage` accepts the cookie — **HIGH** (route usage through cookie like audit).
- **Org name/plan should come from Better Auth** — `session.activeOrganizationId` + `/api/auth/organization/get-full-organization`; `control-plane.ts SessionResponse` omits org fields and `org.tsx` does no fetch. Real org is "<user>'s Workspace" — **HIGH**.
- Members/Teams are backend-supported (org plugin + teams, `maximumTeams:50`, invite email wired) but linked to `#`; no member/team/retention/security pages exist — **MED**.
- **No provider-key/model backend** — provider keys live as tenant *secrets*; model defaults have **no** source of truth. `models.tsx` has nothing to wire to without a new table/route — **MED**.
- Usage mislabeled "Current month" — `/api/usage` aggregates **all** runs (no date predicate); SDK comment confirms "cumulative" — **MED**.
- `/api/audit` is owner-only, last-50, **no filter params** → the decorative filters can't be wired without a new backend; non-owners get a silent empty table (403 not surfaced) — **MED**.
- No multi-org switcher in the live shell (only in the unused `application-shell*` scaffolds) — **LOW**.
- Audit rows render raw ISO timestamps + raw `userId` (no name resolution) once real data lands — **LOW**.
- ✓ `UsageSummary` contract **matches** the backend exactly.

### 10.6 Chat surface
- **Real-mode `sessionId` is never captured** — `config.real` omits `onSessionReady`, so every page load spawns a *fresh* sandbox session; `activeThreadId` is declared/persisted but never read or written — **HIGH** (no session reuse → no restore).
- **`onCancel` never calls `Session.stop()`** — "Stop generating" only aborts the local controller; the sandbox agent keeps running and **accruing cost** — **HIGH**.
- **Real-turn errors are swallowed** — the catch sets a `complete/error` status + an `error` content part, but the thread registers no error-part renderer and `MessageError` keys off `incomplete/error` → empty assistant bubble, no ErrorCard — **HIGH** `[INFER on assistant-ui]`.
- **QuestionCard can't round-trip in real mode** — `addResult` only fires on `requires-action` (the adapter never emits it) and the runtime has no `onAddToolResult` → human-in-the-loop answers go nowhere outside demo — **HIGH**.
- No WS reconnection — a mid-turn socket drop surfaces as a misleading `RunTimeout` ("agent did not respond"), no resume (sandbox already buffers events) — **MED**.
- Tool-name casing mismatch — registry matches exact case; real tools may arrive lowercase (`task`, `grep`, `webfetch`) → miss `Task/Grep/WebFetch` and fall through to the generic ToolCard — **MED** `[INFER]`.
- Edit / Reload / BranchPicker affordances render but the runtime supplies no `onEdit/onReload/setMessages` → non-functional — **MED**.
- No "New chat" in real/mock mode (Reset is demo-gated) → a real user can't start fresh without wiping localStorage — **MED**.
- Mid-stream reload rehydrates a message stuck on `status:running` (spinner forever); `createdAt` rehydrates as string not Date — **MED/LOW**.
- ✓ SSR client-only mount gate is correct (no flash/loop).
