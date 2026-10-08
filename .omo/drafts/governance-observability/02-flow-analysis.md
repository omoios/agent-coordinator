# Flow Analysis — Governance & Observability

## Flow 1: Audit Writes (Current — 4 of 11)

```
Index.ts handlers call audit.log(...) at specific mutation sites:
  Session create ✅ → { action: 'session.create', actor_id, target_id }
  Session delete ✅ → { action: 'session.delete', ... }
  Secret update ✅ → { action: 'secret.update', key_name }
  Secret delete ✅ → { action: 'secret.delete', key_name }
  Entitlement deny ✅ → { action: 'entitlement.denied', repo }
  ❌ Secret create (first write) → no audit
  ❌ Run create → no audit
  ❌ Sandbox start → no audit
  ❌ Key create → no audit
  ❌ Approval grant/reject → no audit
  ❌ Credential revoke → no audit
```

## Flow 2: Public API Agent Run (Target)

```
Client: POST /v1/agent-runs
  Authorization: Bearer aw_live_xxx
  Body: { repo, branch, task, mode, model_route, environment, evals, budget_hints, metadata, webhook_url }

Server:
  → Verify API key hash
  → Resolve tenant and owner
  → Check key status (not suspended/expired/revoked)
  → Check key scopes cover the request
  → Check key restrictions (repo allowlist, env restriction)
  → Check budget available
  → Create agent run (D1/PG)
  → Resolve environment profile
  → Resolve allowed secret references
  → Create run token (short-lived, scoped)
  → Create LiteLLM virtual key
  → Mint GitHub installation token
  → Start sandbox via provider adapter
  → Write audit: RUN_CREATED
  → Return { run_id, status: 'queued', event_stream_url }

Client streams events via WebSocket
  → agent.message.delta, tool.completed, diff.created, approval.required, etc.
```

## Flow 3: Webhook Delivery (Target)

```
Run transitions to completed/failed/cancelled
  → DO emits webhook event to queue
  → Webhook delivery service dequeues event
  → Load webhook endpoints for tenant
  → For each endpoint:
    → Build payload: { tenant_id, run_id, status, repo, environment, pr_url?, summary }
    → Sign with endpoint's signing secret (HMAC-SHA256 + timestamp)
    → POST to endpoint URL with timeout
    → On success: log delivery
    → On failure: retry with exponential backoff (max 3 times)
    → On repeated failure: disable endpoint, notify admin
```

## Flow 4: Eval Execution (Target)

```
Run completes
  → Check if run has eval_definitions attached
  → Spawn eval runner (lightweight sandbox or inline)
  → For each eval: run against the diff/output
    → Rubric: score against criteria → PASS/FAIL
    → Command: run test commands → PASS if exit 0
    → Security: scan for secrets/API keys in output → PASS if none found
    → Policy: check compliance → PASS if no violations
  → If any eval FAILS (blocks_pr=true):
    → Set run approval_required = true
    → Create agent_run_approval record
    → Notify UI/webhook
  → If all pass: auto-continue
```

## Flow 5: Memory Propose→Approve (Target)

```
Run completes
  → Agent proposes memory candidate:
    "repo uses pnpm, install is 'pnpm install'"
  → Memory service stores candidate (status: 'pending')
  → UI shows: "New memory candidate: 'repo uses pnpm'. Approve?"
  → User approves → status = 'approved' → memory is durable
  → User rejects → status = 'rejected' → deleted after TTL
  → Next run with same repo → approved memories injected as context
```

## Flow 6: Billing Attribution (Target)

```
Sandbox calls model → LiteLLM tracks usage
  → Event: { run_id, tenant_id, api_key_id, model, tokens_in, tokens_out, cost, provider }
  → Written to provider_usage (with api_key_id added)
  → Billing rollup runs periodically:
    → Aggregate per (tenant_id, api_key_id, month)
    → Store in billing_usage table
  → API endpoint: GET /v1/usage?tenant=xxx&month=2026-06
  → Returns: { total_cost, by_key: [...], by_provider: [...], by_repo: [...] }
```

## Flow 7: Positive Debug Gate (Target)

```
Any request to __-prefixed debug action
  → Middleware checks: is ENVIRONMENT='production'?
    → YES → 404 "Debug actions not available in production"
    → NO → Check DEBUG_ACTIONS_ENABLED env var
      → true → allow (dev/staging)
      → false/absent → 404
```
