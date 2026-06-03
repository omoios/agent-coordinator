import { describe, it, expect } from "vitest";
import { buildSandboxStartedAudit } from "../src/lib/audit";

/**
 * Locks the sandbox.started audit gate + no-leak metadata (Phase 0.2). The DO
 * emit (session-do.ts doSpawn) only fires after a real Modal spawn, which cannot
 * succeed in vitest, so the behavioral guard lives on the pure helper instead:
 *  - FK gate: skip (null) for an api-key-only run (actor null) or a sandbox:*
 *    smoke session (no org) — those would FK-violate audit_log.user_id.
 *  - no-leak: metadata carries only ids, never a token/credential.
 */
describe("buildSandboxStartedAudit", () => {
  const session = { id: "sess-1", organization_id: "org-1", actor_user_id: "user-1" };

  it("builds the event for a real org + actor", () => {
    const ev = buildSandboxStartedAudit({ session, sandboxId: "sbx-9", providerObjectId: "modal-abc" });
    expect(ev).not.toBeNull();
    expect(ev!.action).toBe("sandbox.started");
    expect(ev!.organizationId).toBe("org-1");
    expect(ev!.userId).toBe("user-1");
    expect(ev!.targetType).toBe("session");
    expect(ev!.targetId).toBe("sess-1");
    const meta = JSON.parse(ev!.metadata ?? "{}");
    expect(meta.sandbox_id).toBe("sbx-9");
    expect(meta.provider_object_id).toBe("modal-abc");
  });

  it("returns null when actor_user_id is missing (api-key-only run) — FK guard", () => {
    expect(buildSandboxStartedAudit({ session: { ...session, actor_user_id: null } })).toBeNull();
    expect(buildSandboxStartedAudit({ session: { id: "s", organization_id: "org-1" } })).toBeNull();
  });

  it("returns null when organization_id is missing (sandbox:* smoke session) — FK guard", () => {
    expect(buildSandboxStartedAudit({ session: { ...session, organization_id: null } })).toBeNull();
    expect(buildSandboxStartedAudit({ session: { id: "s", actor_user_id: "user-1" } })).toBeNull();
  });

  it("never leaks a credential into metadata (only the two id keys)", () => {
    const ev = buildSandboxStartedAudit({ session, sandboxId: "sbx", providerObjectId: "modal-xyz" });
    const meta = JSON.parse(ev!.metadata ?? "{}");
    expect(Object.keys(meta).sort()).toEqual(["provider_object_id", "sandbox_id"]);
    expect(ev!.metadata).not.toMatch(/token|secret|bearer|ghs_|password|auth/i);
  });

  it("defaults missing ids to null, never undefined", () => {
    const ev = buildSandboxStartedAudit({ session });
    const meta = JSON.parse(ev!.metadata ?? "{}");
    expect(meta.sandbox_id).toBeNull();
    expect(meta.provider_object_id).toBeNull();
  });
});
