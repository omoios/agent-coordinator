# Babysitter-Style Completion Checklist

> **Status:** Target design — describes the intended system, not current implementation. Measure against the as-built review in `docs/design/agent-architecture-review/` and the live `docs/gaps-and-issues/` catalog.

Use this for agent workflows that must finish complete app slices.

## Before coding

- [ ] Read the phase goal.
- [ ] Identify allowed files.
- [ ] Identify forbidden files.
- [ ] Confirm output paths.
- [ ] Create a small implementation plan.
- [ ] Define completion criteria.

## During coding

- [ ] Keep changes scoped.
- [ ] Do not start unrelated refactors.
- [ ] Add empty states.
- [ ] Add loading states.
- [ ] Add error states.
- [ ] Add basic tests or test notes.
- [ ] Update docs for changed behavior.

## Before completion

- [ ] Run typecheck if available.
- [ ] Run lint if available.
- [ ] Run tests if available.
- [ ] Manually inspect key pages.
- [ ] Verify no secrets printed.
- [ ] Verify no unrelated files changed.
- [ ] Produce completion report.

## Completion report

```txt
What changed
How to test
Known limitations
Files changed
Risks
Follow-up tasks
```
