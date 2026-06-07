/**
 * Node lane — ModalProvider conformance against a mock-Modal HTTP server.
 *
 * 1. An http.createServer serves a faithful mock of web_api.py endpoints
 *    using the REAL field names from packages/modal-infra/src/web_api.py.
 * 2. The shared SandboxProvider conformance suite runs against it.
 * 3. A separate test verifies settings.sandboxId is honored in create().
 */
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { createServer, type Server, IncomingMessage, ServerResponse } from "node:http";
import { ModalProvider } from "../../src/lib/sandbox/modal-provider";
import {
  MINIMAL_CONTRACT,
  MINIMAL_OPTS,
  runProviderConformanceSuite,
} from "../sandbox/provider-conformance-suite";

// ---------------------------------------------------------------------------
// Mock Modal server — routes by the exact path/query modalEndpointUrl produces
// for a localhost base (<slug> with underscores → dashes).
// ---------------------------------------------------------------------------

/** In-memory sandbox set keyed by modal_object_id. */
const alive = new Set<string>();

function parseJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const { promise, resolve, reject } = Promise.withResolvers<Record<string, unknown>>();
  const chunks: Buffer[] = [];
  req.on("data", (c: Buffer) => chunks.push(c));
  req.on("end", () => {
    try {
      resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
    } catch (e) {
      reject(e);
    }
  });
  req.on("error", reject);
  return promise;
}

function jsonResponse(
  res: ServerResponse,
  status: number,
  body: unknown,
): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

let server: Server;
let port: number;

function startMockServer(): Promise<number> {
  const { promise, resolve, reject } = Promise.withResolvers<number>();

  server = createServer(async (req, res) => {
    // Accept any Authorization header
    if (req.method !== "POST" || !req.url) {
      jsonResponse(res, 404, { success: false, error: "not found" });
      return;
    }

    const body = await parseJsonBody(req);

    switch (req.url) {
      case "/api-create-sandbox": {
        const sandboxId =
          typeof body.sandbox_id === "string" && body.sandbox_id.length > 0
            ? (body.sandbox_id as string)
            : crypto.randomUUID();
        const modalObjectId = "mobj-" + sandboxId;
        alive.add(modalObjectId);
        jsonResponse(res, 200, {
          success: true,
          data: {
            sandbox_id: sandboxId,
            modal_object_id: modalObjectId,
            status: "running",
            created_at: Date.now(),
          },
        });
        break;
      }
      case "/api-snapshot-sandbox": {
        jsonResponse(res, 200, {
          success: true,
          data: {
            image_id: "img-" + crypto.randomUUID(),
            sandbox_id: body.sandbox_id as string,
          },
        });
        break;
      }
      case "/api-restore-sandbox": {
        const sandboxId =
          typeof body.sandbox_id === "string" && body.sandbox_id.length > 0
            ? (body.sandbox_id as string)
            : crypto.randomUUID();
        const modalObjectId = "mobj-" + sandboxId;
        alive.add(modalObjectId);
        jsonResponse(res, 200, {
          success: true,
          data: {
            sandbox_id: sandboxId,
            modal_object_id: modalObjectId,
            status: "warming",
          },
        });
        break;
      }
      case "/api-sandbox-status": {
        // ModalProvider sends sandbox_id = handle.providerObjectId = modal_object_id
        const sid = body.sandbox_id as string;
        const isAlive = alive.has(sid);
        jsonResponse(res, 200, {
          success: true,
          data: {
            // Faithful to real Modal: get_sandbox_by_id reports the literal
            // "ready" for any reachable sandbox (NOT "running"). This exercises
            // mapModalStatus("ready") so a missing mapping would fail the suite.
            status: isAlive ? "ready" : "destroyed",
          },
        });
        break;
      }
      case "/api-stop-sandbox": {
        // ModalProvider sends sandbox_id = handle.providerObjectId = modal_object_id
        alive.delete(body.sandbox_id as string);
        jsonResponse(res, 200, {
          success: true,
          data: { status: "destroyed" },
        });
        break;
      }
      default: {
        jsonResponse(res, 404, { success: false, error: "unknown endpoint" });
      }
    }
  });

  server.listen(0, "127.0.0.1", () => {
    const addr = server.address();
    if (addr && typeof addr === "object") {
      resolve(addr.port);
    } else {
      reject(new Error("failed to get port"));
    }
  });

  server.on("error", reject);

  return promise;
}

beforeAll(async () => {
  port = await startMockServer();
});

afterAll(() => {
  if (server) server.close();
});

// ---------------------------------------------------------------------------
// Conformance suite — shared behavioural contract
// ---------------------------------------------------------------------------

// Built lazily per-test so the mock server's `port` (assigned in beforeAll) is
// resolved by the time the suite/test actually runs — a top-level const would
// capture `port` while still undefined.
const makeProvider = (): ModalProvider =>
  new ModalProvider({
    apiUrl: `http://127.0.0.1:${port}`,
    apiSecret: "test-secret",
    controlPlaneUrl: "https://cp.test",
  });

runProviderConformanceSuite("ModalProvider", makeProvider);

// ---------------------------------------------------------------------------
// Fixed sandboxId via opts.settings.sandboxId
// ---------------------------------------------------------------------------

describe("ModalProvider — settings.sandboxId", () => {
  it("create() with opts.settings.sandboxId returns handle.sandboxId matching it", async () => {
    const h = await makeProvider().create(MINIMAL_CONTRACT, {
      ...MINIMAL_OPTS,
      settings: { sandboxId: "sb-fixed-123" },
    });
    expect(h.sandboxId).toBe("sb-fixed-123");
  });
});
