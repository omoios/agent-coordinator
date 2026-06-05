# Policy Engine — Design

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

---

## Layer 1 — Flat Diagram

```
What policies apply to this run?
                          │
                          ▼
               ┌─────────────────────┐
               │    PolicyEngine     │
               │                     │
               │  resolvePolicies()  │── reads from VFS (/policies/*)
               │  checkCompliance()  │── evaluates a proposed change
               │  detectConflicts()  │── finds contradictory rules
               └─────────────────────┘
                          │
              ┌───────────┴───────────┐
              │                       │
              ▼                       ▼
      ┌──────────────┐      ┌────────────────┐
      │   VFS        │      │  Compliance    │
      │ (/policies/) │      │  Checker       │
      └──────────────┘      └────────────────┘
```

**Policies are the constraints.** The agent reads them. The Policy Engine enforces them. The UI edits them. Everything goes through the same VFS path.

---

## Layer 2 — Pseudocode

```python
# Pseudocode: resolving policies for a run

def resolve_policies(run_context):
    policies = []

    # Walk the scope chain from nearest to platform
    for scope in run_context.scope_chain:
        files = vfs.list("/policies/", scope)
        for f in files:
            # If this path is already set by a nearer scope, skip
            if f.path in already_seen:
                continue
            policies.append(parse_policy(f))
            already_seen.add(f.path)

    return policies


def check_compliance(change, policies):
    results = []
    for policy in policies:
        if policy.applies_to(change):
            result = policy.evaluate(change)
            results.append(result)
    return results


def detect_conflicts(policies):
    # Two policies say opposite things about the same topic
    conflicts = []
    for a in policies:
        for b in policies:
            if a.topic == b.topic and a.effect != b.effect:
                conflicts.append((a, b))
    return conflicts
```

---

## Layer 3 — Near-Real TypeScript

```typescript
// ─── Core types ───

type PolicyEffect = "allow" | "deny" | "require_approval";

interface Policy {
  id: string;
  tenantId: string;
  path: string;                       // e.g., "/policies/security.md"
  title: string;
  rules: PolicyRule[];
  scope: ScopeRef;
  version: number;
}

interface PolicyRule {
  id: string;
  topic: string;                      // e.g., "production_db_access"
  effect: PolicyEffect;
  condition?: PolicyCondition;        // when does this rule trigger?
  priority: number;                   // higher = wins in conflict
}

interface PolicyCondition {
  field: "path" | "command" | "environment" | "file_pattern";
  operator: "matches" | "contains" | "in" | "not_in";
  value: string | string[];
}

// ─── Engine interface ───

interface PolicyEngine {
  resolvePolicies(context: RunContext): Promise<ResolvedPolicy[]>;

  checkCompliance(
    change: ProposedChange,
    policies: ResolvedPolicy[],
  ): Promise<ComplianceResult>;

  detectConflicts(policies: ResolvedPolicy[]): PolicyConflict[];
}

// ─── Compliance types ───

interface ProposedChange {
  type: "edit_file" | "run_command" | "open_pr" | "access_secret";
  path?: string;
  command?: string;
  filePattern?: string;
  environment?: string;
}

interface ComplianceResult {
  passed: boolean;
  ruleResults: RuleResult[];
  summary: string;
}

interface RuleResult {
  ruleId: string;
  ruleTitle: string;
  verdict: "pass" | "fail" | "needs_review";
  explanation: string;
}

interface PolicyConflict {
  topic: string;
  policyA: { path: string; ruleId: string; effect: PolicyEffect };
  policyB: { path: string; ruleId: string; effect: PolicyEffect };
  resolution?: PolicyEffect;  // manual or by priority
}

// ─── Implementation ───

class PolicyEngineImpl implements PolicyEngine {
  constructor(
    private vfs: VirtualFileSystem,
    private config: { strictMode: boolean; defaultEffect: PolicyEffect },
  ) {}

  async resolvePolicies(context: RunContext): Promise<ResolvedPolicy[]> {
    const seen = new Set<string>();
    const policies: Policy[] = [];

    // Walk scope chain nearest → platform
    for (const scope of context.scopeChain) {
      const files = await this.vfs.list("/policies/");

      for (const file of files) {
        // Respect scope inheritance: nearer scope wins the path
        const pathKey = file.path.replace("/policies/", "");
        if (seen.has(pathKey)) continue;
        seen.add(pathKey);

        const policy = this.parsePolicyFile(file);
        policies.push(policy);
      }
    }

    // Detect conflicts after resolution
    const conflicts = this.detectConflicts(policies);

    if (conflicts.length > 0 && this.config.strictMode) {
      // In strict mode, surface conflicts — don't silently pick a winner
      throw new PolicyConflictError(conflicts);
    }

    return policies.map(p => ({
      policy: p,
      inheritedFrom: this.resolveSourceScope(p, context),
    }));
  }

  async checkCompliance(
    change: ProposedChange,
    policies: ResolvedPolicy[],
  ): Promise<ComplianceResult> {
    const results: RuleResult[] = [];

    for (const { policy, inheritedFrom } of policies) {
      for (const rule of policy.rules) {
        if (!this.ruleApplies(rule, change)) continue;

        const passed = rule.effect === "allow"
          ? true
          : rule.effect === "deny"
            ? false
            : null; // require_approval

        results.push({
          ruleId: rule.id,
          ruleTitle: `${policy.title} / ${rule.topic}`,
          verdict: passed === true ? "pass"
            : passed === false ? "fail"
            : "needs_review",
          explanation: this.buildExplanation(rule, change, inheritedFrom),
        });
      }
    }

    return {
      passed: results.every(r => r.verdict === "pass"),
      ruleResults: results,
      summary: results
        .filter(r => r.verdict !== "pass")
        .map(r => `${r.ruleTitle}: ${r.verdict}`)
        .join("; "),
    };
  }

  detectConflicts(policies: Policy[]): PolicyConflict[] {
    const byTopic = new Map<string, PolicyRule[]>();

    for (const policy of policies) {
      for (const rule of policy.rules) {
        const existing = byTopic.get(rule.topic) ?? [];
        existing.push(rule);
        byTopic.set(rule.topic, existing);
      }
    }

    const conflicts: PolicyConflict[] = [];
    for (const [topic, rules] of byTopic) {
      if (rules.length < 2) continue;

      // Check if any two have different effects
      const effects = new Set(rules.map(r => r.effect));
      if (effects.size > 1) {
        // Find the pair with the most different effects
        const denyRule = rules.find(r => r.effect === "deny");
        const allowRule = rules.find(r => r.effect === "allow");
        if (denyRule && allowRule) {
          conflicts.push({
            topic,
            policyA: {
              path: this.findPolicyPath(policies, denyRule),
              ruleId: denyRule.id,
              effect: denyRule.effect,
            },
            policyB: {
              path: this.findPolicyPath(policies, allowRule),
              ruleId: allowRule.id,
              effect: allowRule.effect,
            },
            resolution: denyRule.priority > allowRule.priority
              ? "deny"
              : allowRule.priority > denyRule.priority
                ? "allow"
                : undefined, // equal priority = needs human
          });
        }
      }
    }

    return conflicts;
  }

  // ─── Private helpers ───

  private ruleApplies(rule: PolicyRule, change: ProposedChange): boolean {
    if (!rule.condition) return true; // unconditional rule

    const { field, operator, value } = rule.condition;
    const actual = (change as any)[field];
    if (!actual) return false;

    switch (operator) {
      case "matches": return actual === value;
      case "contains": return actual.includes(value as string);
      case "in": return (value as string[]).includes(actual);
      case "not_in": return !(value as string[]).includes(actual);
      default: return false;
    }
  }

  private parsePolicyFile(file: FileEntry): Policy {
    // Parse markdown frontmatter + rules
    // For v1, this is a simple line-by-line parser.
    // For v2, use a proper format like YAML frontmatter.
    const rules: PolicyRule[] = [];
    const lines = file.content.split("\n");

    for (const line of lines) {
      const match = line.match(/^-\s*(allow|deny|require_approval)\s+(.+)$/i);
      if (match) {
        rules.push({
          id: `rule_${rules.length}`,
          topic: match[2].trim(),
          effect: match[1].toLowerCase() as PolicyEffect,
          priority: 0,
        });
      }
    }

    return {
      id: `policy_${file.path}`,
      tenantId: file.metadata.scope.id,
      path: file.path,
      title: file.path.replace("/policies/", "").replace(".md", ""),
      rules,
      scope: file.metadata.scope,
      version: file.metadata.version,
    };
  }

  private buildExplanation(
    rule: PolicyRule,
    change: ProposedChange,
    inheritedFrom: ScopeRef,
  ): string {
    const action = rule.effect === "deny" ? "Blocked by"
      : rule.effect === "allow" ? "Allowed by"
      : "Requires approval by";
    const source = inheritedFrom
      ? `${inheritedFrom.type}:${inheritedFrom.id}`
      : "policy";
    return `${action} ${rule.topic} (${source})`;
  }

  private resolveSourceScope(policy: Policy, context: RunContext): ScopeRef {
    // The policy's own scope tells us where it was inherited from
    return policy.scope;
  }

  private findPolicyPath(policies: Policy[], rule: PolicyRule): string {
    return policies.find(p =>
      p.rules.some(r => r.id === rule.id),
    )?.path ?? "unknown";
  }
}
```

---

## Layer 4 — Policy Conflict Display (UI Model)

The Policy Engine feeds this model to the Agent Rules UI:

```typescript
interface PolicyConflictViewModel {
  topic: string;
  conflictType: "allow_vs_deny" | "allow_vs_require_approval" | "deny_vs_require_approval";
  sources: {
    scope: string;        // "Org: acme"
    file: string;         // "/policies/security.md"
    effect: string;       // "deny"
    rule: string;         // "production_db_access"
  }[];
  resolution: {
    status: "auto_resolved" | "needs_human" | "manual_override";
    winner?: string;
  };
}

// Rendered in the Agent Rules UI as:

// ⚠️ Conflict: production_db_access
// ┌──────────────────────────────────────────────┐
// │ Org: acme  says  DENY  (priority: 10)        │ ← wins
// │ Repo: web-app says  ALLOW (priority: 5)       │
// └──────────────────────────────────────────────┘
// Resolution: Auto-resolved (higher priority wins)
```

---

## Layer 5 — Wiring: How PolicyEngine Connects to VFS and Eval System

```typescript
// ─── Run setup: policies are resolved when a run starts ───
class RunOrchestrator {
  constructor(
    private policyEngine: PolicyEngine,
    private evalSystem: EvalSystem,     // from section 08
    private vfs: VirtualFileSystem,
  ) {}

  async prepareRun(runContext: RunContext): Promise<PreparedRun> {
    // 1. Resolve all policies
    const policies = await this.policyEngine.resolvePolicies(runContext);

    // 2. Check for conflicts
    const conflicts = this.policyEngine.detectConflicts(
      policies.map(p => p.policy),
    );
    if (conflicts.length > 0 && this.config.strictMode) {
      throw new PolicyConflictError(conflicts);
    }

    // 3. Make policies available to the agent via VFS
    //    (already done — policies are in /policies/ via VFS)

    // 4. Register compliance evals with the eval system
    for (const { policy } of policies) {
      await this.evalSystem.registerComplianceEval({
        policyId: policy.id,
        rules: policy.rules,
        runContext,
      });
    }

    return { policies, conflicts };
  }

  async checkChange(
    change: ProposedChange,
    runContext: RunContext,
  ): Promise<ComplianceDecision> {
    const policies = await this.policyEngine.resolvePolicies(runContext);
    const result = await this.policyEngine.checkCompliance(change, policies);

    if (!result.passed) {
      // Log to event stream
      await this.emitComplianceEvent(runContext.runId, result);

      // Block the change if any rule failed
      return { allowed: false, reason: result.summary };
    }

    return { allowed: true };
  }
}
```
