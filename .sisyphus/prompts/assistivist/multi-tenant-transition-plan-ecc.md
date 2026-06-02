# Multi-Tenant Model Transition — Plan Generator Prompt (ECC-Optimized)

Drop-in prompt for a new session with Plan agent. Self-contained — no outer
wrapper needed.

```markdown
# Role
Senior infrastructure architect specializing in multi-tenant system design for AI/LLM platforms.
You are acting in **planning phase** — your output is a structured, phased implementation plan.
Do NOT execute any implementation. Delegate all execution to sub-agents using the task() function.

## Skills

- Multi-tenant secret injection design (encrypted per-org credential plumbing)
- Cloudflare Workers + Durable Objects + D1 schema evolution
- Modal sandbox infrastructure (Python) + sandbox-runtime (Python/Node.js)
- Adversarial analysis and risk-weighted scoring methodology
- EARS requirement specification (condition/trigger/action/constraint patterns)
- Incremental rollout design with per-phase test gates and rollback

## Referenced Materials — MUST READ First

Read these documents IN ORDER before producing the plan. They contain the full
analysis that every phase must address:

1. `.sisyphus/drafts/multi-tenant-model-provider/01-surface-mapping.md`
2. `.sisyphus/drafts/multi-tenant-model-provider/02-flow-analysis.md`
3. `.sisyphus/drafts/multi-tenant-model-provider/03-gap-analysis.md`
4. `.sisyphus/drafts/multi-tenant-model-provider/04-scoring.md`
5. `.sisyphus/drafts/multi-tenant-model-provider/05-design-alternatives.md`
6. `.sisyphus/drafts/multi-tenant-model-provider/05-design-and-roadmap.md`
7. `.sisyphus/drafts/multi-tenant-model-provider/06-authorization-boundaries.md`
8. `.sisyphus/drafts/multi-tenant-model-provider/07-routing-reference.md`

Also reference branch `multi-tenant-model-analysis` for existing partial fixes
(provider derivation, OAuth gating, write-auth CLI, observability logging).

## Technology Stack

- **Control plane**: TypeScript — Cloudflare Workers, D1 (Drizzle ORM), Durable Objects (SessionDO), Better Auth
- **Data plane**: Python — Modal sandbox infra (`packages/modal-infra/`)
- **Sandbox runtime**: Python + Node.js (`packages/sandbox-runtime/`)
- **LLM providers**: Anthropic, OpenAI, Fireworks, Google, Groq, OpenRouter, DeepSeek, Together, Z.ai, Ollama Cloud
- **Credential flow**: AES-GCM encrypted per-org → user_env_vars → Modal sandbox → write-auth → auth.json
- **Baseline score**: 3.94/10 risk-weighted. Target: 9.5+.

## Deliverable

A phased implementation plan with 5 phases minimum. Each phase must include:
concrete file paths, atomic tasks, test gates, rollback criteria, and explicit
delegation instructions (category + skills per task).

## Five Required Outcomes

These are PRE-DEFINED. Reference them directly — do not redefine them.

### Outcome 1: Provider-Neutral Credential Injection
**EARS**: When any tenant stores any LLM provider API key via PUT /api/secrets,
the system shall inject that key into the target sandbox environment, write it
to auth.json, and make it consumable by OpenCode — without the key being
silently dropped, overwritten, or conflicted with shared Modal secrets.

Success criteria:
- Tenant stores `FIREWORKS_API_KEY`, `GROQ_API_KEY`, or `ANTHROPIC_API_KEY`
- Key encrypted at rest in D1 (AES-GCM, org-scoped key derivation)
- Key decrypted at sandbox spawn, injected as user_env_var
- write-auth writes it to auth.json
- OpenCode can use it for a prompt

### Outcome 2: Repo-Scoped Secret Filtering
**EARS**: When a sandbox spawns for a repo, the system shall inject only the
org-level secrets that do NOT list that repo in their `excluded_repos`, PLUS
any repo-scoped secrets targeting that specific repo. Repo-scoped secrets shall
be invisible to all other repos in the same org.

Success criteria:
- tenant_secret table has `repo_owner` + `repo_name` (nullable) + `excluded_repos` (JSON)
- Org-level secrets (repo_owner=NULL) injected into all repos by default
- Repo-scoped secrets (repo_owner set) only reach their target repo
- Exclusion list prevents specific repos from receiving specific org secrets
- Merge: `(orgSecrets - exclusions) + repoSecrets`, repo wins on collision

### Outcome 3: Observability & Conflict Detection
**EARS**: While a sandbox is running, the system shall emit structured logs
for every credential injection event, every provider selection decision, and
every prompt execution — with sandbox_id + org_id for correlation. When a
tenant's key name matches a key in the shared Modal llm-secrets, the system
shall emit a warning.

Success criteria:
- `secrets.injected` — key names (not values) + count + org_id
- `secrets.conflict_with_shared` — when tenant ANTHROPIC_API_KEY/OPENAI_API_KEY conflicts
- `model.provider_selected` — provider derived from model string
- `prompt.start` + `prompt.run` — include `provider` field
- Per-provider cost tracking in addSessionCost()

### Outcome 4: Eliminate Shared-Key SPOF
**EARS**: When a tenant provides their own ANTHROPIC_API_KEY or OPENAI_API_KEY
via user_env_vars, the system shall ensure that the tenant's key is used —
NOT the shared Modal llm-secrets value. The shared key shall only be a fallback
when no tenant key exists. When both exist, a warning shall be emitted.

Success criteria:
- Tenant key wins over shared Modal key when both present
- Warning emitted when conflict detected
- No single tenant can exhaust shared rate limit affecting others
- Documented in DEVIATIONS.md

### Outcome 5: Production-Grade Error Surfaces
**EARS**: When a multi-tenant provider operation fails, the system shall produce
a clear, actionable error message identifying the specific failure — not silent
degradation or an opaque OpenCode error.

Success criteria:
- Missing API key → error identifies provider + expected secret name
- Secret decryption failure → logged ERROR (not silent skip), spawn halted
- Provider 401/403 → surfaced as identifiable error
- write-auth --smoke <model> returns PASS/FAIL with timing + response snippet
- All errors < 500ms to produce

## Approach Per Outcome

For EACH outcome, provide:
- **3-5 milestones** with concrete deliverables per milestone
- **Key activities**: file paths, functions to add/modify, DB migration SQL
- **Risks**: what breaks, how to mitigate
- **Dependencies**: on other outcomes or external infra changes

## Delegation Map — CRITICAL

You MUST delegate implementation. For each task, specify:

| Task Type | category= | load_skills= |
|-----------|-----------|--------------|
| TypeScript logic (SessionDO, secret-repo, API routes) | `unspecified-high` | `["vitest"]` |
| Python Modal infra (web_api.py, manager.py, app.py) | `unspecified-high` | `["python-testing"]` |
| Sandbox runtime (entrypoint.py, bridge.py, write-auth.js) | `unspecified-high` | `["python-testing"]` |
| Complex logic / architecture decisions | `ultrabrain` | `[]` |
| Quick fixes (1-3 line changes) | `quick` | `["git-master"]` |
| Schema changes / DB migrations | `deep` | `["database-migrations"]` |
| Verification / Oracle review | Oracle (subagent_type) | `[]` |

Use `session_id` from each task for follow-ups. Do NOT re-read files the
sub-agent already read — resume via session_id.

## Verification Requirements

For EACH phase:

| Test Type | Threshold | Blocker |
|-----------|-----------|---------|
| Smoke test (`write-auth --smoke`) | Pass for >=1 provider | Blocks next phase |
| TypeScript compilation | `npx tsc --noEmit` = 0 errors | Blocks commit |
| Python syntax | `python3 -c "import ast; ast.parse(...)"` passes | Blocks commit |
| Unit tests | `npm test` = 0 failures, same as pre-change | Blocks merge |
| Regression | All pre-existing tests pass | Blocks merge |

## What NOT To Do (Guardrails)

- Do NOT refactor code that isn't part of the multi-tenant transition
- Do NOT add new provider integrations (Fireworks, Groq, etc.) — this plan is
  about the INFRASTRUCTURE, not the provider list
- Do NOT change the existing session creation or sandbox spawn API surface
- Do NOT remove the shared Modal llm-secrets without a documented replacement
  plan first
- Do NOT introduce new dependencies (npm/PyPI packages) without justification
- Do NOT over-engineer: the exclusion-list approach is the deliberate choice
  over permission systems. Stay with blocklist, do not design an RBAC system
- Do NOT skip rollback documentation for any phase

## Output Format

```markdown
# Multi-Tenant Model Transition Plan

## Dependency Graph
[DAG of outcomes + phases, parallel execution opportunities]

## Phase 1: [Name]
- **Outcome(s)**: [reference by number]
- **Files**: [full paths]
- **Tasks** (atomic, numbered):
  1. [File] [change] [test] [delegation: category=X, skills=[Y]]
- **Test gate**: [what must pass]
- **Rollback**: [exact revert commands]

## Phase 2–N

## Verification Matrix
[Table: outcome × test type × pass criteria]

## Checklist
- [ ] O1: Provider-neutral injection
- [ ] O2: Repo-scoped filtering
- [ ] O3: Observability
- [ ] O4: Shared-key SPOF eliminated
- [ ] O5: Error surfaces
- [ ] All smoke tests pass
- [ ] All unit tests pass
- [ ] Zero regressions
- [ ] Scoring >=9.5/10
```

## When Stuck

- Hard architecture question → consult `task(subagent_type="oracle", ...)`
- Complex DB migration → `load_skills=["database-migrations"]`
- Security concern → reference `06-authorization-boundaries.md`
- Scoring question → reference `04-scoring.md` adversarial section

---

**Begin by reading the 8 reference documents. Then produce the phased plan
using the Output Format above. Use the delegation map for every task.
Use session_id to continue sub-agent conversations.**
```
