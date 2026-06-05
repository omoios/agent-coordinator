/**
 * StaticIdentity — in-memory fake adapter for IdentityTenancy driven by a
 * static config map. Dependencies injected via constructor; credentials,
 * tenants, and deny rules are caller-supplied (no hardcoded defaults).
 *
 * Spec: docs/design/sandboxes-and-snapshots/port-catalog.md §3 (Edge & tenancy)
 */

import type { IdentityTenancy, Decision, Principal } from "./identity";
import { InvalidCredentialError, WrongTenantError } from "./identity";

export interface StaticIdentityOptions {
  /** Map of credential → { principal, tenantId }. */
  credentials: Record<
    string,
    { principal: Principal; tenantId: string }
  >;

  /** Optional list of (resource, action) pairs that must always be denied. */
  deny?: Array<{ resource: string; action: string }>;
}

export class StaticIdentity implements IdentityTenancy {
  readonly name = "static";

  readonly #credentials: ReadonlyMap<
    string,
    { principal: Principal; tenantId: string }
  >;
  readonly #deny: ReadonlyMap<string, ReadonlySet<string>>;

  constructor(opts: StaticIdentityOptions) {
    this.#credentials = new Map(Object.entries(opts.credentials));

    const deny = new Map<string, Set<string>>();
    if (opts.deny) {
      for (const { resource, action } of opts.deny) {
        let actions = deny.get(resource);
        if (!actions) {
          actions = new Set();
          deny.set(resource, actions);
        }
        actions.add(action);
      }
    }
    this.#deny = deny;
  }

  async authenticate(credential: string): Promise<Principal> {
    if (!credential) {
      throw new InvalidCredentialError("credential is empty");
    }
    const entry = this.#credentials.get(credential);
    if (!entry) {
      // Expired credentials are not in the map — same path as unknown.
      throw new InvalidCredentialError("unknown credential");
    }
    return entry.principal;
  }

  async resolveTenant(principal: Principal): Promise<{
    tenantId: string;
    principalId: string;
  }> {
    // Linear scan — acceptable for the small static map in this fake.
    for (const entry of this.#credentials.values()) {
      if (entry.principal.id === principal.id) {
        return { tenantId: entry.tenantId, principalId: principal.id };
      }
    }
    throw new WrongTenantError(principal.id);
  }

  async authorize(
    _principal: Principal,
    resource: string,
    action: string,
  ): Promise<Decision> {
    const deniedActions = this.#deny.get(resource);
    if (deniedActions?.has(action)) {
      return {
        allow: false as const,
        reason: `action "${action}" on resource "${resource}" is denied`,
      };
    }
    return { allow: true as const };
  }
}
