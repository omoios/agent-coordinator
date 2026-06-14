import { describe, it, expect } from "vitest";
import {
  hasScopes,
  scopesToPermissions,
  isKnownScope,
  DEFAULT_SCOPES,
  APP_BOOTSTRAP_SCOPES,
  KNOWN_SCOPES,
  SCOPE_CAPABILITY,
  scopeGrantableByRole,
} from "../src/lib/require-scope";

describe("hasScopes", () => {
  it("grandfathers null scopes to full access", () => {
    expect(hasScopes(null, ["secrets:write"])).toBe(true);
    expect(hasScopes(null, ["sessions:read", "keys:mint"])).toBe(true);
  });

  it("allows when every required resource:action is present (AND)", () => {
    const s = { sessions: ["read", "write"], secrets: ["read"] };
    expect(hasScopes(s, ["sessions:read"])).toBe(true);
    expect(hasScopes(s, ["sessions:read", "sessions:write"])).toBe(true);
    expect(hasScopes(s, ["sessions:write", "secrets:read"])).toBe(true);
  });

  it("denies when any required action is missing", () => {
    const s = { sessions: ["read"] };
    expect(hasScopes(s, ["sessions:write"])).toBe(false);
    expect(hasScopes(s, ["sessions:read", "sessions:stop"])).toBe(false);
    expect(hasScopes(s, ["secrets:read"])).toBe(false);
  });

  it("denies on an empty scope object (explicitly no grants ≠ grandfather)", () => {
    expect(hasScopes({}, ["sessions:read"])).toBe(false);
  });
});

describe("scopesToPermissions", () => {
  it("groups flat scopes into resource → action[]", () => {
    expect(scopesToPermissions(["sessions:read", "sessions:write", "secrets:read"])).toEqual({
      sessions: ["read", "write"],
      secrets: ["read"],
    });
  });

  it("round-trips with hasScopes", () => {
    const perms = scopesToPermissions(DEFAULT_SCOPES);
    expect(hasScopes(perms, ["sessions:write"])).toBe(true);
    expect(hasScopes(perms, ["secrets:write"])).toBe(false);
  });
});

describe("isKnownScope", () => {
  it("accepts every taxonomy entry and rejects unknowns", () => {
    for (const s of KNOWN_SCOPES) expect(isKnownScope(s)).toBe(true);
    expect(isKnownScope("sessions:delete_everything")).toBe(false);
    expect(isKnownScope("repos:write")).toBe(false);
    expect(isKnownScope("")).toBe(false);
  });

  it("default scopes are least-privilege (no secrets/audit/keys)", () => {
    expect(DEFAULT_SCOPES).not.toContain("secrets:read");
    expect(DEFAULT_SCOPES).not.toContain("secrets:write");
    expect(DEFAULT_SCOPES).not.toContain("audit:read");
    expect(DEFAULT_SCOPES).not.toContain("keys:mint");
    expect(DEFAULT_SCOPES).toContain("sessions:write");
  });

  it("bootstrap scopes are the broad app-working set (secrets + audit + keys)", () => {
    expect(APP_BOOTSTRAP_SCOPES).toContain("secrets:read");
    expect(APP_BOOTSTRAP_SCOPES).toContain("secrets:write");
    expect(APP_BOOTSTRAP_SCOPES).toContain("audit:read");
    expect(APP_BOOTSTRAP_SCOPES).toContain("keys:mint");
    for (const s of APP_BOOTSTRAP_SCOPES) expect(isKnownScope(s)).toBe(true);
  });
});

describe("scopeGrantableByRole — bounds a minted key's scope by the minter's role", () => {
  it("maps every known scope (a capability or null)", () => {
    for (const s of KNOWN_SCOPES) expect(s in SCOPE_CAPABILITY).toBe(true);
  });

  it("grants a scope only when the role's capability covers it", () => {
    // A synthetic narrow role: can read sessions + read runs, nothing else.
    const grants = { session: ["read"], run: ["read"] } as Record<string, readonly string[]>;
    expect(scopeGrantableByRole(grants, "sessions:read")).toBe(true); // session:read ✓
    expect(scopeGrantableByRole(grants, "runs:read")).toBe(true); // run:read ✓
    expect(scopeGrantableByRole(grants, "sessions:write")).toBe(false); // session:create ✗
    expect(scopeGrantableByRole(grants, "secrets:write")).toBe(false); // secret:create ✗
    expect(scopeGrantableByRole(grants, "environments:read")).toBe(false); // environment:read ✗
  });

  it("route-enforced scopes (audit:read → null capability) are always grantable here", () => {
    expect(scopeGrantableByRole({}, "audit:read")).toBe(true); // owner-gated on the route, not at mint
  });

  it("denies everything for a principal with no grants, and rejects unknown scopes", () => {
    expect(scopeGrantableByRole(undefined, "sessions:read")).toBe(false);
    expect(scopeGrantableByRole({ session: ["read"] }, "sessions:delete_everything")).toBe(false);
  });

  it("keys:mint requires key:create — the built-in member role (no key grant) cannot pass it", () => {
    expect(scopeGrantableByRole({ session: ["read"] }, "keys:mint")).toBe(false);
    expect(scopeGrantableByRole({ key: ["create"] }, "keys:mint")).toBe(true);
  });
});
