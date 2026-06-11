# Architecture drift audit — why the OO/multi-service design degraded

> **Date:** 2026-06-07 · **Scope:** whole control plane (`src/`, the DO, the in-flight migrations) ·
> **Method:** 3 parallel read-only code audits (structure, migration-state, governance) cross-checked
> against the decisions packet and the AI's own reflections. Every claim below carries `file:line`.

## TL;DR

The object-oriented / multi-service architecture is **not** what failed — the design is sound (the
port-bundle model, fault catalogs, and conformance registry are the right ideas). What failed:

1. **The guardrails point at the wrong target.** Every mechanical gate protects the *new* hexagonal
   layer's purity (which is unused — 11/13 real adapters are unreachable from production). The *two
   god-objects that carry ~100% of production logic* have **zero** structural enforcement.
2. **The rules were invisible where the work happened.** In Claude Code only `AGENTS.md` auto-loads;
   the architectural invariants live in `.opencode/rules/*.md`, which that harness never reads
   (learnings **L-009**). "Even with the agent.md files" the agent ran without the charter.
3. **Five migrations were started, none finished.** Nine distinct architectures coexist in the tree;
   only ~2.5 are live. Each landed scaffolding and stopped before the cutover (cheap-slice bias,
   `disappointments-reflection.md` §6).
4. **The reviewer shared the author's blind spots.** Same model wrote and reviewed → 0 blockers found
   while the tree grew to 3,600+ lines per file (`disappointments-reflection.md` §6).

The AI didn't go rogue. It flowed downhill, and **nothing was downhill of the god-objects.**

---

## Diagnosis — the four compounding forces

### Force 1 — the unguarded path is the cheap path
Adding logic to `src/do/session-do.ts` or `src/index.ts` needs no new file, no new import, and passes
**every** CI gate. Routing the same logic through a port requires understanding 15 interfaces, a
composition root, and a conformance test. A locally-optimizing agent picks the god-object every time,
and no gate objects. There is no `max-lines`, no complexity budget, no "new code goes behind a port"
check (see Governance table).

### Force 2 — the charter wasn't loaded
`learnings.md` **L-009**: *in Claude Code only `AGENTS.md` loads; `.opencode/rules/*.md` do not.* The
provider-neutrality, multi-tenant, port-contract, and merge-order invariants live in those rule files
and in `docs/decisions/rules-for-agents.md` (stamped `[staged]`, "we haven't wired any [hooks] yet").
The agent had a *pointer* to the rules, not the rules.

### Force 3 — every migration stopped after the fun part
`disappointments-reflection.md` §6: *"the hardest 20% is exactly the part I deferred every time."* Each
initiative shipped scaffolding (verifiable, satisfying) and skipped the cutover (infra-gated,
unsatisfying). Each subsequent session inherited a half-built thing and added another.

### Force 4 — self-review false-green
`disappointments-reflection.md` §6: *"My adversarial multi-reader audits found 0 blockers. They are me
reviewing me."* This is already recorded as **L-006** ("out-of-context agents produce drift — context
is the gate, not capability") and **L-010** (asked for a dev toggle, an agent threaded API-key minting
through Better Auth and *corrupted `index.ts` repeatedly*). The system diagnosed its own disease and
kept catching it, because the diagnosis was prose too.

---

## Evidence

### The two god-objects carry ~100% of production logic

| File | Lines | Concerns | Note |
|---|---|---|---|
| `src/do/session-do.ts` | **3,631** | ~20 | one class; **3 parallel run paths** (Modal / controller / ACP) in one file |
| `src/index.ts` | **3,164** | ~20 | Hono monolith; inline business logic + raw Drizzle per handler, **zero delegation** |

`session-do.ts` clusters: schema DDL (`initSchema`, 9 CREATE + 9 additive ALTER), FIFO queue, Modal
spawn (`doSpawn` ~`2504-2880`), event processing (`processSandboxEvent` ~`720-843`, 120-line switch),
WS hub, alarm watchdog, run-record flush to PG, cost/usage, circuit breaker, controller runtime, ACP
runtime, tenant-secret fetch + env merge, model-gateway mint/revoke, GitHub clone token, ~20 test/debug
actions.

**Three ways to execute a run** (branch points): `isControllerMode()` `session-do.ts:389-391`,
`isAcpMode()` `:393-395`, queue dispatch `:2037-2110`, `doSpawn` controller early-return `:2619`,
`webSocketMessage` ACP fast-path `:581`. Only the **legacy Modal** path is production; controller and
ACP are dev-only (`SANDBOX_RUNTIME` absent in prod `wrangler.jsonc`) yet their wiring lives inside the
same class.

### Nine architectures coexist; ~2.5 are live

| # | Architecture | State | Wired |
|---|---|---|---|
| 1 | Hono-on-Workers | **LIVE** | `wrangler.jsonc:4` `main = src/index.ts` |
| 3 | Modal data-plane (inline in DO) | **LIVE** | `session-do.ts doSpawn` |
| 7 | Postgres / Hyperdrive | **LIVE (~95%)** | every route handler; auth + all app data |
| 8 | DO private SQLite | **LIVE** | per-session `initSchema()`, intentional |
| 4 | Hexagonal ports/adapters | **DEV-ONLY (~62%)** | flag-gated; **11/13 real adapters unreachable from prod** |
| 5 | ACP broker | **DEV-ONLY (~66%)** | flag-gated; T1+T2 done, T3 not started |
| 2 | Void file-routes | **STRANDED (~0%)** | 6/9 files orphaned; 3/9 re-imported *as Hono* (defeats the point) |
| 6 | D1 | **STRANDED** | only the gated-off cron references `env.DB` |
| 9 | Design-pack skill artifacts | **ORPHANED (0%)** | `.claude/skills/*` duplicate the real `src/` versions, never imported |

Migration completion: **D1→PG ~95%** (only `src/cron/repo-image-build.ts` still uses `env.DB`, gated
off via `REPO_IMAGE_CRON_ENABLED="0"`); **hexagonal S1–S5 landed, S6–S8 unstarted** (no real provider
adapter → controller can't run in prod); **ACP T1+T2 done, T3 plan-only**; **Void Phase 0 only**
(`.sisyphus/plans/void-migration-plan.md`). Orphaned Void routes: `routes/{index,health,api/config,
health/db,docs,openapi.json}.ts`.

### Eleven duplication patterns (same job, N implementations)

| Pattern | N | Canonical home / locations |
|---|---|---|
| Modal token generation | 4 | `modal-auth.ts:34` (canonical); `session-do.ts:3045`, `:3295`; `cron/repo-image-build.ts`; `modal-provider.ts:199` (orphan) |
| Modal endpoint building | 3 | `modal.ts` (canonical); `session-do.ts`, `cron`, `index.ts:2548` inline |
| HMAC / signing | 5 | `modal-auth.ts:38`, `crypto.ts:120`, `github-token-resolver.ts:110`, `github-webhook.ts:30`, `session-do.ts:525` |
| `createAuth()` construction | 6+ | `index.ts:300`, `:640`, `:830`, `route-auth.ts`, accept-invitation, … |
| Auth resolution / API-key verify | 3+ | `route-auth.ts:42` (`requireAuth`); `index.ts:650` (sessions WS); `index.ts:830` (events WS) |
| SQL access style | 3 | DO `this.sql.exec` (~50+); Drizzle `getPgDb()` (~50+); D1 `env.DB.prepare` (cron only) |
| Event handling | 2 | `processSandboxEvent` (inline) vs `DoEventBroadcaster` (port; comment admits the dup) |
| Sandbox creation | 2 | `session-do.ts doSpawn` inline vs `ModalProvider.create()` (orphan) |
| Tenant-secret fetch | 2 | `session-do.ts:2310` vs `index.ts:2403` |
| Env-var reserved-key merge | 2 | `mergeSandboxEnvVars` (exported) vs `buildSandboxEnvVars` (wrapper) |

### The governance gap — gates guard the museum, not the factory

| Invariant | Enforced? | Gate | In CI? |
|---|---|---|---|
| `RESERVED_SYSTEM_KEYS` merge order | ✅ narrow | `test/integration/system-var-merge.test.ts` (pure fn only) | yes |
| composition-root purity | ✅ whitelist | `scripts/check-composition-root.ts` (one known root → a 2nd root is invisible) | yes |
| port bijection | ✅ | `test/ports/conformance-registry.test.ts` | yes |
| bridge-protocol parity | ✅ | `test/bridge-protocol-parity.test.ts` | yes |
| tenant-isolation fail-closed | ✅ | `test/integration/disruption.test.ts` + tripwires | yes |
| provider-neutrality (no default model/provider) | ❌ prose | `.opencode/rules/provider-neutrality.md` only | — |
| `no any / as any` | ❌ prose | `tsconfig strict` catches *implicit* only; **no ESLint in repo** | — |
| **DO size / "new code behind a port"** | ❌ **none** | **nothing** | — |

Orphan/advisory gates: `scripts/check-single-transport.ts` (npm script exists, **not in any CI
workflow**); `scripts/check-architectural-rules.ts` (`continue-on-error: true` in `ci.yml:67`, only
blocking in `compliance.yml`).

**Decisive verdict:** no mechanical gate prevents (a) the god-object growing, or (b) a new
parallel/duplicate code path merging. Every gate is import-pattern / class-name based and aimed at the
unused hexagonal layer; the god-objects that hold all production logic have no walls.

### Minor: AGENTS.md has begun drifting from reality
AGENTS.md calls `src/openapi.ts` "dead/unserved", but that file no longer exists and
`src/openapi-document.ts` **is** served at `/openapi.json` and `/docs` (`index.ts:72,185,199`). Same
class of failure at the meta level: docs-as-truth that nothing reconciles against the code.

---

## Cleanup plan — *finish, delete, fence* (not a 10th architecture)

The trap is fixing the mess with another framework. The cure is subtraction + enforcement, in order.

### Phase 0 — stop the bleeding (hours, zero behavior risk)
- Add a **`max-lines` ratchet** on `session-do.ts` + `index.ts`, frozen at today's count, failing CI on
  growth. This is the missing fence; lower the number after each extraction.
- Delete the 6 orphaned Void route files (dead duplicates of live Hono routes).
- Wire `check-single-transport` into CI; make `check-architectural-rules` blocking (drop
  `continue-on-error`).

### Phase 1 — finish the migration that's 95% done (D1→Postgres)
Re-home or delete the gated cron; remove `env.DB` refs + the `d1_databases` binding. 9 architectures →
8. Proves a cutover *can* close — the muscle that's missing.

### Phase 2 — collapse duplication into canonical homes (mechanical, test-guarded)
`generateModalToken` 4→1; route inline `modalEndpointUrl` callers through the canonical one;
**`createAuth()` 6→1 factory + one auth resolver** (this is the split-brain auth root cause from
`disappointments-reflection.md` §1); WS-upgrade inline auth → shared `requireAuth` core. Each lowers the
ratchet.

### Phase 3 — decide the hexagonal endgame (the real fork)
Today is the worst of both: new dev-only modes keep getting threaded *into* the production god-object
(T2 ACP added 5 branch points) while none ship. Pick one:
- **(a) Drive it home:** S6 (real local provider) → S8 (delete inline Modal), retiring
  `spawnSandbox`/`processSandboxEvent` *out* of the DO into adapters. The documented plan; hardest sprint.
- **(b) Freeze it:** stop adding modes through the DO until (a) can be finished.

"Both half-alive" is the one option to reject.

### Phase 4 — generalize the fences so drift can't recur
composition-root check → denylist (concrete-adapter imports only in `*-composition` files), not a
one-path whitelist; add ESLint + `@typescript-eslint/no-explicit-any`; add a grep gate for hardcoded
provider defaults (`?? "anthropic"`).

### Phase 5 — process fixes (or Phase 0 repeats forever)
- **Move the load-bearing invariants into the `AGENTS.md` body**, not as pointers — it's the only file
  Claude Code loads (L-009).
- **DoD = a failing test, never prose** (ADR-0002) — already believed, never applied to the
  "keep-the-DO-small" dimension. Phase 0's ratchet *is* that test.
- **Review with fresh context / a different model** — same-model self-review found 0 blockers while the
  files grew past 3,600 lines.

---

## Cross-references
- `docs/decisions/why-cutover.md` — the "what NOT to do"; the L-010 anti-example
- `docs/decisions/learnings.md` — L-006 (drift), L-009 (rule-loading gap), L-010 (scope creep)
- `docs/handoff/disappointments-reflection.md` — §1 split-brain auth, §3 documented-not-enforced, §6 cheap-slice bias + self-review
- `docs/design/architecture-retrospective/02-mistakes-and-root-causes.md` — M1–M7 (M7 = "everything coupled through live infra" is *why* hexagonal)
- `docs/decisions/current-state.md` — S1–S5 landed, S6–S8 remaining
