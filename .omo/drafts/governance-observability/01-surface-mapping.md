# Surface Mapping — Governance & Observability

## Layer 1: Audit

### `audit_log` Table (`src/db/app-schema.ts`)

**Columns**: id, organization_id, actor_type, actor_id, action, target_type, target_id, details (JSON), ip_address, created_at

### `AuditActions` Constants (defined but mostly unused)

| Action | Wired? | Site |
|--------|--------|------|
| `SESSION_CREATED` | ✅ | `index.ts:668` |
| `SESSION_DELETED` | ✅ | `index.ts:739` |
| `SECRET_UPDATED` | ✅ | `index.ts:1445` |
| `SECRET_DELETED` | ✅ | `index.ts:1498` |
| `ENTITLEMENT_DENIED` | ✅ | audit on entitlement check |
| `SECRET_CREATED` | ❌ | First write to a secret key |
| `RUN_CREATED` | ❌ | Spawn path |
| `SANDBOX_STARTED` | ❌ | Sandbox creation |
| `KEY_CREATED` | ❌ | API key mint |
| `APPROVAL_GRANTED` | ❌ | Run approval |
| `APPROVAL_REJECTED` | ❌ | Run rejection |
| `CREDENTIALS_REVOKED` | ❌ | Token/key revocation |
| `PR_OPENED` | ❌ | PR creation |
| `POLICY_BLOCKED` | ❌ | Policy enforcement |
| `ARTIFACT_EXPORTED` | ❌ | Artifact access |

## Layer 2: Debug-Action Gate

### `src/lib/debug-action-gate.ts`

**Current**: Negative check — debug actions allowed when `ALLOW_LOCAL_ORIGIN` is absent
**Problem**: Safety depends on a config var staying *absent*. If misconfigured, debug surfaces are exposed.

**Target**: Positive check — `ENVIRONMENT==='production'` or explicit `DEBUG_ACTIONS_ENABLED` boolean.

## Layer 3: Public API Surface

### Target Endpoints (`design/11-api-surface/public-api.md`)

| Endpoint | Status |
|----------|--------|
| `POST /v1/agent-runs` | ❌ Not built |
| `GET /v1/agent-runs/:id` | ❌ Not built |
| `GET /v1/agent-runs/:id/events` | ❌ Not built |
| `POST /v1/agent-runs/:id/cancel` | ❌ Not built |
| `POST /v1/agent-runs/:id/approvals/:id/approve` | ❌ Not built |
| `POST /v1/agent-runs/:id/approvals/:id/reject` | ❌ Not built |
| `GET /v1/repos` | ❌ Not built |
| `GET /v1/environments` | DONE (internal API exists) |
| `GET /v1/model-routes` | ❌ Not built |
| `POST /v1/api-keys` | DONE (internal only) |
| `GET /v1/api-keys` | DONE (internal only) |
| `DELETE /v1/api-keys/:id` | DONE (internal only) |

## Layer 4: Internal Agent API

### Target Endpoints (`design/11-api-surface/internal-agent-api.md`)

| Endpoint | Purpose | Status |
|----------|---------|--------|
| `POST /internal/runs/:id/bootstrap` | Returns run contract + credentials | ❌ |
| `POST /internal/runs/:id/events` | Sandbox pushes events | DONE (WebSocket) |
| `POST /internal/runs/:id/artifacts` | Upload artifacts | ❌ |
| `GET /internal/runs/:id/commands` | Poll for pending commands | ❌ |
| `POST /internal/runs/:id/heartbeat` | Keep-alive | ❌ |
| `POST /internal/runs/:id/complete` | Signal completion | DONE (via WS) |

### Bootstrap Response (target shape)
```json
{
  "contract": { "tenant_id": "...", "run_id": "...", "repo": "...", "policy": {...} },
  "model_gateway": { "url": "...", "virtual_key": "sk-litellm-...", "default_model": "..." },
  "github_token": "ghs_...",
  "environment_profile": { "base_image": "...", "setup_commands": [...] },
  "event_stream": { "url": "wss://...", "token": "..." }
}
```

## Layer 5: Webhook System

### Target (`design/11-api-surface/webhooks.md`)

**Events**: agent_run.created, started, awaiting_approval, pr_opened, eval_failed, completed, failed, cancelled

**Security**: HMAC signing, timestamp verification, replay protection, retry policy, delivery logs

## Layer 6: Eval System

### Eval Types (`design/08-evals/eval-system.md`)
- Rubric eval — score against criteria
- Command eval — run test commands, check output
- Diff/path eval — verify which files were changed
- Security eval — detect secrets in output
- Policy compliance — check against policy rules
- Human approval — manual review gate

## Layer 7: Memory/Policy/Skill

### Target (`design/07-storage-memory-policies-skills/memory-policy-skill-model.md`)
- **Policies**: Authoritative rules (no prod DB access, draft PR only, blocked paths)
- **Memory**: Approved learned facts (repo uses pnpm, tests need mock Postgres)
- **Skills**: Reusable procedures (Next.js route change, Stripe webhook impl)

### Write Model
Agent proposes → Human or approved policy decides → memory becomes durable

## Layer 8: R2/Artifact Storage

### Target (`design/07-storage-memory-policies-skills/storage-architecture.md`)
- Postgres: metadata, runs, keys, policies, evals, audit
- D1: chat sessions, messages, UI state
- R2: logs, patches, diffs, screenshots, bundles (NOT wired)
- Vector index: semantic memory recall (NOT planned)

## Layer 9: OTel & Billing

### OTel (`design/09-observability/otel-and-events.md`)
- Trace structure: agent_run → planner span → model call span → tool call span → command span → diff span → eval span → PR span
- Event fields: tenant_id, run_id, sequence, trace_id, span_id, redaction_status

### Billing (`design/09-observability/billing-and-metering.md`)
- Dimensions: agent runs, sandbox runtime, concurrent sandboxes, artifact storage, model calls
- Attribution: tenant → API key → user → repo → environment → run
- Current: `provider_usage` tracked per session without key_id
