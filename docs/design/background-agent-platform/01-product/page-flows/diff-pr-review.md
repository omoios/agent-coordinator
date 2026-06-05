# Diff / PR Review Page

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

## Purpose

A focused page for reviewing agent-created changes.

## Layout

```txt
┌─────────────────────────────────────────────────────────────┐
│ Draft PR: Fix checkout tests                                │
│ Status: Evals Passed · Tests Passed · Awaiting Approval      │
├───────────────┬─────────────────────────────────────────────┤
│ Changed Files │ Split Diff                                  │
│               │                                             │
│ session.ts    │ - old line                                  │
│ tests.ts      │ + new line                                  │
│ README.md     │                                             │
├───────────────┴─────────────────────────────────────────────┤
│ Test output | Eval results | Agent summary | Risk section   │
│ [Approve PR] [Request Changes] [Discard] [Rerun Tests]      │
└─────────────────────────────────────────────────────────────┘
```

## Must-have features

- File list
- Diff viewer
- Test result summary
- Eval result summary
- PR title/body preview
- Approval/request changes/discard buttons

## Missing if skipped

- Users cannot trust what will be sent to GitHub.
- Approval becomes guesswork.
- Failed quality gates are less visible.
