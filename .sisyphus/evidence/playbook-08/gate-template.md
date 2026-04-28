# Phase Gate Decision Record

**Phase:** [phase-name]  
**Date:** [YYYY-MM-DD]  
**Owner:** [name]  
**Playbook:** 08-data-plane-integration-uvx-modal

---

## Gate Decision

**Status:** [ ] PASS  [ ] FAIL  [ ] BLOCKED

### Decision Summary
Brief explanation of the gate decision and rationale.

---

## PASS Criteria (All must be true)

- [ ] All sub-playbook tasks completed
- [ ] Evidence artifacts collected in phase directory
- [ ] No critical blockers remaining
- [ ] Output contracts satisfied for downstream phases
- [ ] Rollback point documented and tested

---

## FAIL Criteria (Any triggers failure)

- [ ] Critical blocker unresolved after remediation attempts
- [ ] Output contracts cannot be satisfied
- [ ] Evidence artifacts missing or incomplete
- [ ] Rollback point untested or non-functional

---

## BLOCKED Criteria

- [ ] External dependency not met
- [ ] Upstream phase not completed
- [ ] Resource constraint (quota, access, etc.)
- [ ] Requires escalation or decision from other team

---

## Blocker List

| ID | Blocker | Severity | Owner | Target Resolution | Status |
|----|---------|----------|-------|-------------------|--------|
| 1 | | | | | [ ] Open [ ] Resolved |
| 2 | | | | | [ ] Open [ ] Resolved |
| 3 | | | | | [ ] Open [ ] Resolved |

---

## Rollback Pointer

**Rollback Target:** [phase-X or initial-state]  
**Rollback Command/Procedure:**
```bash
# Document exact rollback steps here
```

**Rollback Verification:**
- [ ] Rollback procedure tested
- [ ] Data state verified post-rollback
- [ ] No orphaned resources

---

## Evidence Artifacts

| Artifact | Location | Status |
|----------|----------|--------|
| | | [ ] Present |
| | | [ ] Present |
| | | [ ] Present |

---

## Output Contracts

### Provided to Downstream Phases

| Contract | Description | Verified |
|----------|-------------|----------|
| | | [ ] Yes |
| | | [ ] Yes |

### Required from Upstream Phases

| Contract | Source Phase | Received |
|----------|--------------|----------|
| | | [ ] Yes |
| | | [ ] Yes |

---

## Sign-off

**Gate Keeper:** _________________  
**Date:** _________________  
**Signature/Approval:** [ ] Approved  [ ] Rejected  [ ] Deferred

---

## Notes

Additional context, observations, or follow-up items.
