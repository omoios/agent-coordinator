# Gate Contract Checklist

**Playbook:** 08-data-plane-integration-uvx-modal  
**Version:** 1.0  
**Purpose:** Reusable checklist applied after every sub-playbook branch completion

---

## Pre-Gate Verification

### 1. Sub-Playbook Completion
- [ ] All tasks in sub-playbook marked complete
- [ ] No orphaned or pending tasks
- [ ] Task outputs documented

### 2. Evidence Collection
- [ ] Logs captured and stored in phase directory
- [ ] Configuration changes documented
- [ ] Test results recorded
- [ ] Screenshots/diagrams saved (if applicable)

### 3. Quality Checks
- [ ] Code review completed (if applicable)
- [ ] Tests passing (unit/integration/e2e)
- [ ] Lint/type checks passing
- [ ] Security scan clean

---

## Gate Decision Framework

### PASS Requirements (ALL must pass)

| Check | Description | Verified |
|-------|-------------|----------|
| Completion | All sub-playbook tasks completed | [ ] |
| Evidence | Required artifacts present in phase directory | [ ] |
| Quality | No critical errors or blockers | [ ] |
| Contracts | Output contracts satisfied | [ ] |
| Rollback | Rollback point documented and accessible | [ ] |

### FAIL Triggers (ANY triggers failure)

| Check | Description | Present |
|-------|-------------|---------|
| Critical Blocker | Unresolved blocker blocking progress | [ ] |
| Contract Breach | Cannot satisfy output contracts | [ ] |
| Evidence Gap | Missing required evidence artifacts | [ ] |
| Rollback Risk | Rollback untested or broken | [ ] |

### BLOCKED Conditions (ANY triggers blocked status)

| Check | Description | Present |
|-------|-------------|---------|
| External Dep | Waiting on external team/system | [ ] |
| Upstream Block | Required upstream phase incomplete | [ ] |
| Resource Limit | Quota, access, or resource constraint | [ ] |
| Escalation Needed | Requires decision/approval from others | [ ] |

---

## Output Contract Verification

### Standard Output Contracts

| Contract ID | Description | Destination | Verified |
|-------------|-------------|-------------|----------|
| OUT-001 | Configuration state | Downstream phases | [ ] |
| OUT-002 | Resource identifiers | Downstream phases | [ ] |
| OUT-003 | Access credentials (references only) | Downstream phases | [ ] |
| OUT-004 | Test results | Audit trail | [ ] |
| OUT-005 | Rollback procedure | Emergency docs | [ ] |

### Contract Validation Steps

1. **Identify Contracts:** List all output contracts for this phase
2. **Verify Content:** Check contract content is complete and accurate
3. **Test Accessibility:** Ensure downstream phases can access contracts
4. **Document Location:** Record where contracts are stored
5. **Version Check:** Confirm contract versions match expectations

---

## Rollback Verification

### Rollback Readiness

| Check | Description | Verified |
|-------|-------------|----------|
| RB-001 | Rollback target identified | [ ] |
| RB-002 | Rollback procedure documented | [ ] |
| RB-003 | Rollback tested in non-production | [ ] |
| RB-004 | Data backup verified | [ ] |
| RB-005 | Rollback time estimate known | [ ] |

### Rollback Triggers

Document conditions that would trigger rollback:
- [ ] Critical failure in downstream phase
- [ ] Data corruption detected
- [ ] Security vulnerability discovered
- [ ] Performance degradation beyond threshold

---

## Post-Gate Actions

### If PASS

- [ ] Update playbook status
- [ ] Notify downstream phase owners
- [ ] Archive phase evidence
- [ ] Update project dashboard

### If FAIL

- [ ] Document failure reason
- [ ] Create remediation plan
- [ ] Assign remediation owner
- [ ] Set retry schedule
- [ ] Notify stakeholders

### If BLOCKED

- [ ] Document blocker details
- [ ] Identify blocker owner
- [ ] Set follow-up date
- [ ] Escalate if needed
- [ ] Notify dependent phases

---

## Sign-off

**Gate Keeper:** _________________  
**Date:** _________________  
**Decision:** [ ] PASS  [ ] FAIL  [ ] BLOCKED

**Notes:**
