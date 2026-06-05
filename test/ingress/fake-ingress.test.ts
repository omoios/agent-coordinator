import { describe, it, expect } from "vitest";
import { FakeIngress } from "../../src/lib/ingress/fake-ingress";
import type { IngressTrigger, RawRequest } from "../../src/lib/ingress/ingress";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeRawRequest(overrides?: Partial<RawRequest>): RawRequest {
  return {
    source: "test",
    headers: { "x-signature": "sig:" },
    body: JSON.stringify({
      tenantId: "tenant-1",
      idempotencyKey: "key-1",
    }),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// FakeIngress — verify
// ---------------------------------------------------------------------------

describe("FakeIngress verify", () => {
  it("returns true on good signature and unseen key", async () => {
    const ingress = new FakeIngress({ secret: "s3cret" });
    const req = makeRawRequest({
      headers: { "x-signature": "sig:s3cret" },
    });

    const result = await ingress.verify(req);
    expect(result).toBe(true);
  });

  it("returns false on bad signature", async () => {
    const ingress = new FakeIngress({ secret: "s3cret" });
    const req = makeRawRequest({
      headers: { "x-signature": "sig:wrong" },
    });

    const result = await ingress.verify(req);
    expect(result).toBe(false);
  });

  it("returns false on missing signature header", async () => {
    const ingress = new FakeIngress({ secret: "s3cret" });
    const req = makeRawRequest({ headers: {} });

    const result = await ingress.verify(req);
    expect(result).toBe(false);
  });

  it("returns false on replay (same idempotencyKey via seenKeys)", async () => {
    const seen = new Set<string>(["key-1"]);
    const ingress = new FakeIngress({ secret: "s3cret", seenKeys: seen });
    const req = makeRawRequest({
      headers: { "x-signature": "sig:s3cret" },
    });

    const result = await ingress.verify(req);
    expect(result).toBe(false);
  });

  it("returns true when seenKeys has a different key", async () => {
    const seen = new Set<string>(["other-key"]);
    const ingress = new FakeIngress({ secret: "s3cret", seenKeys: seen });
    const req = makeRawRequest({
      headers: { "x-signature": "sig:s3cret" },
    });

    const result = await ingress.verify(req);
    expect(result).toBe(true);
  });

  it("returns false on malformed JSON body", async () => {
    const ingress = new FakeIngress({ secret: "s3cret" });
    const req = makeRawRequest({
      headers: { "x-signature": "sig:s3cret" },
      body: "not-json",
    });

    const result = await ingress.verify(req);
    expect(result).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// FakeIngress — normalize
// ---------------------------------------------------------------------------

describe("FakeIngress normalize", () => {
  it("returns SessionRequest from valid JSON body", async () => {
    const ingress = new FakeIngress({ secret: "s3cret" });
    const req = makeRawRequest({
      headers: { "x-signature": "sig:s3cret" },
      body: JSON.stringify({
        tenantId: "tenant-42",
        idempotencyKey: "key-abc",
        repo: "my-org/my-repo",
        prompt: "hello world",
      }),
    });

    const result = await ingress.normalize(req);

    expect(result.source).toBe("test");
    expect(result.tenantId).toBe("tenant-42");
    expect(result.idempotencyKey).toBe("key-abc");
    expect(result.repo).toBe("my-org/my-repo");
    expect(result.prompt).toBe("hello world");
  });

  it("accepts missing repo and prompt", async () => {
    const ingress = new FakeIngress({ secret: "s3cret" });
    const req = makeRawRequest({
      headers: { "x-signature": "sig:s3cret" },
      body: JSON.stringify({
        tenantId: "tenant-1",
        idempotencyKey: "key-1",
      }),
    });

    const result = await ingress.normalize(req);
    expect(result.repo).toBeUndefined();
    expect(result.prompt).toBeUndefined();
  });

  it("throws on malformed JSON body", async () => {
    const ingress = new FakeIngress({ secret: "s3cret" });
    const req = makeRawRequest({
      headers: { "x-signature": "sig:s3cret" },
      body: "{bad json}",
    });

    await expect(ingress.normalize(req)).rejects.toThrow(
      "Malformed JSON in request body",
    );
  });

  it("throws when tenantId is missing", async () => {
    const ingress = new FakeIngress();
    const req = makeRawRequest({
      body: JSON.stringify({
        idempotencyKey: "key-1",
      }),
    });

    await expect(ingress.normalize(req)).rejects.toThrow(
      "Missing or invalid tenantId in request body",
    );
  });

  it("throws when tenantId is empty string", async () => {
    const ingress = new FakeIngress();
    const req = makeRawRequest({
      body: JSON.stringify({
        tenantId: "",
        idempotencyKey: "key-1",
      }),
    });

    await expect(ingress.normalize(req)).rejects.toThrow(
      "Missing or invalid tenantId in request body",
    );
  });

  it("throws when tenantId is not a string", async () => {
    const ingress = new FakeIngress();
    const req = makeRawRequest({
      body: JSON.stringify({
        tenantId: 42,
        idempotencyKey: "key-1",
      }),
    });

    await expect(ingress.normalize(req)).rejects.toThrow(
      "Missing or invalid tenantId in request body",
    );
  });
});

// ---------------------------------------------------------------------------
// FakeIngress — idempotencyKey recording
// ---------------------------------------------------------------------------

describe("FakeIngress idempotencyKey recording", () => {
  it("records idempotencyKey in seenKeys after normalize", async () => {
    const seen = new Set<string>();
    const ingress = new FakeIngress({ secret: "s3cret", seenKeys: seen });
    const req = makeRawRequest({
      headers: { "x-signature": "sig:s3cret" },
    });

    await ingress.normalize(req);

    expect(seen.has("key-1")).toBe(true);
  });

  it("records idempotencyKey ⇒ subsequent verify returns false (replay)", async () => {
    const seen = new Set<string>();
    const ingress = new FakeIngress({ secret: "s3cret", seenKeys: seen });
    const req = makeRawRequest({
      headers: { "x-signature": "sig:s3cret" },
    });

    // First use: verify passes
    expect(await ingress.verify(req)).toBe(true);

    // Normalize records the key
    await ingress.normalize(req);

    // Second use: verify detects replay
    expect(await ingress.verify(req)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Conformance
// ---------------------------------------------------------------------------

describe("FakeIngress conformance", () => {
  it("satisfies the IngressTrigger interface", () => {
    const ingress: IngressTrigger = new FakeIngress();
    expect(ingress.name).toBe("fake");
  });
});
