/**
 * testUtils-style test client — fluent ergonomics over the harness-native factories
 * in ./auth.ts. The point: take a call you'd make from the CLI (x-api-key) or the
 * chat UI (cookie session) and run it VERBATIM in a test, against the real worker.
 *
 *   const t = await TestKit.setup();          // schema already migrated; no-op
 *   const alice = await t.signup("alice");     // owner of a fresh personal org
 *
 *   // chat-style (cookie principal):
 *   const r = await alice.call("POST", "/api/sessions", { title: "x" });
 *   expect(r.status).toBe(201);
 *
 *   // CLI-style (scoped x-api-key) — same path + body, different credential:
 *   const cli = await alice.asKey(["sessions:read", "sessions:write"]);
 *   const list = await cli.call("GET", "/api/sessions");
 *
 * Why not Better Auth's `testUtils` plugin? Its `auth.$context.test.*` helpers need
 * a Node-context auth instance with a live DB. This project runs auth INSIDE the
 * Cloudflare Worker isolate (@cloudflare/vitest-pool-workers) on Postgres; tests
 * drive it over HTTP via SELF.fetch and seed via the PG harness (the miniflare
 * HYPERDRIVE binding — the SAME database the worker reads/writes). This kit gives
 * the same factory ergonomics expressed in that model — see ./auth.ts header for
 * the full why.
 */
import {
  resetSchema,
  signupPrincipal,
  authFetch,
  keyFetch,
  mintApiKey,
  setRole,
  addOrgMembership,
  sessionTokenFor,
  setActiveOrg,
  entitleRepo,
  auditCount,
  waitForAudit,
  type Principal,
} from "./auth";

export type { Principal };
export { auditCount, waitForAudit };

export interface CallResult<T = unknown> {
  status: number;
  ok: boolean;
  /** Parsed JSON body, or undefined if the response had no JSON body. */
  body: T | undefined;
  /** The raw Response (un-consumed — `body` was read from a clone). */
  res: Response;
}

/** A caller bound to one credential (cookie session or x-api-key). */
export class Caller {
  constructor(
    protected readonly mode: "cookie" | "key",
    protected readonly credential: string,
  ) {}

  /** Raw fetch with this caller's credential applied. */
  fetch(method: string, path: string, body?: unknown): Promise<Response> {
    return this.mode === "cookie"
      ? authFetch(method, path, this.credential, body)
      : keyFetch(method, path, this.credential, body);
  }

  /** fetch + parse: returns {status, ok, body, res}. Never throws on non-2xx. */
  async call<T = unknown>(method: string, path: string, body?: unknown): Promise<CallResult<T>> {
    const res = await this.fetch(method, path, body);
    let parsed: T | undefined;
    try {
      parsed = (await res.clone().json()) as T;
    } catch {
      parsed = undefined;
    }
    return { status: res.status, ok: res.ok, body: parsed, res };
  }
}

/**
 * A signed-up user: a cookie-bound Caller plus the seed helpers (mint keys, switch
 * org, set role, entitle a repo). `call(...)` on this object is the chat/cookie path.
 */
export class TestUser extends Caller {
  constructor(readonly principal: Principal) {
    super("cookie", principal.cookie);
  }

  get userId(): string {
    return this.principal.userId;
  }
  /** The personal-workspace org auto-created at signup. */
  get orgId(): string {
    return this.principal.orgId;
  }
  get cookie(): string {
    return this.principal.cookie;
  }

  /** Mint a scoped api-key and return the bare key string. */
  mintKey(scopes: string[]): Promise<string> {
    return mintApiKey(this.principal.cookie, scopes);
  }

  /** Mint a scoped api-key and return a Caller bound to it (the CLI path). */
  async asKey(scopes: string[]): Promise<Caller> {
    return new Caller("key", await this.mintKey(scopes));
  }

  /** A Caller bound to an already-minted key (e.g. to reuse one key across calls). */
  withKey(key: string): Caller {
    return new Caller("key", key);
  }

  /** Set this user's role in an org (defaults to their personal org). */
  setRole(role: string, organizationId: string = this.orgId): Promise<void> {
    return setRole(this.userId, organizationId, role);
  }

  /** Add this user to a NEW org with the given role; returns the org id. */
  joinNewOrg(role: string, opts?: { name?: string }): Promise<string> {
    return addOrgMembership(this.userId, role, opts);
  }

  /** Point this user's active session at an org (or null for personal fallback). */
  async switchActiveOrg(organizationId: string | null): Promise<void> {
    const token = await sessionTokenFor(this.userId, /* activeOrgIsNull */ true);
    await setActiveOrg(token, organizationId);
  }

  /** Entitle this user's org to a repo (seed a GitHub App installation). */
  entitle(
    owner: string,
    name: string,
    opts?: { selection?: "all" | "selected"; installationId?: number },
  ): Promise<number> {
    return entitleRepo(this.orgId, this.userId, { owner, name, ...opts });
  }
}

/** Top-level kit: schema setup + signup factory. */
export const TestKit = {
  /** Ensure schema (no-op; the PG schema is migrated once by the vitest
   *  globalSetup against the shared test DB). Kept for kit-symmetry in beforeAll. */
  async setup(): Promise<typeof TestKit> {
    await resetSchema();
    return TestKit;
  },

  /** Sign up a fresh user (owner of a new personal org) and return a TestUser. */
  async signup(emailPrefix: string): Promise<TestUser> {
    return new TestUser(await signupPrincipal(emailPrefix));
  },
};

/** Convenience: sign up without going through TestKit (schema already migrated). */
export async function signup(emailPrefix: string): Promise<TestUser> {
  return new TestUser(await signupPrincipal(emailPrefix));
}

/** Convenience: schema-ensure no-op (alias of resetSchema for kit-symmetry in beforeAll). */
export const setupSchema = resetSchema;
