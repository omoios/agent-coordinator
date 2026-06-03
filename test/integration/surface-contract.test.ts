import { describe, it, expect, beforeAll } from "vitest";
import { SELF } from "cloudflare:test";
import { TestKit, type TestUser } from "../helpers/test-client";
import {
  ROUTES,
  KNOWN_SCOPES,
  DEFAULT_SCOPES,
  WIRED_AUDIT_ACTIONS,
  CAVEATS,
  type RouteSpec,
} from "../fixtures/expected-surface";

/**
 * Surface contract — asserts the live worker matches test/fixtures/expected-surface.ts,
 * the machine-checkable definition of done. This is the data-driven "check everything"
 * layer: instead of one hand-written test per route, it sweeps the fixture so a new
 * route (or a changed guard) that isn't reflected in the fixture shows up as a gap.
 *
 * Three universal invariants, swept across the fixture:
 *   1. anonymous callers never reach an authed route,
 *   2. a least-privilege api-key is denied where it lacks the scope,
 *   3. token-bearing GitHub routes refuse api-keys (human-only).
 * Plus caveat tripwires that flip RED when a known gap closes (update the fixture then).
 */

/** Fill `:param` segments with a throwaway value — guards fire before id resolution. */
function concrete(path: string): string {
  return path.replace(/:[^/]+/g, "x");
}

describe("surface contract — taxonomy is the single source of truth", () => {
  it("KNOWN_SCOPES has the expected 12-scope taxonomy", () => {
    expect([...KNOWN_SCOPES].sort()).toEqual(
      [
        "audit:read",
        "environments:read",
        "environments:write",
        "keys:mint",
        "runs:read",
        "runs:write",
        "secrets:read",
        "secrets:write",
        "sessions:connect",
        "sessions:read",
        "sessions:stop",
        "sessions:write",
      ].sort(),
    );
  });

  it("every scope referenced by a route is a known scope", () => {
    const known = new Set<string>(KNOWN_SCOPES);
    for (const r of ROUTES) {
      for (const s of r.scope ?? []) {
        expect(known.has(s), `${r.method} ${r.path} references unknown scope ${s}`).toBe(true);
      }
    }
  });

  it("DEFAULT_SCOPES is a subset of KNOWN_SCOPES", () => {
    const known = new Set<string>(KNOWN_SCOPES);
    for (const s of DEFAULT_SCOPES) expect(known.has(s)).toBe(true);
  });

  it("the wired audit actions are dotted action names (e.g. environment.created)", () => {
    expect(WIRED_AUDIT_ACTIONS.length).toBe(13);
    for (const a of WIRED_AUDIT_ACTIONS) expect(a).toMatch(/^[a-z_]+\.[a-z_]+$/);
  });
});

describe("surface contract — anonymous posture", () => {
  const authed = ROUTES.filter((r) => r.auth === "authed" && !r.websocket);
  let realSessionId: string;

  beforeAll(async () => {
    // Session sub-resources (resolveSessionAndDo) only run requireAuth when the
    // session EXISTS in D1 — a nonexistent id passes through to an empty sandbox DO
    // (see the passthrough doc test below). So the anon sweep must use a REAL session
    // id to exercise the auth gate; with a throwaway id it would test the passthrough.
    await TestKit.setup();
    const owner = await TestKit.signup("contract-anon");
    const r = await owner.call<{ id: string }>("POST", "/api/sessions", { title: "anon-fixture" });
    realSessionId = r.body!.id;
  });

  /** Use a real session id for /api/sessions/:id* paths; throwaway for everything else. */
  function anonPath(r: RouteSpec): string {
    const filled = concrete(r.path);
    return r.path.startsWith("/api/sessions/:id")
      ? filled.replace(/^\/api\/sessions\/x/, `/api/sessions/${realSessionId}`)
      : filled;
  }

  for (const r of authed) {
    it(`${r.method} ${r.path} denies anonymous (401)`, async () => {
      const res = await SELF.fetch(`http://localhost${anonPath(r)}`, { method: r.method });
      // requireAuth is the first line of every authed handler (and of
      // resolveSessionAndDo when the session is real) → anon is 401 before any
      // scope/capability/id logic.
      expect(res.status).toBe(401);
    });
  }
});

describe("surface contract — sandbox passthrough is intentional, not a leak", () => {
  // resolveSessionAndDo runs requireAuth ONLY when the session exists in D1. A
  // nonexistent id routes to a fresh `sandbox:<id>` DO (the sandbox-bridge handshake
  // path, which self-authenticates via token-hash inside the DO). So an anon read on
  // a made-up id returns an empty 200 — no auth, but also no data. This documents
  // that behavior so it isn't mistaken for a cross-tenant leak: real sessions (D1 row)
  // are always auth-gated (see the anonymous-posture sweep above).
  it("anon GET on a NONEXISTENT session id → empty 200 (sandbox DO, no data)", async () => {
    const res = await SELF.fetch("http://localhost/api/sessions/does-not-exist-xyz/messages");
    expect(res.status).toBe(200);
    const body = (await res.json()) as unknown;
    const count = Array.isArray(body) ? body.length : Array.isArray((body as { messages?: unknown[] })?.messages) ? (body as { messages: unknown[] }).messages.length : 0;
    expect(count, "the throwaway sandbox DO holds no messages").toBe(0);
  });
});

describe("surface contract — api-key scope enforcement (negative sweep)", () => {
  let owner: TestUser;
  const scoped = ROUTES.filter((r) => r.scope && !r.subResource && !r.websocket) as Array<
    RouteSpec & { scope: string[] }
  >;

  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup("contract-scope");
  });

  for (const r of scoped) {
    it(`${r.method} ${r.path} → 403 insufficient_scope for a key missing ${r.scope.join("+")}`, async () => {
      const missing = KNOWN_SCOPES.find((s) => !r.scope.includes(s))!;
      const caller = await owner.asKey([missing]); // a valid, non-grandfathered key that lacks the scope
      const { status, body } = await caller.call<{ error: string }>(r.method, concrete(r.path));
      expect(status).toBe(403);
      expect(body?.error).toBe("insufficient_scope");
    });
  }
});

describe("surface contract — GitHub routes are human-only", () => {
  let owner: TestUser;
  const humanOnly = ROUTES.filter((r) => r.humanOnly);

  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup("contract-human");
  });

  for (const r of humanOnly) {
    it(`${r.method} ${r.path} → 403 for an api-key`, async () => {
      const caller = await owner.asKey(["sessions:read"]); // valid key, any scope
      const { status, body } = await caller.call<{ error: string }>(r.method, concrete(r.path));
      expect(status).toBe(403);
      expect(body?.error ?? "").toMatch(/browser session/i);
    });
  }
});

describe("surface contract — kit validation (the pasteable call pattern)", () => {
  let owner: TestUser;
  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup("contract-kit");
  });

  it("cookie principal (chat path) can create then list a session", async () => {
    const created = await owner.call<{ id: string; organizationId: string }>("POST", "/api/sessions", {
      title: "kit-session",
    });
    expect(created.status).toBe(201);
    expect(created.body?.organizationId).toBe(owner.orgId);

    const list = await owner.call<Array<{ id: string }>>("GET", "/api/sessions");
    expect(list.status).toBe(200);
    expect(list.body?.some((s) => s.id === created.body!.id)).toBe(true);
  });

  it("api-key principal (CLI path) makes the SAME call with a scoped key", async () => {
    const cli = await owner.asKey(["sessions:read", "sessions:write"]);
    const created = await cli.call<{ id: string }>("POST", "/api/sessions", { title: "cli-session" });
    expect(created.status).toBe(201);
    const list = await cli.call<Array<{ id: string }>>("GET", "/api/sessions");
    expect(list.status).toBe(200);
  });

  it("an in-scope key is allowed where an out-of-scope key was denied", async () => {
    const reader = await owner.asKey(["environments:read"]);
    const { status } = await reader.call("GET", "/api/environments");
    expect(status).toBe(200);
  });
});

describe("surface contract — definition-of-done tripwires (caveats)", () => {
  it("documents the known not-yet-wired gaps", () => {
    expect(CAVEATS.length).toBeGreaterThan(0);
    for (const c of CAVEATS) {
      expect(c.summary.length, `${c.id} needs a summary`).toBeGreaterThan(0);
      expect(c.evidence.length, `${c.id} needs evidence`).toBeGreaterThan(0);
    }
  });

  it("has NO public /v1 API yet (flips RED when the external surface lands → update fixture)", async () => {
    const res = await SELF.fetch("http://localhost/v1/agent-runs", { method: "GET" });
    expect(res.status, "no /v1/* route is registered").toBe(404);
  });
});
