# Virtual Filesystem — Usage Examples

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

---

## Example 1: Agent Reads a Policy (Basic)

```
Scenario: Agent is about to edit a file and checks the security policy.

Agent calls:
  read_file("/policies/security.md")

VFS resolves:
  route  → /policies/* → DbStorageBackend (read-only)
  scope  → tenant=acme, repo=web-app, env=staging
  cache  → miss

DB query:
  SELECT content_md, version FROM agent_files
  WHERE tenant_id = 'acme'
    AND path = '/policies/security.md'
    AND kind = 'policy'
    AND (scope_type, scope_id) IN (
      ('environment', 'staging'),
      ('repo', 'web-app'),
      ('org', 'acme'),
      ('platform', 'default')
    )
  ORDER BY array_position(
    ARRAY['environment','repo','org','platform'],
    scope_type
  )
  LIMIT 1;

Returns:
  {
    path: "/policies/security.md",
    content: "# Security Policy\n- No production DB access\n- No hardcoded secrets\n- All PRs must be drafts",
    metadata: {
      kind: "policy",
      scope: { type: "org", id: "acme" },
      version: 4,
      writable: false
    }
  }
```

---

## Example 2: Agent Proposes a Memory (Write with Inheritance)

```
Scenario: Agent fixed an auth test and wants to save the lesson.

Agent calls:
  write_file(
    "/memories/proposed/auth-test-lesson.md",
    "# Auth Test Fix\nWhen session expiry fails, check ms vs seconds.\nFile: src/auth/session.test.ts"
  )

VFS resolves:
  route     → /memories/* → DbStorageBackend (read+write)
  scope     → tenant=acme, repo=web-app
  writeScope → { type: "run", id: "run_123" }  (proposed → run scope)

DB writes:
  INSERT INTO agent_files (tenant_id, scope_type, scope_id, path, kind,
                           content_md, writable_by_agent, created_by_type)
  VALUES ('acme', 'run', 'run_123',
          '/memories/proposed/auth-test-lesson.md',
          'memory',
          '# Auth Test Fix...',
          true,   -- proposed memories are writable by agents
          'agent');

  INSERT INTO memory_candidates (tenant_id, run_id, proposed_path,
                                 proposed_content_md, reason, status)
  VALUES ('acme', 'run_123',
          '/memories/proposed/auth-test-lesson.md',
          '# Auth Test Fix...',
          'Agent fixed a recurring auth test pattern that cost 3 failed runs',
          'pending');

Cache:
  invalidates /memories/ prefix for this tenant

Next time a human opens the Chat workspace:
  "This run produced 1 memory candidate. Review?"
```

---

## Example 3: Scope Inheritance When No Repo-Specific Policy Exists

```
Scenario: Repo "web-app" has no security.md. Org "acme" does.

Agent calls:
  read_file("/policies/security.md")

Scope chain (most specific first):
  → env:staging     (no security.md)
  → repo:web-app    (no security.md)
  → org:acme        (HAS security.md ← returns this)
  → platform:default

Even though the repo has no file, the org-level policy is
inherited. The agent sees the org policy as if it were local.

If the repo wants to override, it creates its own security.md
and the VFS returns that one instead (nearest scope wins).
```

---

## Example 4: Permission Denied — Agent Tries to Edit a Policy

```
Scenario: Agent tries to modify a read-only policy.

Agent calls:
  write_file("/policies/security.md", "# New content...")

VFS resolves:
  route → /policies/* → agentPermissions: ["read"]  ← no "write"!

Result:
  PermissionError: "Agent cannot write to /policies/security.md"

This is enforced at the route level, before any backend call.
The agent never even reaches the database.
```

---

## Example 5: Cache Behavior Across a Run

```
Scenario: Agent reads the same policy 3 times during a single run.

Time 0:00 — Agent reads /policies/security.md
  Cache: MISS
  Backend: fetches from DB (15ms)
  Cache: SET with TTL=300s

Time 0:05 — Agent reads /policies/security.md (same run)
  Cache: HIT
  Backend: not called (0ms)

Time 2:00 — Agent reads /policies/security.md (same run)
  Cache: HIT
  Backend: not called (0ms)

A human edits the policy via the Agent Rules page at time 1:00.
  The edit triggers cache.invalidateByPrefix("/policies/").
  Next read by agent sees fresh data.
```

---

## Example 6: List Skills (Directory Listing)

```
Scenario: Agent wants to know what skills are available.

Agent calls:
  list_dir("/skills/")

VFS resolves:
  route → /skills/* → DbStorageBackend (read-only)
  scope → tenant=acme, repo=web-app

DB query:
  SELECT path, content_md, version FROM agent_files
  WHERE tenant_id = 'acme'
    AND path LIKE '/skills/%'
    AND kind = 'skill'
    AND scope_type IN ('repo', 'org', 'platform')
  ORDER BY path;

Returns:
  [
    {
      path: "/skills/nextjs-route/SKILL.md",
      content: "# Next.js Route Skill\nHow to add a new route...",
      metadata: { version: 2, writable: false }
    },
    {
      path: "/skills/stripe-webhook/SKILL.md",
      content: "# Stripe Webhook Skill\nImplementation pattern...",
      metadata: { version: 1, writable: false }
    },
    {
      path: "/skills/test-repair/SKILL.md",
      content: "# Test Repair Workflow\n...",
      metadata: { version: 3, writable: false }
    }
  ]
```
