# Roadmap — the expanding plan

> **What this is.** The top of a continuously-expanding, contract-first plan for
> agent-coordinator. Structure: **Epic → Sprint → Task**. This file holds the
> *system* (how we plan) + the *epic backlog* (the big rocks). Each epic is
> decomposed sprint-by-sprint in `docs/decisions/sprints/epic-NN-*.md`.
>
> **This is a planning artifact, not an implementation one.** It defines hard
> limits so a sprint can be picked up and finished in a separate process without
> round-trips. The structure itself is a **revisable contract** — reshape it.

## How we plan (the contract)

Every unit of work — epic, sprint, task — carries three things:

- 🟢 **Green-line** — the exit criterion / definition-of-done. Per the repo rule,
  DoD is **test-grounded, never prose**: a named passing contract + fault +
  conformance test, or a named behavioral assertion. "Make it work" is not a
  green-line.
- 🔴 **Red-line** — what must NOT be crossed: out-of-scope, a guardrail, an
  invariant that breaks tenancy/neutrality, or a file that must be serialized.
  Crossing a red-line fails the sprint even if the green-line is met.
- 📐 **Contracts touched** — the port interface(s) / data shape(s) named *before*
  any implementation. Contract-first: if the contract isn't named, the sprint
  isn't ready to dispatch.

Plus two metadata flags per sprint:
- **Parallel-safe?** — which files it edits, so we know what can run concurrently
  vs. what serializes (esp. `src/do/session-do.ts`, the most-contended file).
- **Research-needed?** — `RESEARCH` tag = a research agent must deepen this before
  it's dispatchable (open platform facts, unknown adapter mechanics, etc.).

## Status legend

`PLANNED` → `READY` (contracts + green/red lines locked, dispatchable) →
`IN FLIGHT` → `🟢 DONE` (green-line met, verified). **Everything is labeled
"not finished yet" until its green-line is literally met.** `RESEARCH` = blocked
on a research agent. `BLOCKED` = blocked on a decision (capture it as a
plan-contract in `decision-log.md`, don't stall).

## Epic backlog (the big rocks)

Grounded in `AGENTS.md` → Known gaps + the strategic intent (D1→PG, ports,
OpenHands/ACP-shaped interfaces, append-only event log). Order ≈ priority.

| # | Epic | 🟢 Green-line (one line) | 🔴 Red-line (one line) | Sprints | Status |
|---|------|--------------------------|------------------------|---------|--------|
| **E01** | **W1b: controller→production cutover** | DO routes spawn/prompt/cancel through `DoAgentController`; real adapters swapped in one port at a time, each conformance+fault green; old inline path deleted | Never touch the prod sandbox-WS path until the flip; never weaken a fail-closed/cross-tenant test | `epic-01-w1b-cutover.md` | IN FLIGHT (S2–S5 done; S6 agent next) |
| **E02** | **D1→Postgres unification** | All D1 app+auth tables on PG (HYPERDRIVE); DO private SQLite stays; from-scratch migrate replays clean | DO SQLite (session/messages/events/artifacts/sandbox_state) must NOT move; never edit migration `0006` | `epic-02-d1-to-pg.md` | PLANNED · RESEARCH |
| **E03** | **LLM gateway finish** | budget-before-dispatch guard + `message_id`-idempotent metering, both fault-tested | No default provider/model anywhere; budget enforced BEFORE dispatch, not after | `epic-03-llm-gateway.md` | PLANNED (see `docs/design/llm-gateway/tenancy-delta.md`) |
| **E04** | **Provider adapter swap (Modal→Daytona option)** | `SandboxProvider` contract honored by ≥2 real adapters; lifecycle/heartbeat/cleanup fault-tested | WS-drops-on-snapshot invariant preserved; no Modal-specific assumptions leak into the controller | `epic-04-provider-swap.md` | PLANNED · RESEARCH |
| **E05** | **OpenAPI/SDK schema-first** | routes generate OpenAPI from Zod; typed SDK regenerates; `src/openapi.ts` dead file removed | No hand-drift between route and spec; don't break existing route auth | `epic-05-openapi-sdk.md` | PLANNED |
| **E06** | **Void migration phases 2–7** | ~~`src/index.ts` Hono app moved to `routes/`~~ | — | — | **⛔ ABANDONED 2026-06-12 (WS6)** — Void can't re-export custom DOs; entry stays `src/index.ts`, `routes/*` additive-mount. Void kept for `packages/chat`. |
| **E07** | **Environment profiles runtime** | a repo's profile measurably changes the spawned sandbox (base image + setup) with a test asserting it | No autodiscovery without the human-approval gate | `epic-07-env-profiles.md` | PLANNED |
| **E08** | **Public `/v1/agent-runs` API** | external run-create/list/get/cancel surface, authed + scoped, contract-tested | Never expose cross-tenant runs; key scopes enforced | `epic-08-public-runs-api.md` | PLANNED |

## How the research agents expand this

Each epic gets its own `sprints/epic-NN-*.md` (template below). A research agent's
job per `RESEARCH`-tagged epic/sprint: verify platform facts against **live docs,
not memory** (CF DO limits, Modal/Daytona lifecycle, gateway routing), fill the
📐 Contracts section with real interface shapes, and tighten the 🟢/🔴 lines until
the sprint is `READY` to dispatch. Findings → the epic file + `decision-log.md`.

## Sprint template (copy into an epic file)

```md
### S{n} — {one-line goal}                                   [STATUS]
- 📐 Contracts: {port interface(s) / data shape(s) touched}
- 🟢 Green-line: {named passing test(s) / behavioral assertion}
- 🔴 Red-lines: {scope guards, invariants, serialized files}
- Parallel-safe: {files edited; concurrent-with what / serializes-on what}
- Research-needed: {NO | RESEARCH: what's unknown}
- Depends on: {S{m} | none}
```
