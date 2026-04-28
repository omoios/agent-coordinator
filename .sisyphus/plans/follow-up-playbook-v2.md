# Follow-up Playbook v2 — Post-Step 9

## TL;DR

> **Quick Summary**: 12 independently shippable iterations building on the auth foundation (Steps 1–9). Session Durable Objects come first (Iteration 1), followed by the data plane (playbook 8), then email/GitHub/secrets/audit as needed. Each iteration is a "skip if you don't need it" menu item, not a dependency chain.

> **Deliverables**: See each iteration's completion checklist

> **Estimated Effort**: XL (12 iterations, ranging from Small to XL)
> **Parallel Execution**: YES — iterations are independent, can skip around
> **Critical Path**: Auth foundation → Iteration 1 (DOs) → Playbook 8 (data plane)

---

## Context

### Original Request

The user shared the full v2 follow-up playbook as project documentation. It defines the post-auth-foundation roadmap for `agent-coordinator`.

### Interview Summary

**Key Discussions**:
- Steps 1–5 of the auth foundation playbook are complete and pushed to GitHub
- Repo: https://github.com/omoios/agent-coordinator (private, omoios org)
- 38 tests passing, 0 TS errors
- Reference architecture files (01–05.md) and auth foundation playbook (06) are NOT yet in the project — need to be added
- The follow-up playbook references files 01–05.md for architecture context before starting Iteration 1

**Research Findings**:
- Test suite: `npx tsc --noEmit` clean, `npm test` passes (38 tests)
- Core source files exist and match expected structure
- Playbook reference files (01-05.md) are missing from project root — will need user to provide them

---

## Work Objectives

### Core Objective
Save the follow-up playbook v2 as a plan and run pre-flight verification of the codebase state to confirm readiness for iteration work.

### Concrete Deliverables
- This plan file: `.sisyphus/plans/follow-up-playbook-v2.md`
- Pre-flight report: current state of the project vs. what the playbook expects

### Definition of Done
- [ ] Playbook document saved to `.sisyphus/plans/`
- [ ] Pre-flight checks run and reported
- [ ] User knows which reference files are missing (01–05.md)

---

## Verification Strategy

### Test Decision
- **Infrastructure exists**: YES (Vitest)
- **Automated tests**: Not applicable — this is documentation/planning, not implementation
- **Agent-Executed QA**: Pre-flight verification commands (tsc, npm test, schema inspection)

---

## Execution Strategy

### Parallel Execution Waves

This is a single-task planning iteration — save the document, run verification, report findings.

### Pre-flight Verification

Before any iteration work, run:

```bash
# 1. Confirm the project exists and TypeScript is clean
npx tsc --noEmit
# Expected: 0 errors

# 2. Confirm the test suite passes
npm test
# Expected: 35+ tests passing, including "cross-org isolation" and "stale-org rejection"

# 3. Confirm the auth schema has the expected tables
wrangler d1 execute DB --local --command "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"

# 4. Confirm core files exist
ls -la src/lib/auth.ts src/lib/resolve-context.ts src/lib/session-repo.ts src/index.ts src/db/auth-schema.ts src/db/app-schema.ts

# 5. Confirm playbook reference files exist
ls -la 01-session-durable-object.md 02-data-plane-spawn.md 03-supervisor-bootstrap.md 04-bridge-communication.md 05-prompt-event-flow.md
```

---

## TODOs

---

## Final Verification Wave

- [ ] F1. **Pre-flight report delivered**: User knows whether the project is ready for iteration work, and which reference files are missing
- [ ] F2. **Playbook saved**: `.sisyphus/plans/follow-up-playbook-v2.md` contains the complete v2 playbook

---

## Commit Strategy

- No code changes — this is planning/documentation only. Committed when user asks.

---

## Success Criteria

### Final Checklist
- [ ] Playbook document saved to `.sisyphus/plans/`
- [ ] Pre-flight checks executed and findings reported to user
- [ ] User knows what's missing and can make an informed choice about next steps
