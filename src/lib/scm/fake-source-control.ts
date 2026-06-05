import type { PushSpec, PrSpec, SourceControl } from "./source-control";
import {
  SourceControlAccessError,
  SourceControlConflictError,
} from "./source-control";

export interface FakeSourceControlOptions {
  /**
   * Multi-tenant ACL: maps tenantId → list of repo names that tenant may access.
   * A tenant not present in the map accesses nothing (fail-closed).
   */
  access?: Record<string, string[]>;

  /**
   * Branch names that simulate a remote push conflict. Every push targeting a
   * branch in this set throws `SourceControlConflictError`.
   */
  conflictBranches?: Set<string>;
}

/**
 * In-memory FakeSourceControl for tests and the all-Fakes walking skeleton.
 *
 * - Multi-tenant ACL via constructor `access` mapping: an absent tenant or a
 *   repo not in the tenant's list -> `SourceControlAccessError`.
 * - Push conflicts via `conflictBranches` set.
 * - createPR returns a deterministically-incrementing fake URL.
 *
 * DI: constructor accepts optional `FakeSourceControlOptions`.
 * Meets the contract test (see test/scm/fake-source-control.test.ts).
 */
export class FakeSourceControl implements SourceControl {
  readonly name = "fake";

  readonly #access: Record<string, string[]>;
  readonly #conflictBranches: Set<string>;
  #prCounter = 0;

  constructor(opts?: FakeSourceControlOptions) {
    this.#access = opts?.access ?? {};
    this.#conflictBranches = opts?.conflictBranches ?? new Set<string>();
  }

  async cloneCred(tenantId: string, repo: string): Promise<string> {
    const allowed = this.#access[tenantId];
    if (!allowed || !allowed.includes(repo)) {
      throw new SourceControlAccessError(tenantId, repo);
    }
    return `fake-token-${tenantId}`;
  }

  async push(spec: PushSpec): Promise<void> {
    if (this.#conflictBranches.has(spec.branch)) {
      throw new SourceControlConflictError(spec.branch);
    }
  }

  async createPR(spec: PrSpec): Promise<string> {
    const allowed = this.#access[spec.tenantId];
    if (!allowed || !allowed.includes(spec.repo)) {
      throw new SourceControlAccessError(spec.tenantId, spec.repo);
    }
    this.#prCounter++;
    return `https://fake-scm.invalid/${spec.repo}/pulls/${this.#prCounter}`;
  }
}
