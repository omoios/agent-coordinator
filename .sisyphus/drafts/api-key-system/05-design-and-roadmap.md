# Design & Roadmap — API Key System

## Design Decisions

1. **Store restrictions/limits in Better Auth metadata** — Avoids a sidecar D1 table. BA `apikey.metadata` is already a JSON field. Add `restrictions` and `limits` sub-keys.
2. **Safety gate is a single ordered function** — `runSafetyGate(key, session, context)` called before `doSpawn`. Returns `{ allowed, reason, requiredApproval }`. Fail-closed.
3. **Key lifecycle = status field + cascade handler** — `updateKeyStatus(keyId, 'revoked')` triggers cascade. Separate handler file to avoid coupling auth.ts with spawn logic.
4. **Templates = preset JSON** — Not hardcoded. Read-only preset = `{ scopes: ["sessions:read"], restrictions: { repos: [], agentMode: "read_only" } }`.

## Work Plan

### Wave 1: restrictions_json + limits_json (Medium — ~1 week)

**Depends on**: Phase 0.3 (entitlement enforced as precondition for repo restrictions).

```
1. Add restrictions_json and limits_json to Better Auth apikey metadata
   - restrictions: { repos: string[], environments: string[], agentMode: string, 
     modelRoutes: string[], productionSecrets: boolean, approvalBypass: boolean }
   - limits: { perRunBudget: number, concurrency: number, maxRunsPerDay: number }
2. Extend self-mint endpoint to accept restrictions/limits
3. Add validation: productionSecrets=false by default, approvalBypass=false by default
4. Add enforcement point: requireScope checks restrictions
5. Add tests: key restricted to repo X cannot spawn against repo Y
```

### Wave 2: Ordered Safety Gate (Medium — ~1 week)

**Depends on**: Wave 1.

```
1. Create src/lib/run-safety-gate.ts
2. Implement ordered checks:
   1. Key status (active?)
   2. Key scopes cover requested actions
   3. Repo allowance (key.restrictions.repos)
   4. Environment allowance (key.restrictions.environments)
   5. Budget available (key.limits.perRunBudget)
   6. Concurrency cap (key.limits.concurrency)
3. Wire into spawn path before doSpawn
4. Add tests: each gate step fails independently
```

### Wave 3: Key Lifecycle + Revocation Cascade (Medium — ~3 days)

**Depends on**: Wave 2 (safety gate checks key status).

```
1. Add status field to apikey metadata (active|suspended|expired|revoked)
2. Add POST /api/api-keys/:id/suspend, :id/revoke, :id/activate
3. Implement revocation cascade:
   - Query runs initiated by key
   - Cancel each run
   - Revoke run tokens and LiteLLM keys
   - Write audit events
4. Add tests: revoked key cannot create runs, cascade runs on revoke
```

### Wave 4: Key Templates + Additional Scopes (Small — ~2 days)

**Depends on**: Wave 3.

```
1. Define presets in config: read-only, draft PR, CI repair, eval runner
2. Add repos:*, approve, evals:* to KNOWN_SCOPES
3. Wire approval scope to approval endpoints
4. Add tests: template presets produce correct scope+restriction combinations
```

## Effort Summary

| Wave | Effort | Parallel With |
|------|--------|---------------|
| Wave 1: Restrictions + limits | ~1 week | Env runtime Wave 1 |
| Wave 2: Safety gate | ~1 week | Env runtime Wave 2 |
| Wave 3: Key lifecycle | ~3 days | Governance Wave 1 |
| Wave 4: Templates + scopes | ~2 days | Governace Wave 2 |
| **Total** | **~3 weeks** | |
