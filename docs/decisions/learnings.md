# Learnings — hot store

> The **recent** learnings, newest first. Capped at ~20 entries. When it overflows, the
> oldest roll off into `learnings-archive/YYYY-MM.md` (cold; loaded on demand, not every
> session). This is the "we already went through this" memory: a learning is a durable
> lesson — *what we now know that we didn't, and why it matters* — distinct from a decision
> (→ `adr/`) or an action (→ `action-log.md`).
>
> **Format:** `### L-NNN · title` then **What / Why it matters / Source**. Keep each tight.
> An LLM (or you) updates this at milestones; rotation rule at the bottom.

---

### L-010 · The cutover needs no auth/main-API — scope creep recreates the coupling we're undoing
- **What:** Asked for a *dev-only auth toggle to test the cutover e2e*, an agent instead built
  an API-key-minting flow through Better Auth + the production `/api/sessions` route, corrupting
  `src/index.ts` repeatedly. The cutover's walking skeleton (`DoAgentController` + fakes) already
  proves the loop with **zero** infra — auth, the main API, Modal, and a DB were all irrelevant.
- **Why it matters:** This is L-006's drift in its most expensive form: an out-of-context agent
  doesn't just invent shapes, it *entangles separate tracks*, re-coupling the exact boundaries
  M7/ADR-0001 exist to separate. Guardrail (now in `why-cutover.md` § Scope discipline): the
  cutover is in-memory/standalone; if you're reaching into routes/auth/Modal to "test the
  cutover," stop. Smallest change that satisfies the ask; confirm scope before expanding.
  Work was reverted; toggle parked as `parked/auth-toggle.patch`.
- **Source:** this session 2026-06-07; `why-cutover.md`; `parked/README.md`.

### L-009 · In Claude Code, only AGENTS.md auto-loads — the `.opencode/rules/*.md` don't
- **What:** This repo's always-on rule blocks live in `.opencode/rules/*.md`, auto-loaded
  by OpenCode via `opencode.json`. **Claude Code loads only `AGENTS.md`** (the `CLAUDE.md`
  symlink). So in Claude Code, the architectural-rules / multi-tenant / provider-neutrality
  content is present only as a *pointer*, not inlined — the agent runs without the rule text
  unless it reads those files.
- **Why it matters:** When "moving the rules over + resetting the instance," the
  architectural-rules content must be reachable from where Claude Code actually reads
  (AGENTS.md body, or an explicit read step), or a fresh Claude Code instance won't have the
  charter. Harness-neutral docs (like this packet) sidestep the gap.
- **Source:** Kevin 2026-06-05; `opencode.json` `instructions` glob.

### L-008 · The skeleton is green on fakes — the gap is the cutover, not more ports
- **What:** 21/21 in-memory tests pass (conformance + walking-skeleton + disruption + golden)
  in 1.4s. The engine works on the test bench. Production still runs the old inline Modal path.
- **Why it matters:** "Finish" = drop the proven engine in (cutover) + reach the frontend.
  Building more ports/fakes is not the bottleneck; the bottleneck is wiring the controller
  through the DO to the UI with a local compute adapter.
- **Source:** vitest run 2026-06-05; `current-state.md`.

### L-007 · The long pole for "no Modal" is a local compute adapter
- **What:** Real adapters exist for agent (OpenCode, HTTP/SSE), gateway, secrets, record,
  transport, session — but Compute/Sandbox has only modal/daytona/fake. No `LocalProcessSandbox`.
- **Why it matters:** A real local loop needs exactly one new real adapter (local OpenCode on
  disk), gated by the existing `provider-conformance.test.ts`. That's the day's main build.
- **Source:** working-tree survey 2026-06-05.

### L-006 · Out-of-context agents produce drift — context is the gate, not capability
- **What:** A separate agent built `SANDBOX_RUNTIME=controller` with no knowledge of our
  decisions; intent was right, but it invented shapes we'd already decided against and
  shipped untested-on-its-own code.
- **Why it matters:** The failure mode isn't bad agents, it's context loss. Mitigation is
  structural: read `AGENTS.md` → `docs/decisions/` before code; phrase work as "pass these
  tests." This packet exists because of this learning.
- **Source:** ADR-0007; Kevin 2026-06-05.

### L-005 · Repo docs are L1 truth; cloud-only memory was a "big bad move"
- **What:** Memory kept evaporating across agents/sessions; a cloud-only store lost context.
  A 7-file retrospective nearly vanished in a zip.
- **Why it matters:** Durable facts go in-repo the session they're decided. Cloud/local memory
  stores *point at* the repo, never replace it. If they disagree, the repo wins.
- **Source:** ADR-0005; Kevin 2026-06-05.

### L-004 · A hang is the worst failure — make credential gaps loud
- **What:** Three credential mechanisms each silently no-op; gateway strips keys while routes
  are unmapped → a 401/404 that presents as an undiagnosable hang.
- **Why it matters:** Pick ONE credential mode, get it green E2E, then add the gateway as a
  separate tested step. A stripped-key+unrouted combo must surface `provider_auth_error`, never
  a hang (fault-catalog F4).
- **Source:** recovered pack M4; `fault-catalog.md`.

### L-003 · One routing-key mismatch causes the whole "syncing" cluster
- **What:** A `session_id`-only bridge dial landing on the wrong (empty) `org:session` DO
  produces "syncing + messages not delivering + creds rejected + sandbox dies" all at once.
- **Why it matters:** Highest-probability historical bug. The first test to write when chasing
  sync issues (fault-catalog F1).
- **Source:** recovered pack M2.

### L-002 · A prose "mirror this" warning is the bug class — pin it in both languages
- **What:** `DEVIATIONS.md` warned in prose to mirror bridge changes in the DO. Drift happened
  anyway.
- **Why it matters:** The fix is a shared `protocol.json` both Python and TS assert against →
  changing one side without the other is a red build (the gRPC/Avro "loud flags" intuition).
- **Source:** recovered pack `05`; `fault-catalog.md` F5.

### L-001 · A port is a bundle, not an interface
- **What:** An interface alone is untestable and is "the thing that got us here." A real port =
  interface + ≥1 real adapter + 1 fake + 1 contract test + 1 fault catalog.
- **Why it matters:** DoD becomes self-checking ("pass these tests"), and an out-of-context
  agent can't fake it. The conformance registry enforces the bundle as a red build.
- **Source:** ADR-0002; recovered pack `03`/`05`.

---

## Rotation rule

- Keep **~20** entries here (the hot set that loads each session).
- When it overflows, move the oldest entries to `learnings-archive/YYYY-MM.md` (the month
  they were authored). Leave a one-line stub here only if the learning is still load-bearing.
- **Milestone trigger (to wire later):** on a tagged milestone (a `milestone:` commit or a
  `/milestone` invocation), an LLM pass (a) appends new learnings from the session, (b) rotates
  overflow to the archive, (c) updates `current-state.md`, (d) appends to `action-log.md`.
  Until that hook exists, do it by hand at the end of a work session.
