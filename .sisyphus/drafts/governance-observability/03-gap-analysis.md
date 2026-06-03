# Gap Analysis — Governance & Observability

## Gap 1: Incomplete Audit Coverage (Small — ~1 day)

**Severity**: High — only 4 of 11+ event classes wired. Incident reconstruction from `audit_log` is impossible.

**Root cause**: `AuditActions` constants defined but wired at only 4 of 11 call sites.

**Current evidence**:
- `audit.log()` called at `index.ts:668` (session.create), `:739` (session.delete), `:1445` (secret.update), `:1498` (secret.delete)
- `grep 'AuditActions\.' src/` outside audit.ts — only at those 4 sites

**Fix direction**: Wire `SECRET_CREATED`, `RUN_CREATED`, `SANDBOX_STARTED`, `KEY_CREATED`, `APPROVAL_GRANTED`, `APPROVAL_REJECTED`, `CREDENTIALS_REVOKED`, `PR_OPENED`, `POLICY_BLOCKED` at their respective mutation sites.

## Gap 2: Negative Debug-Action Gate (Tiny — ~30 min)

**Severity**: Medium — safety depends on a config var staying absent.

**Root cause**: `debug-action-gate.ts` uses a negative check: debug actions allowed when `ALLOW_LOCAL_ORIGIN` is absent.

**Current evidence**:
- `src/lib/debug-action-gate.ts:14` — negative check
- If `ALLOW_LOCAL_ORIGIN` is mistakenly set in production, debug surfaces are exposed

**Fix direction**: Flip to positive: `ENVIRONMENT==='production'` or explicit `DEBUG_ACTIONS_ENABLED` boolean.

## Gap 3: No Public API Surface (Large — ~2 weeks)

**Severity**: High — product thesis is "spawn agents with an API call," but no public API exists.

**Current evidence**:
- No `/v1/agent-runs` endpoints
- All existing endpoints use internal paths (`/api/sessions`, etc.)
- Public API design defined in `docs/design/11-api-surface/public-api.md`

**Fix direction**: Build the 12 endpoints listed in the design. Route through the ordered safety gate (Phase 1).

## Gap 4: No Webhook System (Medium — ~1 week)

**Severity**: Medium — customer servers have no way to receive event notifications.

**Current evidence**: No webhook CRUD, delivery service, or event mapping exists.

**Fix direction**: Build webhook system per design.

## Gap 5: No Internal Agent API (Medium — ~3 days)

**Severity**: Medium — sandbox bootstrap depends on config push rather than contract fetch.

**Current evidence**: No `/internal/runs/:id/bootstrap` endpoint.

**Fix direction**: Build per design.

## Gap 6: No Eval System (Large — ~2-3 weeks)

**Severity**: Medium — quality gates before PR cannot exist without evals.

**Current evidence**: No eval_definitions, eval_runs, verdicts, or eval UI.

**Fix direction**: Phase 10 in the roadmap. Build after durable run store exists (it does).

## Gap 7: No Memory/Policy/Skill Model (Medium — ~1-2 weeks)

**Severity**: Low — value differentiator, not MVP-critical.

**Current evidence**: No propose→approve flow, no memory storage.

## Gap 8: No R2 Artifact Storage (Medium — ~1 week)

**Severity**: Medium — logs, diffs, and patches have no persistent home.

**Current evidence**: No R2 binding in `wrangler.jsonc`. No artifact upload path.

**Fix direction**: Add R2 binding, store artifacts with retention policy.

## Gap 9: No OTel Trace Structure (Medium — ~1 week)

**Severity**: Low — nice-to-have for end-to-end observability.

**Current evidence**: No trace_id/span_id in event model.

## Gap 10: No Per-Key Attribution or Billing Rollup (Medium — ~1 week)

**Severity**: Medium — cost cannot be attributed to the API key that initiated the run.

**Current evidence**: `provider_usage` keyed by org/session, not by API key.

**Fix direction**: Add `api_key_id` to `provider_usage`. Build billing rollup.
