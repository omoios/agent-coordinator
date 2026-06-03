import { describe, it, expect, beforeAll } from "vitest";
import { SELF } from "cloudflare:test";
import { TestKit, type TestUser } from "../helpers/test-client";

/**
 * DoD GAP #12 — trace_id minted at the edge + echoed on the response header (per-route).
 *
 * Pins the whole-stack-tracing contract at the Worker edge (src/index.ts ~line 118
 * middleware + src/lib/correlation.ts `correlationFromHeaders`):
 *   - a caller-provided `x-trace-id` is ADOPTED and echoed VERBATIM on the response,
 *     so an external caller can join its own trace across the control plane;
 *   - when the caller provides NO `x-trace-id`, the edge MINTS a fresh one
 *     (`crypto.randomUUID()` → 36-char UUID) and echoes it on the response.
 *
 * The kit's `call()` doesn't set custom headers, so these drive SELF.fetch directly
 * with the cookie + the x-trace-id header (matching the helper's cookie-path shape:
 * `http://localhost${path}`, `Cookie` + `Content-Type`, JSON body). The route under
 * test is the authed `POST /api/sessions` (201) — proving the echo is per-route on a
 * real handler, not just on `/health` (already covered by test/tracing.test.ts).
 */

const UUID_RE = /^[0-9a-f-]{36}$/;

describe("DoD #12 — edge trace_id echo on POST /api/sessions", () => {
  let owner: TestUser;

  beforeAll(async () => {
    await TestKit.setup();
    owner = await TestKit.signup("trace-echo");
  });

  it("echoes a caller-provided x-trace-id back verbatim on the response", async () => {
    const traceId = `test-${crypto.randomUUID()}`;
    const res = await SELF.fetch("http://localhost/api/sessions", {
      method: "POST",
      headers: {
        Cookie: owner.cookie,
        "Content-Type": "application/json",
        "x-trace-id": traceId,
      },
      body: JSON.stringify({ title: "trace-echo-provided" }),
    });

    // Real handler, real auth: confirms we exercised the per-route path, not a 401/4xx.
    expect(res.status).toBe(201);
    // The adopted trace id is echoed unchanged — same value the caller seeded.
    expect(res.headers.get("x-trace-id")).toBe(traceId);
    // A per-hop request id is always present alongside it.
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("mints a fresh non-empty x-trace-id when the caller provides none", async () => {
    const res = await SELF.fetch("http://localhost/api/sessions", {
      method: "POST",
      headers: {
        Cookie: owner.cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title: "trace-echo-minted" }),
    });

    expect(res.status).toBe(201);
    const minted = res.headers.get("x-trace-id");
    // Edge mints one: non-empty, and a UUID (correlationFromHeaders → crypto.randomUUID()).
    expect(minted).toBeTruthy();
    expect(minted).toMatch(UUID_RE);
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("mints a DISTINCT trace_id per request when none is supplied", async () => {
    const first = await SELF.fetch("http://localhost/api/sessions", {
      method: "POST",
      headers: { Cookie: owner.cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "trace-echo-distinct-1" }),
    });
    const second = await SELF.fetch("http://localhost/api/sessions", {
      method: "POST",
      headers: { Cookie: owner.cookie, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "trace-echo-distinct-2" }),
    });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    const a = first.headers.get("x-trace-id");
    const b = second.headers.get("x-trace-id");
    expect(a).toMatch(UUID_RE);
    expect(b).toMatch(UUID_RE);
    // Fresh mint each time → two independent traces, not a shared/sticky id.
    expect(a).not.toBe(b);
  });
});
