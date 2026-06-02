# `.sisyphus/` — what it is and what was built there

`.sisyphus/` is the working directory of a **multi-agent orchestration system**
("Sisyphus" / agent `atlas`, with `Sisyphus-Junior` sub-agents) used to build
agent-coordinator across **40+ sessions**. It's a plan→execute→verify harness:
plans define phased work, sub-agents execute in parallel "waves", and evidence
(reports, screenshots, JSON) is captured per wave.

## Layout

| Path | What it holds |
|------|---------------|
| `boulder.json` | The active "boulder" (long-running effort) state: `active_plan`, `agent`, the 40+ `session_ids`, and `task_sessions` (per-task → sub-agent + session). Currently `active_plan = separate-chat-page-bootstrap`. |
| `plans/` | The phased playbooks (the actual roadmap — see below). |
| `notepads/` | Per-plan scratch/learnings (`07-follow-up`, `08-data-plane`, `separate-chat-page-bootstrap`). |
| `evidence/` | Verification output: `wave-1…4/` (reports + screenshots + JSON), `final-consolidated-report.md`, `playbook-08/`, `reference/` (design refs). |
| `drafts/`, `prompts/`, `design-reference/` | Draft plans, sub-agent prompt manifests, canonical UI reference. |

## The playbooks (the build roadmap, in order)

1. `06-better-auth-multi-tenant-playbook.md` — Better Auth + the `(userId, orgId)`
   multi-tenant rework (the single→multi-tenant transformation of the upstream).
2. `07-follow-up-playbook.md` / `-v2` / `-v3` — post-step-9 cleanup passes.
3. `08-data-plane-integration-uvx-modal.md` — **vendoring + integrating the Modal
   data plane** (this is where `modal-infra` + `sandbox-runtime` were pulled in and
   the `agent_coordinator_` namespace rename happened — "Playbook 8").
4. `09-bridge-completion-and-events.md` — bridge protocol + event pipeline completion.
5. `void-migration-plan.md` — incremental Hono→Void framework migration (FADES).
6. `chat-feature-expansion.md` / `separate-chat-page-bootstrap.md` /
   `chat-verification-plan.md` — the `packages/chat` Void app.

## Most recent boulder: the chat package (verified SHIP)

`evidence/final-consolidated-report.md` (2026-05-31) documents a 4-wave verification
of `packages/chat`: **163/163 tests**, dark UI, all 16 tool-card types render,
network-isolated. Verdict **SHIP** with documented follow-ups (notably a
`thread-welcome.tsx` SSR hydration risk from `Math.random()` in render, and a
cancel-bug fix in `chat-runtime-store.ts`). Two uncommitted self-corrections
(cancel fix + a demo `web-result` part + 5 new test files).

## Why this matters for the current work

- **Playbook 8 is the origin of the Modal vendoring + the `agent_coordinator_`
  rename** the user questioned — it was a deliberate vendoring step, not an accident.
- The system is mid-migration (Void) and the chat package is the freshest effort;
  the agent/Modal data plane (tiers 2–3 work) traces back to playbooks 8–9.
