# Reconciliation: current state vs. target — and what's actually still open

> **Status:** Point-in-time reconciliation (current vs. target). Verify against the working tree; the living gap list is `docs/gaps-and-issues/`.


Grounding note for the next-steps fan-out. Single-author (strong-model) pass so
the weaker exploration models don't waste cycles re-deriving work that is already
merged. Date: 2026-06-02, against `main` @ PR #19 + #20 merged.

## The two design docs are complementary, not competing

- **`background-agent-platform/`** = the *target spec*. Numbered subsystem
  designs (00–14) + a 10-phase build roadmap + checklists/prompts/templates. It
  defines the aspirational platform: API-first multi-tenant control plane,
  Postgres metadata + D1 chat, LiteLLM gateway, Agent Controller + SandboxProvider,
  signed AgentRunContract, evals/memory, 5 product pages.
- **`agent-architecture-review/`** = a *gap analysis* that grades the **actual
  code** against that spec (`final-report.md`) and proposes **7 ordered next
  slices** (`recommended-next-slices.md`). It is not an alternative architecture;
  it is the measurement layer + roadmap realignment.

So "the difference between the two" is really **target vs. reality + the ordered
path between them**. The review's own "Questions for Kevin" are the live decisions.

## The review is now partially STALE — slices 1–6 are largely built

The review reflects the pre-slice codebase. Since then (this session + merges of
PR #19 GitHub-App/runs-loop and PR #20 Teams/RBAC/Environments):

| Review slice / pack pillar | Status now |
|---|---|
| Slice 1 — GitHub org→repo entitlement gate | **Built** (`repo-entitlement.ts`, shadow mode) |
| Slice 2 — positive `__` prod gate + secret-mutation audit | **Built** |
| Slice 3 — API-key scopes/restrictions + fail-closed run gate | **Built** for scopes + capability gates (`require-scope.ts`, `requireCapability` from `permissions.ts`); per-key restrictions (repos/budget/concurrency) **deferred** |
| Slice 4 — durable run record + event sink (the Postgres decision) | **Built** — Postgres is **in** (`drizzle-pg/`, `agent_runs` + `agent_run_events`); DO flushes on terminal transitions. Q1 (Postgres?) = **answered: yes** |
| Slice 5 — Run History page | **Built** (`Runs.tsx` + `RunDetail.tsx`) |
| Slice 6 — LiteLLM gateway + run-scoped virtual keys + **signed contract** | **Half-built**: virtual-key mint + `OPENAI_BASE_URL/KEY` injection done; **signed AgentRunContract NOT built**; BYOK→gateway cutover gated on the model-route table (in progress, owner: Kevin) |
| T6 — approval checkpoint | **Built** (`agent_run_approvals`, `runs.approve()`) |
| Environment profiles entity (Phase 8) | **Built** (`environment_profile` + CRUD + `/secret-status`); **autodiscovery deferred** |
| Teams + RBAC | **Built** (capability model from `permissions.ts`) |

## What is GENUINELY still open (focus the fan-out here)

Ordered by leverage; each is a "complete slice" in the pack's sense.

1. **GitHub App path operational (unblocks the most).** App is wired but parked:
   missing `GITHUB_APP_PRIVATE_KEY`, App-ID mismatch (3542682 vs 3288515), no
   verified installation. `GITHUB_CLONE_TOKEN` bypass is layered *in front* as a
   temporary PAT. Unblocking it → demote/unset the bypass, enables **Diff/PR
   Review** page (real diffs) and **Phase 7 draft-PR runs**. *Credential/config
   task — Kevin holds the key.*
2. **BYOK → gateway cutover.** Finish the LiteLLM real-model **route table**
   (`zai-coding-plan/glm-5.1`, `fireworks-ai/…` → gateway routes) so
   `LITELLM_STRIP_BYOK=1` becomes safe. This **closes the last high-severity
   exposure** the review flagged (raw provider key in the untrusted sandbox —
   currently mitigated-but-open). *Owner: Kevin (LiteLLM).*
3. **Signed AgentRunContract** (missing half of Slice 6). Config is still pushed
   as env; the sandbox can't verify tenant/policy authenticity. Template exists:
   `templates/agent-run-contract.example.json`. Pairs naturally with #4.
4. **SandboxProvider adapter** (Slice 7 / Phase 9). Modal is hardwired in
   `doSpawn`. Cleanest *after* the contract (#3) exists. Gated on the
   Modal-only-vs-multi-provider decision.
5. **Entitlement shadow → enforce.** Flip once #1 + installations are verified
   (`ENTITLEMENT_ENFORCE=enforce`). Runbook exists.
6. **Per-API-key restrictions** (allowed_repos / budget / concurrency / prod-
   secret denial). Deferred in PR #20; do on the merged base — edits scope-critical
   logic.
7. **Evals + quality gates, then memory/policy/skill** (Phase 10).
8. **Remaining product pages.** Diff/PR Review (needs #1), Initialization/Start,
   Agent-Rules/Environment polish. Two-UI convergence (`packages/chat` mock-first
   vs `packages/web` live) is an undecided product call.
9. **Observability/billing depth + broader audit + a real redaction pipeline**
   (`redactSnippet` is wired at one site only).

## Live decisions the fan-out should resolve (not re-discover)

From both docs' open-questions, still unresolved:

- **Provider strategy:** Modal-only, or is multi-provider (Docker/Daytona/K8s) a
  real requirement worth designing the contract+adapter around now? (Decides #3/#4.)
- **LiteLLM shared vs per-tenant.**
- **Agent Controller: Python or Node.**
- **API-key restrictions: JSON-in-metadata vs normalized tables** (scopes already
  shipped as a JSON array; restrictions still open — #6).
- **First demo / first actor:** CI repair vs environment setup vs API-run spawning
  (DevEx / API-first devtool / Agency are the named wedges).
- **Postgres scope creep:** how much chat/session metadata moves to Postgres vs.
  stays D1 + DO-SQLite (run records already moved; chat has not).

## One-line recommendation

The cheap security/data slices (1–6 in the review) are done. The next real
increment is **(a) make the GitHub App path operational + flip the BYOK cutover**
(closes the two remaining high-severity exposures and unblocks PR-review/draft-PR
product), then **(b) signed run contract → SandboxProvider adapter** as a paired
seam. Evals/memory and the remaining pages follow. Point the fan-out at the
"genuinely open" list above and the six live decisions — not at slices already merged.
