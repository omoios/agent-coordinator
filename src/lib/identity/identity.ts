/**
 * IdentityTenancy port — authenticate, resolve tenant context, and authorize
 * access. Every other port receives a TenantContext (or a tenant-scoped ref)
 * so cross-tenant access always fails closed.
 *
 * Spec: docs/design/sandboxes-and-snapshots/port-catalog.md §3 (Edge & tenancy)
 * Faults: expired credential, principal in wrong tenant, authorize→deny,
 *         cross-tenant resource id.
 */

export interface Principal {
  id: string;
  displayName?: string;
}

export interface TenantContext {
  tenantId: string;
  principalId: string;
}

export type Decision =
  | { allow: true }
  | { allow: false; reason: string };

export interface IdentityTenancy {
  /** Adapter label — "static" | "better-auth" | "clerk"; never a default. */
  readonly name: string;

  /**
   * Authenticate a credential into a Principal.
   *
   * @throws {InvalidCredentialError} when the credential is unknown or empty
   *   (expired credentials are treated as unknown and also throw).
   */
  authenticate(credential: string): Promise<Principal>;

  /**
   * Resolve the tenant context for an already-authenticated principal.
   *
   * @throws {WrongTenantError} when the principal has no tenant mapping
   *   (cross-tenant guard — must fail closed).
   */
  resolveTenant(principal: Principal): Promise<TenantContext>;

  /**
   * Authorize a principal action on a resource.
   * Returns a Decision — never throws for a configured deny (that is a policy
   * decision, not an infrastructure error).
   */
  authorize(
    principal: Principal,
    resource: string,
    action: string,
  ): Promise<Decision>;
}

// ---------------------------------------------------------------------------
// Typed errors (fault catalog — reject-with-typed-error, never silent corrupt)
// ---------------------------------------------------------------------------

/** Credential is unknown, malformed, empty, or expired. */
export class InvalidCredentialError extends Error {
  constructor(message = "invalid credential") {
    super(message);
    this.name = "InvalidCredentialError";
  }
}

/** Principal is not mapped to any tenant. */
export class WrongTenantError extends Error {
  constructor(
    principalId: string,
    message?: string,
  ) {
    super(message ?? `principal ${principalId} has no tenant mapping`);
    this.name = "WrongTenantError";
  }
}
