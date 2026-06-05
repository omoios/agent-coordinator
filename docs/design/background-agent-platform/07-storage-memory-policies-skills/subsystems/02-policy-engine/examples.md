# Policy Engine — Usage Examples

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

---

## Example 1: Resolve Policies at Run Start

```
Run Context:
  tenant = acme, repo = web-app, env = staging

Policy Engine resolves:
  1. Check env:staging    → no policies
  2. Check repo:web-app   → finds /policies/allowed-paths.md
  3. Check org:acme       → finds /policies/security.md
                            finds /policies/pr-rules.md
  4. Check platform       → finds /policies/defaults.md

Result: 4 policies, 12 rules total
```

---

## Example 2: Compliance Check — Blocked Edit

```
Agent tries to edit: .env.production

Policy: allowed-paths.md
  - allow src/**
  - allow tests/**
  - deny .env*

ComplianceResult:
  passed: false
  ruleResults:
    - rule: "allowed-paths / deny .env*"
      verdict: fail
      explanation: "Blocked by allowed-paths.md (repo:web-app)"
  summary: "Blocked by allowed-paths / deny .env*"

→ Change is blocked. Agent cannot proceed.
```

---

## Example 3: Conflict Detection

```
Org policy (acme):
  - deny production_db_access

Repo policy (web-app):
  - allow production_db_access

PolicyEngine.detectConflicts():
  Conflict found:
    topic: "production_db_access"
    policyA: /policies/security.md (org:acme)  → DENY  (priority: 10)
    policyB: /policies/rules.md (repo:web-app) → ALLOW (priority: 5)
    resolution: "auto_resolved — DENY wins (higher priority)"

UI displays:
  ⚠️ Conflict: production_db_access
  ┌──────────────────────────────────────────────┐
  │ Org: acme       says DENY  (priority: 10)    │ ← wins
  │ Repo: web-app   says ALLOW (priority: 5)     │
  └──────────────────────────────────────────────┘
```

---

## Example 4: Approval-Required Gate

```
Policy: pr-rules.md (org:acme)
  - require_approval production_pr

Agent finishes work and tries to open a ready-for-review PR.
Environment = production.

ComplianceResult:
  passed: false (blocked by require_approval)
  ruleResults:
    - rule: "pr-rules / production_pr"
      verdict: needs_review
      explanation: "Requires approval by pr-rules (org:acme)"

→ Approval card appears in the Chat UI.
→ Human must approve before the PR opens.
```
