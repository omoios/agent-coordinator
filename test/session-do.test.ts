import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";

function getStub(): DurableObjectStub {
  return env.SESSION_DO.get(env.SESSION_DO.idFromName("session-do-unit-tests"));
}

describe("SessionDO", () => {
  it("should instantiate and respond to fetch (404 on root)", async () => {
    const response = await getStub().fetch("http://localhost/");
    expect(response.status).toBe(404);
  });

  it("should create a message via POST /messages", async () => {
    const response = await getStub().fetch("http://localhost/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author_id: "user-1", content: "Hello, World!" }),
    });
    expect(response.status).toBe(201);

    const data = (await response.json()) as Record<string, unknown>;
    expect(data.author_id).toBe("user-1");
    expect(data.content).toBe("Hello, World!");
    expect(data.id).toBeDefined();
    expect(data.status).toBe("pending");
  });

  it("should list messages via GET /messages", async () => {
    const stub = getStub();
    const alpha = `Alpha-${Date.now()}`;
    const beta = `Beta-${Date.now()}`;

    await stub.fetch("http://localhost/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author_id: "user-1", content: alpha }),
    });
    await stub.fetch("http://localhost/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author_id: "user-2", content: beta }),
    });

    const response = await stub.fetch("http://localhost/messages");
    expect(response.status).toBe(200);
    const data = (await response.json()) as Array<Record<string, unknown>>;
    expect(data.length).toBeGreaterThanOrEqual(2);

    const contents = data.map((m) => m.content);
    expect(contents).toContain(alpha);
    expect(contents).toContain(beta);
  });

  it("should retrieve a message by ID via GET /messages/:id", async () => {
    const stub = getStub();
    const payload = { author_id: "user-1", content: `Find-me-${Date.now()}` };
    const createRes = await stub.fetch("http://localhost/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const created = (await createRes.json()) as Record<string, unknown>;

    const response = await stub.fetch(`http://localhost/messages/${created.id}`);
    expect(response.status).toBe(200);
    const data = (await response.json()) as Record<string, unknown>;
    expect(data.id).toBe(created.id);
    expect(data.content).toBe(payload.content);
    expect(data.author_id).toBe("user-1");
  });

  it("should upgrade to WebSocket with 101 status", async () => {
    const response = await getStub().fetch("http://localhost/", {
      headers: { Upgrade: "websocket" },
    });
    expect(response.status).toBe(101);
    expect(response.webSocket).toBeDefined();
  });

  it("should return 400 when creating a message without required fields", async () => {
    const response = await getStub().fetch("http://localhost/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author_id: "user-1" }),
    });
    expect(response.status).toBe(400);
    const data = (await response.json()) as Record<string, unknown>;
    expect(data.error).toBeDefined();
  });

  it("should return 404 for non-existent message ID", async () => {
    const response = await getStub().fetch(
      "http://localhost/messages/non-existent-id",
    );
    expect(response.status).toBe(404);
    const data = (await response.json()) as Record<string, unknown>;
    expect(data.error).toContain("not found");
  });
});
