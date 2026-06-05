# Memory System — Usage Examples

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

---

## Example 1: Agent Proposes a Memory

```
Agent finished fixing checkout tests. It learned something:

  Agent calls:
    memorySystem.propose({
      runId: "run_123",
      proposedPath: "/memories/proposed/checkout-test-setup.md",
      proposedContentMd: `# Checkout Test Setup

The checkout tests require a mock Stripe session.
Use \`createMockStripeSession({ amount: 1000, currency: 'usd' })\`
in the test's \`beforeEach\` block.

File: src/__tests__/checkout.test.ts`,
      reason: "Three runs failed because engineers didn't know about the Stripe mock setup requirement.",
    })

  Result: Candidate is created with status "pending"

  UI shows (in Chat workspace):
    💡 Run #123 produced 1 memory candidate
    ┌─────────────────────────────────────────────┐
    │  checkout-test-setup.md                     │
    │  The checkout tests require a mock Stripe    │
    │  session...                                  │
    │                                              │
    │  [Approve] [Edit] [Reject]                   │
    └─────────────────────────────────────────────┘
```

---

## Example 2: Recall at Run Start

```
Task: "Fix the failing payment tests"

MemorySystem.recall():
  query: "payment tests failing"
  scope: repo:web-app

  Vector search returns:
    1. "checkout-test-setup" — relevance 0.92
       matched: "The checkout tests require a mock Stripe session"
    2. "stripe-webhook-known-issues" — relevance 0.78
       matched: "Webhook signature verification fails in test mode"
    3. "test-secrets" — relevance 0.65
       matched: "Tests need STRIPE_TEST_KEY env var"

These are written to /memories/recalled/current-run.md.

Agent reads them and says:
  "I see from the recalled memories that this repo's tests
   need a mock Stripe session and there's a known issue with
   webhook signature verification in test mode."
```

---

## Example 3: Auto-Approval (Low-Risk Fact)

```
Agent proposes:
  proposedPath: "/memories/proposed/repo-uses-pnpm.md"
  proposedContentMd: "This repo uses pnpm as its package manager."
  reason: "Factual observation about repo setup."

Auto-approval check:
  - isShort: true (35 characters)
  - noSecrets: true
  - factual: true (matches "this repo uses" pattern)
  - threshold: 0.85 → passes

Result: Auto-approved. No human needed.
Memory is immediately available for recall.
```

---

## Example 4: Memory Deletion (GDPR)

```
User requests deletion of a specific memory.

  memorySystem.delete("/memories/repo/known-issues.md")

  Effects:
    1. VFS soft-deletes the file (agent_files.deleted_at = now)
    2. Vector store removes all chunks where sourcePath matches
    3. 24h cool-down, then hard delete
    4. Audit trail: "Memory /memories/repo/known-issues.md
       deleted by user user_abc at 2026-06-03T12:00:00Z"
```
