# LLM Gateway — What Changed While You Were Away

> A short note to the "Optimistic Design" gateway doc. It was written for an earlier
> version of this codebase. The codebase kept moving — new tenancy model, a hexagonal
> port layer, a real LiteLLM gateway in prod. None of the gateway's *ideas* are wrong;
> several of them just have real homes now, and a couple of its assumptions about
> **where data lives** are out of date. This is the catch-up, not a teardown.

It's a bit like coming back to campus a year on: the bones are the same, the people moved
up a grade. Here's who's where now.

---

## The seven deltas (design assumption → current reality)

1. **Data plane moved D1 → Postgres.** The design parks the Registry, per-org model prefs,
   and `Keys.for()` in D1. Today **D1 is chat / DO-routing only** (`session_index` for DO
   resolution + each DO's private SQLite). Auth (users/orgs/sessions/api keys), secrets,
   model prefs, and run history all live in **Postgres** via the `HYPERDRIVE` binding
   (pg0 local, Neon prod). Any "registry in D1" / "keys in D1" wiring in the design should
   read **Postgres**.

2. **Secrets are a per-tenant crypto boundary, not a flat secret table.** The design's
   `Keys.for(tenant)` is a lookup in `repo_secrets`/`global_secrets`. Reality:
   `tenant_secret` (Postgres) encrypted with **per-tenant AES-GCM**, key HKDF-derived from
   `ENCRYPTION_KEY + organization_id` (`src/lib/crypto.ts`, `secret-repo.ts`). The same
   plaintext in two orgs yields different ciphertext and **cross-tenant decrypt is
   impossible by construction**. `Keys.for(tenant)` is now a security boundary, not a row
   fetch.

3. **`tenant_key` survived — and got a single resolver.** `tenant_key = org_id:session_id`
   is still exactly right: it's the DO-ID format `${organizationId}:${sessionId}`, and it's
   load-bearing for isolation (one org literally cannot name another's DO). What's new:
   the `org_id` is no longer parsed ad-hoc anywhere — **`resolveContext()`
   (`src/lib/resolve-context.ts`) is the only thing that decides which org a request runs
   as**, and it fails closed. The gateway should take the resolved tenant context, never
   re-derive it.

4. **Provider-neutrality is now a hard rule that reshapes `assign()`.** The design's
   matchmaking brain auto-picks a model. That's still allowed — **but only within an
   explicit allow-list**. There is **no default provider/model anywhere**: a bare/missing
   model surfaces an error or maps to provider `"unknown"`, **never `"anthropic"`**;
   `provider = model.split("/")[0]`. So §4's `score()/assign()` can *rank* candidates, but
   it can never *invent* one when the caller gave none.

5. **The gateway is now a Port, not a free-floating service.** There's a `Gateway` port in
   the hexagonal layer (`src/lib/gateway/model-gateway.ts` real adapter +
   `fake-gateway.ts` fake + fault catalog), a **LiteLLM adapter live in prod**
   (`litellm.omoios.dev`), and the run-scoped seam is already a typed contract:
   `AgentRunContract.model = { gateway, baseUrl, defaultRoute, allowedRoutes }`
   (`src/contracts/agent-run-contract.ts`). **`allowedRoutes` IS the policy allow-list the
   design left as a stub** — and `parseRunContract` already throws if `defaultRoute ∉
   allowedRoutes`. The contract is gateway-only: no provider key travels with it; the
   sandbox gets a run-scoped virtual key out-of-band and calls `baseUrl`.

6. **`Policy.allows()` has a partial real home.** The stubbed policy guard is now
   `api_key_policy` (Postgres): repo + env gates are enforced today; per-tenant budget
   caps and model-route restrictions are still open. So §6's "Policy / guard" is half-built,
   not imaginary — budget-before-dispatch is the remaining piece.

7. **"Two consumers, same bridge events" is real and being wired right now.** The design's
   consumer A (OpenCode-in-sandbox) is the `CodingAgent` `opencode-agent` adapter. Consumer
   B (the sandbox-free Worker loop) is **controller mode** — `SANDBOX_RUNTIME=controller`
   routes the DO's spawn + message loop through `DoAgentController` with in-memory fakes
   (`EchoCodingAgent`), and a `DoEventBroadcaster` sink relays controller events onto the
   *same* persist+broadcast path `processSandboxEvent` uses. The DO genuinely cannot tell A
   from B — exactly the design's clean part. This is uncommitted in-flight work on
   `integration/known-gaps-7` as of this note.

**Accounting:** `CostRecord` now lands as a `Metering` port (`src/lib/metering/`) backed by
`agent_runs`/`agent_run_events` (Postgres) + the `/api/usage` rollup, with Autumn billing
wired server-side. The design's "dedupe cost writes by `message_id`, like the bridge dedupes
by `ackId`" idempotency note is still the right target and still TODO.

---

## What this means for the gateway, in one breath

The gateway doesn't need to be *invented* — it needs to be **finished as a port**. The
pipeline verbs (`resolve / assign / dispatch / normalize / account`) map onto: resolved
tenant context (resolveContext) → allow-list-constrained routing (`allowedRoutes`, no
default) → LiteLLM adapter (live) → normalized bridge events (DoEventBroadcaster) →
Metering port. The two open seams worth planning around are **budget-before-dispatch**
(the policy guard) and **idempotent metering** (`message_id` dedupe).

---

## Next planning steps (not done — staged)

- [ ] Map each gateway pipeline verb to its existing port/file (table above is the start).
- [ ] Decide where budget-cap enforcement lives: `api_key_policy` vs. a gateway-side guard.
- [ ] Wire `message_id`-keyed idempotent metering writes.
- [ ] Confirm whether consumer B (controller mode) is the home for non-coding intents
      (drafting/summarize/plan) so sandboxes stay reserved for code execution.
