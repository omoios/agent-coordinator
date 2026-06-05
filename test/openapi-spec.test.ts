import { SELF } from "cloudflare:test";
import { describe, it, expect } from "vitest";

// Collect every $ref string in a document.
function collectRefs(doc: unknown): string[] {
  const refs: string[] = [];
  JSON.stringify(doc, (key, value) => {
    if (key === "$ref" && typeof value === "string") refs.push(value);
    return value;
  });
  return refs;
}

// Resolve a local "#/a/b/c" JSON-pointer against the document root.
function resolveRef(doc: Record<string, unknown>, ref: string): unknown {
  const parts = ref.replace(/^#\//, "").split("/");
  let cur: unknown = doc;
  for (const p of parts) {
    if (cur && typeof cur === "object" && p in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      return undefined;
    }
  }
  return cur;
}

describe("GET /openapi.json", () => {
  it("serves a structurally valid, schema-first OpenAPI 3.1 document", async () => {
    const res = await SELF.fetch("http://localhost/openapi.json");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");

    const doc = (await res.json()) as Record<string, unknown>;

    // Version + required top-level objects.
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info?.title).toBe("Agent Coordinator API");
    expect(typeof doc.paths).toBe("object");
    expect(typeof doc.components?.schemas).toBe("object");

    // The core route groups this goal makes schema-first must be present.
    for (const path of [
      "/api/sessions",
      "/api/sessions/{id}",
      "/api/runs",
      "/api/runs/{id}",
      "/api/secrets",
      "/api/secrets/{key}",
    ]) {
      expect(doc.paths[path], `missing path ${path}`).toBeTruthy();
    }

    // The server URL reflects the request origin.
    expect(doc.servers?.[0]?.url).toBe("http://localhost");
  });

  it("has no dangling internal $refs", async () => {
    const res = await SELF.fetch("http://localhost/openapi.json");
    const doc = (await res.json()) as Record<string, unknown>;

    const refs = collectRefs(doc);
    expect(refs.length).toBeGreaterThan(0);
    const dangling = refs.filter((r) => resolveRef(doc, r) === undefined);
    expect(dangling).toEqual([]);
  });

  it("derives component schemas from the Zod contracts", async () => {
    const res = await SELF.fetch("http://localhost/openapi.json");
    const doc = (await res.json()) as Record<string, unknown>;

    const schemas = doc.components.schemas;
    // Schema-first markers that only appear if generated from the contracts.
    expect(schemas.CreateSessionBody.properties.title.maxLength).toBe(200);
    expect(schemas.CreateSessionBody.properties.reasoning_effort.enum).toEqual([
      "low",
      "medium",
      "high",
      "max",
    ]);
    expect(schemas.Session.required).toContain("organizationId");
    expect(schemas.RunDetail.properties.events).toBeTruthy();
    expect(schemas.Secret.properties.key).toBeTruthy();
  });
});

describe("GET /docs", () => {
  it("renders an HTML reference page pointing at the spec", async () => {
    const res = await SELF.fetch("http://localhost/docs");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain('data-url="/openapi.json"');
  });
});

describe("existing routes still respond after the openapi wiring", () => {
  it("GET /health is unaffected", async () => {
    const res = await SELF.fetch("http://localhost/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("protected routes still require auth (401), not 404", async () => {
    // No credentials → these must reach the auth gate, proving the routes are
    // still registered (a missing route would 404 instead).
    for (const path of ["/api/sessions", "/api/runs", "/api/secrets"]) {
      const res = await SELF.fetch(`http://localhost${path}`);
      expect([401, 403], `unexpected status for ${path}: ${res.status}`).toContain(
        res.status,
      );
    }
  });
});
