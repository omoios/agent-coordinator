# Multi-Tenant Model Transition — Plan Generator Prompt (Full Version)

Paste this into a fresh session with a Plan agent to generate a detailed,
phased implementation plan for the multi-tenant model provider transition.

---

```markdown
# Role
Senior infrastructure architect specializing in multi-tenant system design for AI/LLM platforms.

## Referenced Materials

Start by reading these documents in order — they contain the full analysis this plan must address:

1. `.sisyphus/drafts/multi-tenant-model-provider/01-surface-mapping.md` — All 10 system layers with file paths, line numbers, data shapes
2. `.sisyphus/drafts/multi-tenant-model-provider/02-flow-analysis.md` — End-to-end flow traces (session creation, sandbox spawn, startup, prompt execution)
3. `.sisyphus/drafts/multi-tenant-model-provider/03-gap-analysis.md` — 13 verified gaps with severity, root cause, fix direction
4. `.sisyphus/drafts/multi-tenant-model-provider/04-scoring.md` — 13 criteria (current 3.94/10 risk-weighted), adversarial review, debunk section
5. `.sisyphus/drafts/multi-tenant-model-provider/05-design-alternatives.md` — Design options with scored A/B/C
6. `.sisyphus/drafts/multi-tenant-model-provider/05-design-and-roadmap.md` — Wave plan, commit strategy, effort estimates
7. `.sisyphus/drafts/multi-tenant-model-provider/06-authorization-boundaries.md` — Threat model, 5 remaining auth gaps
8. `.sisyphus/drafts/multi-tenant-model-provider/07-routing-reference.md` — Full routing map: orgs, secrets, repos, models, providers

Also reference the code on branch `multi-tenant-model-analysis` which contains partial
fixes (provider derivation, OAuth gating, write-auth CLI, observability logging).

## Technology Stack & Constraints

- **Control plane**: TypeScript — Cloudflare Workers, D1 (Drizzle ORM), Durable Objects (SessionDO), Better Auth
- **Data plane**: Python — Modal sandbox infrastructure (`packages/modal-infra/`)
- **Sandbox runtime**: Python + Node.js (`packages/sandbox-runtime/`)
- **LLM providers**: Anthropic, OpenAI, Fireworks (primary), Google, Groq, OpenRouter, DeepSeek, Together, Z.ai, Ollama Cloud
- **Credential storage**: AES-GCM encrypted per-org in D1 (`tenant_secret` table), injected via `user_env_vars` → Modal sandbox env → `write-auth` → auth.json
- **Scoring baseline**: 3.94/10 risk-weighted. Target: 9.5+.

## Deliverable

A phased implementation plan for the multi-tenant model provider transition.
Each phase must have concrete deliverables, test gates, and rollback criteria.

## Required Outcomes

Define these 5 outcomes. For each, specify: success criteria, measurable
verification, constraints/trade-offs.

### Outcome 1: Provider-Neutral Credential Injection
**The system must support any LLM provider's API key being injected into any
sandbox, regardless of which org or repo owns the session.**

Success looks like:
- A tenant can store `FIREWORKS_API_KEY`, `GROQ_API_KEY`, `ANTHROPIC_API_KEY`,
  etc. via the secret API
- The key is encrypted at rest, decrypted at sandbox spawn, injected as a
  `user_env_var`, written to auth.json by `write-auth`, and consumable by OpenCode
- No provider key is silently dropped, overwritten, or conflicted with shared
  Modal secrets

### Outcome 2: Repo-Scoped Secret Filtering
**Org-level secrets must be filterable per-repo via exclusion lists. Repo-private
secrets must be isolatable.**

Success looks like:
- The `tenant_secret` table supports nullable `repo_owner`/`repo_name` columns
  + `excluded_repos` JSON column
- Org-level secrets flow to all repos by default (backward compatible)
- Repo-scoped secrets only reach their target repo
- Exclusion lists prevent specific repos from receiving specific org secrets
- Merge semantics: `(orgSecrets - exclusions) + repoSecrets`

### Outcome 3: Observability & Conflict Detection
**Every credential injection, provider selection, and prompt execution must
produce structured logs for debugging and billing.**

Success looks like:
- `secrets.injected` log with key names (not values) + count + org_id at
  sandbox spawn
- `secrets.conflict_with_shared` warning when tenant key may be shadowed by
  Modal `llm-secrets`
- `model.provider_selected` log at sandbox spawn with derived provider
- `prompt.start` and `prompt.run` logs include `provider` field extracted from
  model string
- Per-provider cost tracking in `addSessionCost()`

### Outcome 4: Elimination of Shared-Key Single Point of Failure
**The Modal `llm-secrets` shared secret must not be the sole credential source
for any provider. Tenants who bring their own keys must have them respected.**

Success looks like:
- Tenant's `ANTHROPIC_API_KEY` in `user_env_vars` is NOT silently overridden
  by Modal's shared key
- Tenant's key wins when present; Modal shared key is fallback only when absent
- Warning emitted when both exist
- No single tenant can exhaust a shared rate limit that affects other tenants

### Outcome 5: Production-Grade Error Surfaces
**Multi-tenant provider failures must produce clear, actionable error
messages — not silent degradation.**

Success looks like:
- Missing API key → clear error identifying which provider and which secret name
- Secret decryption failure → logged error (not silent skip), sandbox spawn
  halted with message
- Provider 401/403 → surfaced as identifiable error, not opaque OpenCode failure
- Credential conflict → warning in logs, documentation of which value wins
- Smoke test (`write-auth --smoke <model>`) returns pass/fail with timing and
  response text

## Approach Per Outcome

For each outcome, provide:
- **High-level milestones** (3-5 per outcome)
- **Key activities** (concrete: files to modify, functions to add)
- **Potential risks** (what could go wrong, how to mitigate)
- **Dependencies** on other outcomes or external changes

## Verification Requirements

For each outcome and each component-level task:

- **Smoke tests**: Run `write-auth --smoke <model>` to verify credential flow
  end-to-end
- **Integration tests**: Programmatic test that stores a secret, spawns a sandbox
  (or mocks), and verifies auth.json content
- **Acceptance criteria**: Binary pass/fail per task, documented in the task
  description
- **Test gates**: Each phase must pass its tests before the next phase begins
- **Regression**: All existing tests must pass after each change

## Inputs to Consider

- `src/do/session-do.ts` — SessionDO, sandbox spawn, secret fetch
- `src/lib/secret-repo.ts` — Encrypted secret CRUD
- `src/db/app-schema.ts` — `tenant_secret` table schema
- `src/index.ts` — API endpoints (PUT/GET/DELETE /api/secrets)
- `packages/modal-infra/src/web_api.py` — Modal sandbox creation API
- `packages/modal-infra/src/sandbox/manager.py` — `user_env_vars` + `llm-secrets`
  injection
- `packages/modal-infra/src/app.py` — `llm_secrets` Modal secret definition
- `packages/sandbox-runtime/src/.../entrypoint.py` — `write-auth` auto-execution
- `packages/sandbox-runtime/src/.../bin/write-auth.js` — auth.json builder +
  smoke test
- `packages/sandbox-runtime/src/.../bridge.py` — Prompt-level model routing
- `packages/sandbox-runtime/src/.../types.py` — `SessionConfig` Pydantic model

## Output Format

Present the plan in this structure:

```markdown
# Multi-Tenant Model Transition Plan

## Overview
[High-level summary: what changes, why, success criteria]

## Dependency Graph
[Which outcomes depend on which, parallel execution opportunities]

## Phase 1: [Name]
- **Outcomes addressed**: [which outcomes]
- **Files changed**: [concrete file paths]
- **Tasks**: [numbered list with atomic scope]
  - For each task: file(s), change description, test approach, risk level
- **Test gate**: [what must pass before phase 2]
- **Rollback**: [how to revert if phase fails]

[Phase 2...Phase N...]

## Verification Matrix
[Table: outcome × test type (smoke/integration/e2e) × pass criteria]

## Checklist
- [ ] Outcome 1: Provider-neutral injection
- [ ] Outcome 2: Repo-scoped filtering
- [ ] Outcome 3: Observability
- [ ] Outcome 4: Eliminate shared-key SPOF
- [ ] Outcome 5: Production error surfaces
- [ ] All smoke tests pass
- [ ] All integration tests pass
- [ ] Zero regression failures
- [ ] Scoring verified >=9.5/10
```

## Constraints & Guardrails

- Each phase must be independently testable and revertible
- No changes that break existing session creation or sandbox spawn
- All new features must have corresponding tests before merge
- The `write-auth --smoke` command must pass for at least one provider per outcome
- The adversarial scoring framework (04-scoring.md) must be re-evaluated after
  each phase
- No plaintext secrets in code, logs, or error messages
- All secret operations must maintain AES-GCM encryption with org-scoped key
  derivation

---

**Begin by reading the referenced Sisyphus draft documents, then produce the
phased plan following the output format above. Use the blueprint skill to
structure your analysis. Start each phase with
`task(category="deep", ...)` for implementation delegation.**
```
