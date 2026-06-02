import { describe, it, expect } from "vitest";
import {
  hasScopes,
  scopesToPermissions,
  isKnownScope,
  DEFAULT_SCOPES,
  KNOWN_SCOPES,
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
});
