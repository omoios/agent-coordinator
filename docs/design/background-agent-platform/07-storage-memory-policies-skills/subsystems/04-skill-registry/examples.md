# Skill Registry — Usage Examples

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

---

## Example 1: Skill Activation at Run Start

```
Task: "Add Stripe webhook handler to our Next.js app"

SkillRegistry.activateForTask():
  Score all available skills:

  1. "stripe-webhook"     → score: 0.95 (keywords: stripe, webhook, payment)
  2. "nextjs-route"       → score: 0.70 (keywords: route, endpoint, api)
  3. "test-repair"        → score: 0.35 (partial: test)
  4. "pr-review"          → score: 0.10 (no match — filtered out)

  Top 3 activated:
    - stripe-webhook v3  (relevance: 95%)
    - nextjs-route v2    (relevance: 70%)
    - test-repair v1     (relevance: 35%)

Agent reads /skills/_activated/ and sees:
  ┌─────────────────────────────────────┐
  │ Activated Skills:                    │
  │                                     │
  │ 🔧 stripe-webhook v3 (95%)          │
  │    Implement Stripe webhook endpoint │
  │    with signature verification       │
  │                                     │
  │ 🔧 nextjs-route v2 (70%)            │
  │    Add a new Next.js API route       │
  │                                     │
  │ 🔧 test-repair v1 (35%)             │
  │    Fix failing test patterns         │
  └─────────────────────────────────────┘
```

---

## Example 2: Publish a New Skill

```
User (or admin) publishes a new team skill:

  skillRegistry.publish({
    name: "react-component-generator",
    description: "Generate a new React component with tests and stories",
    keywords: ["react", "component", "test", "storybook"],
    languages: ["TypeScript"],
    scope: { type: "team", id: "team_frontend" },
    content: `## Procedure
1. Create component file in src/components/
2. Create test file with React Testing Library
3. Create Storybook story
4. Export from index.ts
5. Run pnpm test to verify`,
    assets: [
      {
        name: "template.tsx",
        content: "import React from 'react';\n\nexport const Component = () => { ... }",
      },
    ],
    author: "user_abc",
  })

Result:
  Path: /skills/react-component-generator/SKILL.md
  Version: 1
  Also created: /skills/react-component-generator/template.tsx
```

---

## Example 3: Skill Update with Versioning

```
Existing skill "stripe-webhook" is at version 2.
A user improves it:

  skillRegistry.publish({
    name: "stripe-webhook",
    ...updatedContent,
  })

  - Detects existing version: 2
  - Writes new version: 3
  - Previous version still available at:

    /skills/stripe-webhook/SKILL.md        → version 3 (latest)
    /skills/stripe-webhook/SKILL.v2.md     → version 2 (available)

  Versions are stored in agent_file_versions table.
```

---

## Example 4: Deprecate a Skill

```
A skill is obsolete (e.g., the old test framework is gone):

  skillRegistry.deprecate("mocha-test-setup",
    "This project migrated from Mocha to Vitest. Use vitest-setup instead.")

Result:
  /skills/mocha-test-setup/SKILL.md          → moved to _deprecated/
  /skills/_deprecated/mocha-test-setup/SKILL.md  ← (with DEPRECATED banner)

The skill no longer appears in activation results,
but is still readable if explicitly requested.
```
