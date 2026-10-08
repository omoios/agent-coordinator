# Design & Roadmap — Governance & Observability

## Design Decisions

1. **Audit first, everything else second** — Audit wiring is the smallest effort for the highest security impact. Do it before any new product surface.
2. **Public API = new routes, same backend** — `/v1/agent-runs` delegates to existing internal handlers after passing the safety gate. No new complex logic needed.
3. **Webhooks = fire and forget initially** — Start with simple HTTP POST + retry. Add delivery logs and signing in the same wave. Defer queue-based delivery.
4. **Evals = built on the existing eval types in the DO** — Run eval inside the sandbox (as a final "verify" step) rather than as a separate service. Simpler.
5. **Memory = flat file storage first** — Store approved memories as JSON in R2 or D1. Defer vector index.
6. **Billing = provider_usage extended, not replaced** — Add `api_key_id` column to the existing `provider_usage` table. Build rollup as a separate aggregation.

## Work Plan

### Wave 1: Audit Coverage + Positive Debug Gate (Small — ~1 day)

**Depends on**: Nothing.

```
1. Wire AuditActions:
   - SECRET_CREATED at PUT /api/secrets/:key first write
   - RUN_CREATED at spawn
   - SANDBOX_STARTED at sandbox creation
   - KEY_CREATED at POST /api/me/api-key
   - APPROVAL_GRANTED/REJECTED at approval endpoints
   - CREDENTIALS_REVOKED at token/key revocation
2. Flip debug-action-gate.ts to positive check
3. Add test: each new audit event fires correctly
4. Add test: debug actions 404 in production even with ALLOW_LOCAL_ORIGIN set
```

### Wave 2: Per-Key Usage Attribution (Small — ~2 hours)

**Depends on**: Nothing.

```
1. Add api_key_id column to provider_usage table
2. Thread apiKeyId from session through usage recording
3. Add test: usage event attributed to correct key
```

### Wave 3: Public API Surface (Large — ~2 weeks)

**Depends on**: API Key Wave 2 (safety gate must exist).

```
1. Implement endpoints:
   - POST /v1/agent-runs → spawn
   - GET /v1/agent-runs → list
   - GET /v1/agent-runs/:id → detail
   - GET /v1/agent-runs/:id/events → event stream
   - POST /v1/agent-runs/:id/cancel → cancel
   - POST /v1/agent-runs/:id/approvals/:id/approve → approve
   - POST /v1/agent-runs/:id/approvals/:id/reject → reject
   - GET /v1/api-keys → list keys
   - POST /v1/api-keys → create key
   - DELETE /v1/api-keys/:id → revoke key
   - GET /v1/environments → list environments
   - GET /v1/repos → list entitled repos
2. All endpoints pass through: requireAuth → resolveContext → requireScope → safety gate
3. Add OpenAPI/JSON schema output for public endpoints
4. Add E2E tests: curl-based spawn, status check, cancel
```

### Wave 4: Webhook System (Medium — ~1 week)

**Depends on**: Wave 3 (public API provides the run lifecycle events to hook into).

```
1. Add webhook_endpoints table (tenant_id, url, signing_secret, events[], enabled, created_at)
2. Add CRUD: POST/GET/DELETE /v1/webhooks
3. Add delivery service:
   - Listen for run state transitions
   - POST to endpoint URL with HMAC-SHA256 signature
   - Retry on failure (3 attempts with backoff)
   - Disable on repeated failure
4. Add tests: webhook fires on completed run, webhook disabled after repeated failures
```

### Wave 5: Internal Agent API (Medium — ~3 days)

**Depends on**: Sandbox Wave 2 (contract is returned by bootstrap).

```
1. Implement POST /internal/runs/:id/bootstrap
   - Verify run token
   - Return signed contract
   - Return model gateway config (URL, virtual key, default model)
   - Return GitHub token
   - Return environment profile
   - Return policies and memory
   - Return event stream config
2. Add test: bootstrap returns correct contract, run token verified
```

### Wave 6: Billing Rollup (Medium — ~3 days)

**Depends on**: Wave 2 (per-key attribution exists).

```
1. Create billing_rollup table (tenant_id, api_key_id?, month, total_cost, by_provider JSON)
2. Add scheduled cron: aggregate provider_usage per (tenant, key, month)
3. Add GET /v1/usage endpoint
4. Add tests: rollup aggregates correctly, endpoint returns correct data
```

### Wave 7: Eval System (Large — ~2-3 weeks)

**Depends on**: Wave 3 (runs must be queryable).

```
1. Create eval_definitions table (tenant_id, name, kind, content, execution_when, blocks_pr)
2. Create eval_runs table (eval_definition_id, run_id, verdict, details, created_at)
3. Build eval executors: rubric, command, security, policy
4. Wire eval execution into run completion flow
5. Add UI eval cards in Run Detail
6. Add tests: eval runs and produces verdict, blocking eval blocks PR auto-progress
```

### Wave 8: R2 Artifact Storage (Medium — ~1 week)

**Depends on**: Nothing.

```
1. Add R2 binding to wrangler.jsonc
2. Store logs, diffs, patches on run completion
3. Add retention policy config (per-tenant or global default: 90 days)
4. Add GET /v1/agent-runs/:id/artifacts/:artifactId endpoint
5. Add tests: artifact stored and retrievable
```

### Wave 9: Memory/Policy/Skill Model (Medium — ~1-2 weeks)

**Depends on**: Wave 7 (uses eval infrastructure).

```
1. Create memory table (tenant_id, repo, key, value, status, created_by, approved_by, created_at)
2. Agent proposes memory candidate (status: pending)
3. UI shows proposal, user approves/rejects
4. Approved memories injected into next run as context
5. Add tests: memory proposed, approved, injected
```

## Effort Summary

| Wave | Effort | Parallel With |
|------|--------|---------------|
| Wave 1: Audit + debug gate | ~1 day | Anything (parallel Phase 0) |
| Wave 2: Per-key attribution | ~2 hours | Anything |
| Wave 3: Public API | ~2 weeks | Sandbox Wave 1 |
| Wave 4: Webhooks | ~1 week | Env runtime Wave 2 |
| Wave 5: Internal Agent API | ~3 days | Sandbox Wave 2 |
| Wave 6: Billing rollup | ~3 days | After Wave 2 |
| Wave 7: Eval system | ~2-3 weeks | After Wave 3 |
| Wave 8: R2 storage | ~1 week | After Wave 5 |
| Wave 9: Memory model | ~1-2 weeks | After Wave 7 |
| **Total** | **~9 weeks** | (with parallelization: ~5 weeks wall clock) |
