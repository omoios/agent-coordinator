/**
 * SourceControl — "abstract any git provider" (port-catalog.md §3, Resource plane).
 *
 * The control plane uses this port to clone repos (via short-lived credentials),
 * push outcome branches, and open pull/merge requests. The interface is
 * provider-neutral: names (tenantId, repo, branch) are caller-supplied strings;
 * no hardcoded defaults, no provider-specific concepts.
 *
 * Spec: docs/design/sandboxes-and-snapshots/port-catalog.md §3 (Resource plane)
 * Invariants: provider-neutral, DI-only, top-level import type, tenant-scoped.
 */

// ---------------------------------------------------------------------------
// Domain types
// ---------------------------------------------------------------------------

export interface PushSpec {
  tenantId: string;
  repo: string;
  branch: string;
  commits: number;
}

export interface PrSpec {
  tenantId: string;
  repo: string;
  head: string;
  base: string;
  title: string;
}

// ---------------------------------------------------------------------------
// Port
// ---------------------------------------------------------------------------

export interface SourceControl {
  /** Adapter label — "fake" | "github" | "gitlab"; never a default or fallback. */
  readonly name: string;

  /**
   * Return a short-lived credential (token) a sandbox can use to clone `repo`
   * on behalf of `tenantId`. The credential expires after the sandbox lifetime.
   *
   * MUST throw a `SourceControlAccessError` when the tenant is not entitled
   * to access the repo (cross-tenant ACL — always fail closed).
   */
  cloneCred(tenantId: string, repo: string): Promise<string>;

  /**
   * Push commits to `branch` on `repo`. The caller owns sequencing and
   * conflict-resolution; this is a synchronous barrier — when it resolves
   * the push has been accepted.
   *
   * Fault: throws `SourceControlConflictError` when the remote rejects the push
   * (stale base, non-fast-forward, or any provider-level conflict).
   */
  push(spec: PushSpec): Promise<void>;

  /**
   * Open a pull/merge request. Returns the provider-absolute URL where the
   * PR can be reviewed.
   *
   * Fault: throws `SourceControlAccessError` when the tenant lacks PR-creation
   * rights on this repo.
   */
  createPR(spec: PrSpec): Promise<string>;
}

// ---------------------------------------------------------------------------
// Typed errors (fault philosophy: every hostile input REJECTS with a typed Error
// or is a clear no-op/notify — NEVER silently corrupt or crash.)
// ---------------------------------------------------------------------------

export class SourceControlAccessError extends Error {
  constructor(tenantId: string, repo: string) {
    super(`tenant ${tenantId} does not have access to repo ${repo}`);
    this.name = "SourceControlAccessError";
  }
}

export class SourceControlConflictError extends Error {
  constructor(branch: string) {
    super(`push conflict on branch ${branch}`);
    this.name = "SourceControlConflictError";
  }
}
