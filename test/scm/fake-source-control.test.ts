import { describe, it, expect } from "vitest";
import {
  SourceControlAccessError,
  SourceControlConflictError,
} from "../../src/lib/scm/source-control";
import type { PushSpec, PrSpec } from "../../src/lib/scm/source-control";
import { FakeSourceControl } from "../../src/lib/scm/fake-source-control";

interface ExpectedErrorShape {
  name: string;
  message: string;
}

/**
 * Validate that a rejected path yields a typed error, not silent corruption
 * or an untyped crash (fault philosophy §7).
 */
function expectTypedError(
  err: unknown,
  expected: ExpectedErrorShape,
): void {
  expect(err).toBeInstanceOf(Error);
  const e = err as Error;
  expect(e.name).toBe(expected.name);
  expect(e.message).toMatch(expected.message);
}

describe("FakeSourceControl", () => {
  const TENANT_A = "tenant-alpha";
  const TENANT_B = "tenant-beta";
  const REPO_SHARED = "shared-repo";
  const REPO_A_ONLY = "alpha-private";
  const REPO_UNKNOWN = "unknown-repo";
  const CONFLICT_BRANCH = "stale-branch";

  const scm = new FakeSourceControl({
    access: {
      [TENANT_A]: [REPO_SHARED, REPO_A_ONLY],
      [TENANT_B]: [REPO_SHARED],
    },
    conflictBranches: new Set([CONFLICT_BRANCH]),
  });

  // ── cloneCred ─────────────────────────────────────────────────

  it("cloneCred returns a token for an allowed repo", async () => {
    const token = await scm.cloneCred(TENANT_A, REPO_A_ONLY);
    expect(token).toBe(`fake-token-${TENANT_A}`);
  });

  it("cloneCred throws SourceControlAccessError for a repo the tenant cannot access", async () => {
    const err = await scm
      .cloneCred(TENANT_B, REPO_A_ONLY)
      .catch((e) => e);
    expectTypedError(err, {
      name: "SourceControlAccessError",
      message: "tenant-beta does not have access to repo alpha-private",
    });
  });

  it("cloneCred throws SourceControlAccessError for an unknown repo", async () => {
    const err = await scm
      .cloneCred(TENANT_A, REPO_UNKNOWN)
      .catch((e) => e);
    expectTypedError(err, {
      name: "SourceControlAccessError",
      message: "tenant-alpha does not have access to repo unknown-repo",
    });
  });

  it("cloneCred throws SourceControlAccessError for an unknown tenant (fail-closed)", async () => {
    const err = await scm
      .cloneCred("tenant-unknown", REPO_SHARED)
      .catch((e) => e);
    expectTypedError(err, {
      name: "SourceControlAccessError",
      message: "tenant-unknown does not have access to repo shared-repo",
    });
  });

  // ── push ──────────────────────────────────────────────────────

  it("push resolves for a non-conflict branch", async () => {
    const spec: PushSpec = {
      tenantId: TENANT_A,
      repo: REPO_SHARED,
      branch: "feature/ok",
      commits: 3,
    };
    await expect(scm.push(spec)).resolves.toBeUndefined();
  });

  it("push throws SourceControlConflictError on a conflict branch", async () => {
    const spec: PushSpec = {
      tenantId: TENANT_A,
      repo: REPO_SHARED,
      branch: CONFLICT_BRANCH,
      commits: 1,
    };
    const err = await scm.push(spec).catch((e) => e);
    expectTypedError(err, {
      name: "SourceControlConflictError",
      message: `push conflict on branch ${CONFLICT_BRANCH}`,
    });
  });

  // ── createPR ──────────────────────────────────────────────────

  it("createPR returns a URL", async () => {
    const spec: PrSpec = {
      tenantId: TENANT_A,
      repo: REPO_SHARED,
      head: "feature/x",
      base: "main",
      title: "Add feature x",
    };
    const url = await scm.createPR(spec);
    expect(url).toMatch(/^https:\/\/fake-scm\.invalid\/.+\/pulls\/\d+$/);
    expect(url).toContain(REPO_SHARED);
  });

  it("createPR returns incrementing URLs across calls", async () => {
    const a: PrSpec = {
      tenantId: TENANT_A,
      repo: REPO_A_ONLY,
      head: "a",
      base: "main",
      title: "PR A",
    };
    const b: PrSpec = {
      tenantId: TENANT_B,
      repo: REPO_SHARED,
      head: "b",
      base: "main",
      title: "PR B",
    };
    // Fresh FakeSourceControl so counter starts at 1.
    const fresh = new FakeSourceControl({
      access: {
        [TENANT_A]: [REPO_A_ONLY],
        [TENANT_B]: [REPO_SHARED],
      },
    });
    const url1 = await fresh.createPR(a);
    const url2 = await fresh.createPR(b);

    expect(url1).toContain("/pulls/1");
    expect(url2).toContain("/pulls/2");
  });

  it("createPR throws SourceControlAccessError for a repo the tenant cannot access", async () => {
    const spec: PrSpec = {
      tenantId: TENANT_B,
      repo: REPO_A_ONLY,
      head: "feature/y",
      base: "main",
      title: "No access",
    };
    const err = await scm.createPR(spec).catch((e) => e);
    expectTypedError(err, {
      name: "SourceControlAccessError",
      message: "tenant-beta does not have access to repo alpha-private",
    });
  });

  // ── name ──────────────────────────────────────────────────────

  it("exposes the adapter name", () => {
    expect(scm.name).toBe("fake");
  });

  // ── default constructor (no options) ──────────────────────────

  it("default-constructed FakeSourceControl denies all access", async () => {
    const strict = new FakeSourceControl();
    const err = await strict
      .cloneCred("any-tenant", "any-repo")
      .catch((e) => e);
    expectTypedError(err, {
      name: "SourceControlAccessError",
      message: "any-tenant does not have access to repo any-repo",
    });
  });
});
