import { describe, it, expect, beforeAll } from "vitest";
import { TestKit, type TestUser } from "../helpers/test-client";

/**
 * DoD GAP #15 — SessionDO status FSM, the HTTP-observable / non-Modal slice.
 *
 * Two distinct status concepts exist and this file pins ONLY the one reachable
 * without a live sandbox:
 *
 *   - D1 `session_index.status` — surfaced by POST/GET /api/sessions[/:id].
 *     Defaults to "active" (src/db/app-schema.ts:16), returned verbatim by
 *     createSessionRepo.create/getById, and mutated ONLY by PATCH. /start does
 *     NOT advance it; the DO owns the spawn sub-state separately.
 *   - The DO `sandbox_state.status` ("pending" → "spawning" → "connecting" → …)
 *     lives inside SessionDO and is driven by /start → spawnSandbox. Its
 *     terminal completed|failed transitions are Modal-dependent and are
 *     exercised E2E only (test/e2e/*), NOT here.
 *
 * So the HTTP-observable, no-Modal progression we CAN pin:
 *   1. create {title}            → 201, D1 status = "active"  (initial state)
 *   2. GET /api/sessions/:id     → same status "active"
 *   3a. POST /:id/start on a TITLE-ONLY session → DO returns 409 with
 *       { error: "session not initialized — call /init first" }, because no
 *       repo means the create handler never POSTed /init to seed the DO
 *       (src/index.ts ~1322; src/do/session-do.ts handleStart).
 *   3b. POST /:id/start on a session created WITH a repo (entitlement shadow-
 *       allows in the test env, ENTITLEMENT_ENFORCE="shadow") → 200
 *       { success: true, status: "spawning" } — the spawn intent is accepted
 *       synchronously; spawnSandbox is fire-and-forget so the absent Modal does
 *       not change the 200 (session-do.ts handleStart).
 *   4. GET /api/sessions/:id after /start → D1 status STILL "active"
 *      (the D1 FSM is not advanced by /start by design).
 *
 * The only D1-status transition reachable here is the PATCH archive (active →
 * archived); that is covered by route.test.ts and is re-pinned minimally below
 * as the contrast that proves the D1 status IS mutable through its own path.
 */

describe("session FSM (HTTP-observable, no Modal) — D1 status is the initial state and stays 'active' through /start", () => {
  let owner: TestUser;

  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup("fsm-http");
  });

  it("POST /api/sessions {title} → 201 with the initial status 'active'", async () => {
    const created = await owner.call<{ id: string; status: string }>("POST", "/api/sessions", {
      title: "fsm-initial",
    });
    expect(created.status).toBe(201);
    // session_index.status defaults to "active" — the initial FSM state.
    expect(created.body?.status).toBe("active");
  });

  it("GET /api/sessions/:id returns the same 'active' status the create returned", async () => {
    const created = await owner.call<{ id: string; status: string }>("POST", "/api/sessions", {
      title: "fsm-get",
    });
    expect(created.status).toBe(201);
    const id = created.body!.id;

    const fetched = await owner.call<{ id: string; status: string }>("GET", `/api/sessions/${id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body?.id).toBe(id);
    expect(fetched.body?.status).toBe("active");
  });

  it("POST /:id/start on a title-only session → 409 'session not initialized' (no /init seeded the DO)", async () => {
    const created = await owner.call<{ id: string }>("POST", "/api/sessions", {
      title: "fsm-start-no-repo",
    });
    expect(created.status).toBe(201);
    const id = created.body!.id;

    // A {title}-only create never POSTs /init (that only fires when repo_owner +
    // repo_name are present), so the DO has no `session` row and handleStart
    // short-circuits with 409 — the deterministic, no-Modal outcome.
    const started = await owner.call<{ error: string }>("POST", `/api/sessions/${id}/start`, {});
    expect(started.status).toBe(409);
    expect(started.body?.error).toContain("session not initialized");
  });

  it("GET /api/sessions/:id after a (failed) /start still reports 'active' — /start does not advance the D1 status", async () => {
    const created = await owner.call<{ id: string }>("POST", "/api/sessions", {
      title: "fsm-start-then-get",
    });
    expect(created.status).toBe(201);
    const id = created.body!.id;

    const started = await owner.call("POST", `/api/sessions/${id}/start`, {});
    // 409 here (title-only) — but regardless of /start's outcome, the D1 status
    // field is owned by PATCH, never by /start.
    expect(started.status).toBe(409);

    const fetched = await owner.call<{ status: string }>("GET", `/api/sessions/${id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body?.status).toBe("active");
  });

  it("POST /:id/start on a repo-backed session → 200 { status: 'spawning' } (spawn intent accepted, no live sandbox needed)", async () => {
    // Create WITH a repo so the create handler seeds the DO via /init. The test
    // env runs ENTITLEMENT_ENFORCE="shadow" (wrangler.jsonc), so an un-entitled
    // repo is shadow-allowed → 201 and the DO `session` row is written.
    const created = await owner.call<{ id: string; status: string }>("POST", "/api/sessions", {
      title: "fsm-start-repo",
      repo_owner: "acme",
      repo_name: "web",
    });
    expect(created.status).toBe(201);
    // The D1 row is created the same way — initial status "active".
    expect(created.body?.status).toBe("active");
    const id = created.body!.id;

    // handleStart finds the seeded session, kicks off spawnSandbox (fire-and-
    // forget), and returns the spawning sub-state synchronously. The missing
    // Modal backend cannot change this 200 because the spawn is not awaited.
    const started = await owner.call<{ success: boolean; status: string }>(
      "POST",
      `/api/sessions/${id}/start`,
      {},
    );
    expect(started.status).toBe(200);
    expect(started.body?.status).toBe("spawning");
  });

  it("GET /api/sessions/:id after a repo-backed /start → D1 status STILL 'active' (DO owns the spawning sub-state, not D1)", async () => {
    const created = await owner.call<{ id: string }>("POST", "/api/sessions", {
      title: "fsm-repo-d1-unchanged",
      repo_owner: "acme",
      repo_name: "web",
    });
    expect(created.status).toBe(201);
    const id = created.body!.id;

    const started = await owner.call("POST", `/api/sessions/${id}/start`, {});
    expect(started.status).toBe(200);

    const fetched = await owner.call<{ status: string }>("GET", `/api/sessions/${id}`);
    expect(fetched.status).toBe(200);
    // The "spawning" advancement lives on the DO sandbox_state; the D1
    // session_index.status is unchanged by /start.
    expect(fetched.body?.status).toBe("active");
  });

  it("PATCH /api/sessions/:id is the only path that advances the D1 status (active → archived)", async () => {
    // The contrast case: proves the D1 status field IS mutable, just not via
    // /start. This is the single D1-FSM transition reachable without a sandbox.
    const created = await owner.call<{ id: string }>("POST", "/api/sessions", {
      title: "fsm-patch-archive",
    });
    expect(created.status).toBe(201);
    const id = created.body!.id;

    const patched = await owner.call<{ status: string }>("PATCH", `/api/sessions/${id}`, {
      status: "archived",
    });
    expect(patched.status).toBe(200);
    expect(patched.body?.status).toBe("archived");

    const fetched = await owner.call<{ status: string }>("GET", `/api/sessions/${id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body?.status).toBe("archived");
  });
});
