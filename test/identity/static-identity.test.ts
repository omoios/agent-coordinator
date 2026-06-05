/**
 * StaticIdentity unit tests — contract + fault catalog coverage.
 *
 * Contract: authenticate(known) → principal, resolveTenant → TenantContext,
 *           authorize(undeny) → { allow: true }.
 * Faults:   authenticate(unknown/empty/expired) → throws InvalidCredentialError,
 *           resolveTenant(unmapped) → throws WrongTenantError,
 *           authorize(denied) → { allow: false, reason }.
 */

import { describe, it, expect } from "vitest";
import { StaticIdentity } from "../../src/lib/identity/static-identity";
import {
  InvalidCredentialError,
  WrongTenantError,
} from "../../src/lib/identity/identity";
import type { IdentityTenancy, Principal } from "../../src/lib/identity/identity";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ALICE: Principal = { id: "alice-1", displayName: "Alice" };
const BOB: Principal = { id: "bob-1" };

function fixture(): StaticIdentity {
  return new StaticIdentity({
    credentials: {
      "tok-alice": { principal: ALICE, tenantId: "tenant-a" },
      "tok-bob": { principal: BOB, tenantId: "tenant-b" },
    },
    deny: [{ resource: "sandbox:prod", action: "delete" }],
  });
}

// ---------------------------------------------------------------------------
// authenticate — contract + faults
// ---------------------------------------------------------------------------

describe("authenticate", () => {
  it("returns Principal for a known credential (contract)", async () => {
    const p = await fixture().authenticate("tok-alice");
    expect(p).toEqual(ALICE);
  });

  it("throws InvalidCredentialError for an unknown credential (fault)", async () => {
    await expect(fixture().authenticate("tok-unknown")).rejects.toThrow(
      InvalidCredentialError,
    );
  });

  it("throws InvalidCredentialError for an empty credential (fault)", async () => {
    await expect(fixture().authenticate("")).rejects.toThrow(
      InvalidCredentialError,
    );
  });

  it("treats expired credential as unknown — throws (fault)", async () => {
    // An expired credential is simply not in the static map.
    await expect(fixture().authenticate("tok-expired")).rejects.toThrow(
      InvalidCredentialError,
    );
  });
});

// ---------------------------------------------------------------------------
// resolveTenant — contract + faults
// ---------------------------------------------------------------------------

describe("resolveTenant", () => {
  it("returns TenantContext for a mapped principal (contract)", async () => {
    const ctx = await fixture().resolveTenant(ALICE);
    expect(ctx).toEqual({ tenantId: "tenant-a", principalId: "alice-1" });
  });

  it("maps different principals to different tenants", async () => {
    const id = fixture();
    const [ctxA, ctxB] = await Promise.all([
      id.resolveTenant(ALICE),
      id.resolveTenant(BOB),
    ]);
    expect(ctxA.tenantId).toBe("tenant-a");
    expect(ctxB.tenantId).toBe("tenant-b");
  });

  it("throws WrongTenantError for an unmapped principal (fault)", async () => {
    const stranger: Principal = { id: "stranger-1" };
    await expect(fixture().resolveTenant(stranger)).rejects.toThrow(
      WrongTenantError,
    );
  });

  it("includes the principal id in the WrongTenantError message (fault)", async () => {
    const stranger: Principal = { id: "stranger-1" };
    try {
      await fixture().resolveTenant(stranger);
      expect.unreachable("expected WrongTenantError");
    } catch (e: unknown) {
      if (e instanceof WrongTenantError) {
        expect(e.message).toContain("stranger-1");
      } else {
        throw e;
      }
    }
  });
});

// ---------------------------------------------------------------------------
// authorize — contract + faults
// ---------------------------------------------------------------------------

describe("authorize", () => {
  it("denies a configured (resource, action) pair (fault)", async () => {
    const d = await fixture().authorize(ALICE, "sandbox:prod", "delete");
    expect(d.allow).toBe(false);
    if (!d.allow) {
      expect(d.reason).toContain("delete");
      expect(d.reason).toContain("sandbox:prod");
    }
  });

  it("allows an unconfigured action on a resource with deny rules (contract)", async () => {
    const d = await fixture().authorize(ALICE, "sandbox:prod", "read");
    expect(d).toEqual({ allow: true });
  });

  it("allows any action on a resource without deny rules (contract)", async () => {
    const d = await fixture().authorize(ALICE, "sandbox:staging", "delete");
    expect(d).toEqual({ allow: true });
  });

  it("allows any action when no deny rules are configured (contract)", async () => {
    const id = new StaticIdentity({
      credentials: { "tok-x": { principal: { id: "x" }, tenantId: "t" } },
    });
    await expect(id.authorize({ id: "x" }, "anything", "do-it")).resolves.toEqual({
      allow: true,
    });
  });

  it("principal identity does not affect deny decision", async () => {
    // Deny rules are resource+action pairs, not principal-specific in this
    // simple adapter.
    const [dA, dB] = await Promise.all([
      fixture().authorize(ALICE, "sandbox:prod", "delete"),
      fixture().authorize(BOB, "sandbox:prod", "delete"),
    ]);
    expect(dA).toEqual(dB);
    if (!dA.allow) {
      expect(dB).toEqual({ allow: false, reason: expect.any(String) });
    }
  });
});

// ---------------------------------------------------------------------------
// Conformance
// ---------------------------------------------------------------------------

it("StaticIdentity satisfies the IdentityTenancy interface", () => {
  const id: IdentityTenancy = fixture();
  expect(id.name).toBe("static");
});
