# Recommended Next Complete-App Slices

Framing follows the pack's iterative philosophy (`14-iteration-plan/iterative-complete-app-roadmap.md`, `complete-app-slice-template.md`): **every slice leaves the app fully working and demoable; no invisible gaps.** Slices are ordered: security must-fixes first (they protect what already works), then the foundational seams that unblock everything downstream, then product/governance surfaces.

The codebase is roughly at the roadmap's Phases 0-2 + 6 (chat shell, mock runtime, auth/tenant shell, GitHub App tokens) but skipped the safety scaffolding of Phases 3-5. The slices below realign to that order.

---

## Slice 1 — GitHub org→repo entitlement gate (SECURITY MUST-FIX)

**Goal:** No spawn can obtain a GitHub installation token for a repo the caller's org is not entitled to.
**What it touches:** `src/lib/github-token-resolver.ts` (namespace cache by org; add org to `TokenResolutionContext`), `src/do/session-do.ts:1419-1438` (pass org), `src/index.ts:602-625` (validate repo against an org→repo allowlist at session create), a new lightweight `repositories`/`installations` mapping (D1 table or Better Auth org metadata).
**Why it is the right next slice:** It closes a confirmed cross-tenant write-token path (`github-token-resolver.ts:147-149,229` — cache key `owner/repo`, lookup by repo, no org). It is small, isolated, and protects the most dangerous capability (push access to repos) without depending on any new subsystem.
**Done-criteria:** A session naming a repo not entitled to the org fails closed before any token mint; the token cache key includes org; an audit event is written on mint; existing legitimate spawns still succeed.

## Slice 2 — Positive production gate for `__` debug actions + audit on secret mutations (SECURITY MUST-FIX)

**Goal:** Debug/escalation surfaces are provably off in production, and every secret mutation is durably audited.
**What it touches:** `src/lib/debug-action-gate.ts` (flip to a positive `ENVIRONMENT==='production'` or explicit `DEBUG_ACTIONS_ENABLED` gate instead of relying on the absence of `ALLOW_LOCAL_ORIGIN`), `wrangler.jsonc` (assert the var), `src/index.ts:818-919` (wire `AuditActions.SECRET_CREATED/UPDATED/DELETED` to `audit.log`), `src/do/session-do.ts` spawn (wire `secrets.injected`/`provider_selected` to the durable audit log).
**Why it is the right next slice:** The current gate is correct but config-fragile — safety depends on a var staying *absent* (`debug-action-gate.ts:24`). A positive gate removes the silent-failure mode. Secret mutations are the highest-value unaudited events (`audit.log` is called at only `index.ts:668,739`; `AuditActions.*` is defined but never used). Both are tiny and high-leverage.
**Done-criteria:** `__` actions 404 under a production config even if `ALLOW_LOCAL_ORIGIN` is mistakenly set; secret create/update/delete each write an `audit_log` row with actor + org; tests cover the prod path.

## Slice 3 — API-key scopes, restrictions, and a fail-closed run-creation gate

**Goal:** Keys are least-privilege and every run passes an ordered safety gate before any credential is minted.
**What it touches:** `apikey` model (add scopes/allowed_repos/allowed_environments/agent_mode/per-run budget/concurrency/expiration — via Better Auth metadata or a sidecar D1 table), `src/lib/auth.ts` (key minting defaults), `src/index.ts:269-317` (mint with scopes + mandatory expiry), a new gate function invoked before `doSpawn` implementing `checklists/run-creation-safety-checklist.md` steps (scopes → repo → environment → budget → secret allowlist).
**Why it is the right next slice:** It builds directly on Slices 1-2 (repo entitlement + audit) and turns the implicit "any valid key = full org power" model (`auth.ts:61` rate limit disabled; `index.ts:303-305` org-in-metadata only) into the pack's enforced least-privilege model. Maps to roadmap Phase 3.
**Done-criteria:** A revoked or out-of-scope key cannot create a run; a key restricted to repo X cannot spawn against repo Y; self-minted keys have a mandatory expiry; the gate is fail-closed and ordered.

## Slice 4 — Durable run record + run-event sink (foundational seam: the data-boundary decision)

**Goal:** Authoritative run metadata and the append-only event log survive DO reclamation and are cross-queryable per org.
**What it touches:** A decision point (Postgres via Hyperdrive/Neon **or** a consciously-documented D1+R2 alternative), a `agent_runs` + `agent_run_events` store, a flush path from `SessionDO` (currently `session`/`events` live only in DO SQLite — `session-do.ts:75,137`; only `provider_usage` is mirrored to D1).
**Why it is the right next slice:** This is the single largest divergence (no Postgres) and the prerequisite for Run History, billing attribution, evals, and audit reconstruction. Without it, every governance surface downstream has no backing store. It is foundational, so it comes before the product pages.
**Done-criteria:** A completed run's metadata + event log are queryable after the DO hibernates/reclaims; a documented ADR records the Postgres-vs-D1 decision; existing live runs still stream unchanged.

## Slice 5 — Run History page (first governance product surface)

**Goal:** Operators can see and audit runs (Run ID, repo, env, actor/key, status, PR, runtime, model spend, provider) with open/replay actions.
**What it touches:** `packages/sdk` (add a `runs` resource + types), `packages/web` (new Run History route replacing the session-title sidebar), reads from the Slice 4 store + `provider_usage`.
**Why it is the right next slice:** It is the first slice that makes the pack's differentiator (accountability/cost/audit) visible, and it is now possible because Slice 4 gives it durable data. It directly serves the top underserved actors (DevEx, Agency, Security). Maps to roadmap's accountability goals.
**Done-criteria:** A real run appears in the table with cost attributed to the initiating key; an empty state is handled; the page is tenant-scoped.

## Slice 6 — LiteLLM gateway + run-scoped virtual keys + signed run contract (foundational seam)

**Goal:** Raw BYOK keys never enter the sandbox; the sandbox receives only a short-lived virtual key + `OPENAI_BASE_URL` and a signed run contract reference.
**What it touches:** A LiteLLM gateway service (BYOK keys move behind it; remove direct injection at `session-do.ts:1496,1521`), a short-lived run token + virtual-key mint in `doSpawn`, a signed `AgentRunContract` (`templates/agent-run-contract.example.json`) passed by reference, `packages/sandbox-runtime` (fetch contract + use gateway base URL), `model_routes` config.
**Why it is the right next slice:** It eliminates the most serious credential exposure (long-lived raw provider key in an untrusted sandbox — confirmed at `session-do.ts:1496`) and introduces the missing short-lived layers + contract in one coherent increment. It is large, so it comes after the cheap security fixes and the data seam. Maps to roadmap Phase 4 + the contract requirement of Phase 5.
**Done-criteria:** No raw provider key appears in any sandbox env; usage is tracked per run/route/key; the sandbox verifies a signed contract; cancellation revokes the run token + virtual key.

## Slice 7 — SandboxProvider adapter interface (foundational seam)

**Goal:** The control plane talks to sandboxes through one `create/sendCommand/stop/destroy/getStatus` interface, with Modal as the first adapter.
**What it touches:** A `SandboxProvider` interface + Modal adapter, refactor `doSpawn` (`session-do.ts:1511-1677`) to call the interface rather than Modal endpoints by name.
**Why it is the right next slice:** With the contract in place (Slice 6), the adapter becomes a clean refactor that unblocks Docker/Daytona/Kubernetes without UI changes. Maps to roadmap Phase 9 ("provider can be swapped without UI changes").
**Done-criteria:** Spawning still works through the Modal adapter; the spawn path has no Modal-specific schema outside the adapter; a second (even stub) adapter compiles against the same interface.

---

### Why this order
Slices 1-2 are hours of work each and stop active bleeding (cross-tenant tokens, fragile prod gate, unaudited secrets). Slice 3 hardens the front door using the pieces 1-2 add. Slice 4 is the keystone — it unlocks 5/6/7 and the entire governance product. Slices 5-7 then deliver visible product value and the provider/credential seams the pack is organized around, each leaving a fully working, demoable app.
