import { describe, it, expect } from "vitest";
import { buildApprovalGrantedAudit } from "../src/lib/audit";

/**
 * Locks the run.approval_granted approved-ONLY gate (DoD audit action) without
 * Postgres. The route-level assertion (test/runs-api.test.ts) only runs when pg0
 * is up; CI has no Postgres, so that invariant was silently unguarded there.
 * The decision gate now lives in this pure helper and is verified here directly.
 */
describe("buildApprovalGrantedAudit", () => {
  const base = { organizationId: "org-1", userId: "user-1", runId: "run-1" };

  it("builds the event for an 'approved' decision", () => {
    const ev = buildApprovalGrantedAudit({ ...base, decision: "approved", reviewerApiKeyId: "key-9" });
    expect(ev).not.toBeNull();
    expect(ev!.action).toBe("run.approval_granted");
    expect(ev!.organizationId).toBe("org-1");
    expect(ev!.userId).toBe("user-1");
    expect(ev!.targetType).toBe("run");
    expect(ev!.targetId).toBe("run-1");
    const meta = JSON.parse(ev!.metadata ?? "{}");
    expect(meta.decision).toBe("approved");
    expect(meta.reviewerApiKeyId).toBe("key-9");
  });

  it("returns null for 'changes_requested' (recorded, but NOT a grant)", () => {
    expect(buildApprovalGrantedAudit({ ...base, decision: "changes_requested" })).toBeNull();
  });

  it("returns null for 'discarded'", () => {
    expect(buildApprovalGrantedAudit({ ...base, decision: "discarded" })).toBeNull();
  });

  it("returns null for an empty or near-miss decision", () => {
    expect(buildApprovalGrantedAudit({ ...base, decision: "" })).toBeNull();
    expect(buildApprovalGrantedAudit({ ...base, decision: "approve" })).toBeNull();
    expect(buildApprovalGrantedAudit({ ...base, decision: "Approved" })).toBeNull();
  });

  it("defaults reviewerApiKeyId to null when absent (human reviewer)", () => {
    const ev = buildApprovalGrantedAudit({ ...base, decision: "approved" });
    const meta = JSON.parse(ev!.metadata ?? "{}");
    expect(meta.reviewerApiKeyId).toBeNull();
  });
});
