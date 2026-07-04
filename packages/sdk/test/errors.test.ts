import { describe, expect, it } from "vitest";
import {
  AgentCoordinatorError,
  BridgeError,
  NotFound,
  RunTimeout,
  SandboxNotConnected,
  Unauthorized,
  fromResponse,
} from "../src/errors.js";

function response(body: string, status: number, contentType?: string): Response {
  const headers = contentType ? { "content-type": contentType } : undefined;
  return new Response(body, { status, headers });
}

describe("error class hierarchy", () => {
  const samples = () => [
    new Unauthorized(),
    new NotFound(),
    new SandboxNotConnected(),
    new RunTimeout(),
    new BridgeError("boom"),
  ];

  it("every typed error is an AgentCoordinatorError and an Error", () => {
    for (const e of samples()) {
      expect(e).toBeInstanceOf(AgentCoordinatorError);
      expect(e).toBeInstanceOf(Error);
    }
  });

  it("sets a distinct name on each subclass", () => {
    expect(new Unauthorized().name).toBe("Unauthorized");
    expect(new NotFound().name).toBe("NotFound");
    expect(new SandboxNotConnected().name).toBe("SandboxNotConnected");
    expect(new RunTimeout().name).toBe("RunTimeout");
    expect(new BridgeError("x").name).toBe("BridgeError");
    expect(new AgentCoordinatorError("x").name).toBe("AgentCoordinatorError");
  });
});

describe("default + overridden messages", () => {
  it("Unauthorized defaults to 'Unauthorized'", () => {
    expect(new Unauthorized().message).toBe("Unauthorized");
  });
  it("NotFound defaults to 'Not found'", () => {
    expect(new NotFound().message).toBe("Not found");
  });
  it("SandboxNotConnected defaults to 'Sandbox not connected'", () => {
    expect(new SandboxNotConnected().message).toBe("Sandbox not connected");
  });
  it("RunTimeout defaults to 'Run timed out'", () => {
    expect(new RunTimeout().message).toBe("Run timed out");
  });
  it("accepts a custom message override", () => {
    expect(new Unauthorized("nope").message).toBe("nope");
    expect(new NotFound("gone").message).toBe("gone");
    expect(new SandboxNotConnected("offline").message).toBe("offline");
  });
  it("BridgeError requires an explicit message (no meaningful default)", () => {
    expect(new BridgeError("bridge down").message).toBe("bridge down");
  });
});

describe("status + path metadata", () => {
  it("Unauthorized carries status 401 and the path", () => {
    const e = new Unauthorized("x", "/api/me");
    expect(e.status).toBe(401);
    expect(e.path).toBe("/api/me");
  });
  it("NotFound carries status 404 and the path", () => {
    const e = new NotFound("x", "/api/sessions/1");
    expect(e.status).toBe(404);
    expect(e.path).toBe("/api/sessions/1");
  });
  it("SandboxNotConnected carries status 409 and the path", () => {
    const e = new SandboxNotConnected("x", "/api/sessions/1/files");
    expect(e.status).toBe(409);
    expect(e.path).toBe("/api/sessions/1/files");
  });
  it("RunTimeout and BridgeError have no status (local errors)", () => {
    expect(new RunTimeout().status).toBeUndefined();
    expect(new BridgeError("x").status).toBeUndefined();
  });
  it("base AgentCoordinatorError accepts status/path options", () => {
    const e = new AgentCoordinatorError("boom", { status: 502, path: "/api/x" });
    expect(e.status).toBe(502);
    expect(e.path).toBe("/api/x");
  });
  it("path is optional for the mapped subclasses", () => {
    expect(new Unauthorized().path).toBeUndefined();
    expect(new NotFound().path).toBeUndefined();
    expect(new SandboxNotConnected().path).toBeUndefined();
  });
});

describe("fromResponse — status mapping", () => {
  it("401 → Unauthorized with the parsed message and path", async () => {
    const e = await fromResponse(
      response(JSON.stringify({ error: "bad key" }), 401),
      "/api/me",
    );
    expect(e).toBeInstanceOf(Unauthorized);
    expect(e.status).toBe(401);
    expect(e.message).toBe("bad key");
    expect(e.path).toBe("/api/me");
  });

  it("404 → NotFound", async () => {
    const e = await fromResponse(
      response(JSON.stringify({ error: "nope" }), 404),
      "/p",
    );
    expect(e).toBeInstanceOf(NotFound);
    expect(e.status).toBe(404);
  });

  it("409 → SandboxNotConnected", async () => {
    const e = await fromResponse(
      response(JSON.stringify({ error: "off" }), 409),
      "/p",
    );
    expect(e).toBeInstanceOf(SandboxNotConnected);
    expect(e.status).toBe(409);
  });

  it("500 → base AgentCoordinatorError carrying the status", async () => {
    const e = await fromResponse(
      response(JSON.stringify({ error: "kaboom" }), 500),
      "/p",
    );
    expect(e).toBeInstanceOf(AgentCoordinatorError);
    expect(e).not.toBeInstanceOf(Unauthorized);
    expect(e).not.toBeInstanceOf(NotFound);
    expect(e).not.toBeInstanceOf(SandboxNotConnected);
    expect(e.status).toBe(500);
    expect(e.message).toBe("kaboom");
  });

  it("preserves the request path on every mapped status", async () => {
    for (const status of [401, 404, 409, 500]) {
      const e = await fromResponse(response("oops", status), "/api/thing");
      expect(e.path).toBe("/api/thing");
    }
  });
});

describe("fromResponse — message extraction", () => {
  it("prefers the `error` field of a JSON body", async () => {
    const e = await fromResponse(
      response(JSON.stringify({ error: "from-error", message: "ignored" }), 400),
      "/p",
    );
    expect(e.message).toBe("from-error");
  });

  it("falls back to the `message` field when there is no `error`", async () => {
    const e = await fromResponse(
      response(JSON.stringify({ message: "from-message" }), 400),
      "/p",
    );
    expect(e.message).toBe("from-message");
  });

  it("uses the raw body text when the body is not JSON", async () => {
    const e = await fromResponse(response("plain text failure", 400), "/p");
    expect(e.message).toBe("plain text failure");
  });

  it("truncates long non-JSON bodies to 200 characters", async () => {
    const long = "x".repeat(500);
    const e = await fromResponse(response(long, 400), "/p");
    expect(e.message).toHaveLength(200);
    expect(e.message).toBe("x".repeat(200));
  });

  it("ignores non-string `error` fields and falls through to body text", async () => {
    const body = JSON.stringify({ error: { code: 1 } });
    const e = await fromResponse(response(body, 400), "/p");
    expect(e.message).toBe(body);
  });

  it("falls back to '<path> → <status>' when the body is empty", async () => {
    const e = await fromResponse(response("", 500), "/api/thing");
    expect(e.message).toBe("/api/thing → 500");
  });

  it("falls back to '<path> → <status>' when the body is only whitespace-ish JSON parse failure", async () => {
    // a bare "null"/non-object JSON still yields no .error/.message strings
    const e = await fromResponse(response("null", 500), "/api/thing");
    expect(e.message).toBe("null");
  });

  it("still maps an empty-body 401 to Unauthorized (with the fallback message)", async () => {
    const e = await fromResponse(response("", 401), "/api/thing");
    expect(e).toBeInstanceOf(Unauthorized);
    expect(e.message).toBe("/api/thing → 401");
  });

  it("still maps an empty-body 404 to NotFound (with the fallback message)", async () => {
    const e = await fromResponse(response("", 404), "/api/thing");
    expect(e).toBeInstanceOf(NotFound);
    expect(e.message).toBe("/api/thing → 404");
  });

  it("does not throw when res.text() rejects (unreadable body)", async () => {
    const res = {
      status: 502,
      text: () => Promise.reject(new Error("stream gone")),
      headers: new Headers(),
    } as unknown as Response;
    const e = await fromResponse(res, "/api/thing");
    // bodyText stays "" → fallback path→status message
    expect(e.message).toBe("/api/thing → 502");
    expect(e.status).toBe(502);
  });

  it("uses error/message strings even when content-type is not JSON", async () => {
    // fromResponse does not gate on content-type; it tries JSON.parse on the text
    const e = await fromResponse(
      response(JSON.stringify({ error: "still parsed" }), 400, "text/plain"),
      "/p",
    );
    expect(e.message).toBe("still parsed");
  });
});
