/**
 * Sandbox HTTP tools — media upload + PR creation (WS2b).
 *
 * The `upload-media` and `create-pull-request` sandbox tools POST to
 * `/api/sessions/:id/media` and `/api/sessions/:id/pr`. Both are
 * sandbox-authenticated (the bridge token hash, same seam as /sandbox-error)
 * and routed to the session DO. This drives the DO stub directly (mirroring
 * sandbox-error-report.test.ts) to pin the handler contracts.
 *
 * /media: stored as a queryable artifact (a data: URL — no R2 backend yet).
 * /pr: opens a GitHub PR via the App installation token; with no App creds in
 * the test env it returns the graceful manual-compare fallback, which proves
 * the route + auth + session-context wiring without a live GitHub.
 */
import { env } from "cloudflare:test";
import { describe, it, expect, beforeEach } from "vitest";

const NAMESPACE = "sandbox-tools-media-pr";
const TOKEN = "media-pr-token";

function stub(): DurableObjectStub {
  return env.SESSION_DO.get(env.SESSION_DO.idFromName(NAMESPACE));
}

beforeEach(async () => {
  await stub().fetch("http://localhost/?action=__init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      repo_owner: "acme",
      repo_name: "widget",
      base_branch: "main",
      sandbox_auth_token: TOKEN,
    }),
  });
});

function mediaForm(bytes: Uint8Array, type = "image/png"): FormData {
  const form = new FormData();
  form.append("file", new Blob([bytes], { type }), "shot.png");
  form.append("artifactType", "screenshot");
  form.append("caption", "a test shot");
  return form;
}

describe("POST /media — sandbox media upload", () => {
  it("stores a small image as a queryable data-URL artifact", async () => {
    const res = await stub().fetch("http://localhost/media", {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: mediaForm(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4])),
    });
    expect(res.status).toBe(200);
    const out = (await res.json()) as { artifactId: string; type: string; size: number };
    expect(out.type).toBe("screenshot");
    expect(out.size).toBe(8);

    // the artifact is queryable and carries the inline image bytes
    const list = await stub().fetch("http://localhost/artifacts");
    const artifacts = (await list.json()) as Array<{ id: string; type: string; url: string }>;
    const found = artifacts.find((a) => a.id === out.artifactId);
    expect(found?.type).toBe("screenshot");
    expect(found?.url.startsWith("data:image/png;base64,")).toBe(true);
  });

  it("rejects an invalid bridge token (401)", async () => {
    const res = await stub().fetch("http://localhost/media", {
      method: "POST",
      headers: { Authorization: "Bearer wrong" },
      body: mediaForm(new Uint8Array([1, 2, 3])),
    });
    expect(res.status).toBe(401);
  });

  it("rejects a request with no file part (400)", async () => {
    const form = new FormData();
    form.append("artifactType", "screenshot");
    const res = await stub().fetch("http://localhost/media", {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: form,
    });
    expect(res.status).toBe(400);
  });

  it("rejects media over the inline size cap (413)", async () => {
    const res = await stub().fetch("http://localhost/media", {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: mediaForm(new Uint8Array(1_000_001)),
    });
    expect(res.status).toBe(413);
  });
});

describe("POST /pr — create pull request", () => {
  it("returns the manual-compare fallback when no GitHub App creds are configured", async () => {
    const res = await stub().fetch("http://localhost/pr", {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "T", body: "B", headBranch: "feature/x" }),
    });
    expect(res.status).toBe(200);
    const out = (await res.json()) as { status?: string; createPrUrl?: string };
    expect(out.status).toBe("manual");
    expect(out.createPrUrl).toContain("acme/widget/compare/main...feature%2Fx");
  });

  it("rejects an invalid bridge token (401)", async () => {
    const res = await stub().fetch("http://localhost/pr", {
      method: "POST",
      headers: { Authorization: "Bearer wrong", "Content-Type": "application/json" },
      body: JSON.stringify({ title: "T", headBranch: "feature/x" }),
    });
    expect(res.status).toBe(401);
  });

  it("requires a headBranch (400)", async () => {
    const res = await stub().fetch("http://localhost/pr", {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "T", body: "B" }),
    });
    expect(res.status).toBe(400);
  });
});

describe("POST /openai-token-refresh — honest capability boundary", () => {
  it("returns 501 (unsupported) for a valid sandbox token — never fabricates a token", async () => {
    const res = await stub().fetch("http://localhost/openai-token-refresh", {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    expect(res.status).toBe(501);
    const out = (await res.json()) as { error: string; access_token?: string };
    expect(out.error).toBe("openai_oauth_unsupported");
    expect(out.access_token).toBeUndefined();
  });

  it("rejects an invalid bridge token (401) before disclosing anything", async () => {
    const res = await stub().fetch("http://localhost/openai-token-refresh", {
      method: "POST",
      headers: { Authorization: "Bearer wrong" },
    });
    expect(res.status).toBe(401);
  });
});
