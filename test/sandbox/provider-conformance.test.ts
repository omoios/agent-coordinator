/**
 * SandboxProvider conformance — Workers-pool adapters (no real processes).
 * The shared suite lives in `provider-conformance-suite.ts`; LocalProcessProvider
 * (spawns real processes) runs the SAME suite in the Node lane
 * (test/node/local-process-provider.conformance.test.ts).
 *
 * @rule R9, R10 — explicit lifecycle, terminal states immutable
 */
import { FakeProvider } from "../../src/lib/sandbox/fake-provider";
import { LocalProvider, MemorySandboxStore } from "../../src/lib/sandbox/local-provider";
import { runProviderConformanceSuite } from "./provider-conformance-suite";
import { describe, beforeEach, afterEach } from "vitest";
import { ModalProvider } from "../../src/lib/sandbox/modal-provider";

runProviderConformanceSuite("FakeProvider", () => new FakeProvider());
runProviderConformanceSuite("LocalProvider", () => new LocalProvider(new MemorySandboxStore()));

/**
 * ModalProvider conformance — ALL calls stubbed via globalThis.fetch.
 *
 * WHY STUB: ModalProvider POSTs to a real Modal HTTP API. Running the suite
 * against a live Modal deployment would require real credentials and a running
 * Modal backend in CI, which doesn't exist in this repo's test environment.
 * Instead we stub globalThis.fetch to return realistic responses for every
 * endpoint the provider calls (api_create_sandbox, api_restore_sandbox,
 * api_snapshot_sandbox, api_sandbox_lifecycle), tracking stop-state so the
 * terminal-lifecycle assertions pass.
 *
 * The Workers pool (workerd) provides crypto.subtle + crypto.randomUUID, so
 * generateModalToken and sandbox-id derivation work without Node dependencies.
 * This runs alongside FakeProvider / LocalProvider in the same vitest pool —
 * no Node-lane opt-in needed.
 *
 * AN OPT-IN NODE RUNNER variant (real Modal API) would need a running Modal
 * backend, MODAL_API_SECRET/MODAL_API_URL env vars, and a vitest.node.config.ts
 * entry. That runner is not provided here because the repo has no test infrastructure
 * for provisioning Modal sandboxes on demand — the stub proves the contract
 * (method signatures, request/response shapes, error propagation) without a live
 * deployment dependency.
 *
 * @rule R9, R10 — explicit lifecycle, terminal states immutable
 */
describe("SandboxProvider conformance — ModalProvider (stubbed fetch)", () => {
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    let callCount = 0;
    let stopped = false;

    globalThis.fetch = ((
      input: unknown,
      init: RequestInit = {},
    ) => {
      callCount++;
      const url = String(input);
      const body: Record<string, unknown> =
        init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};

      // ── lifecycle actions: stop (track terminal state) and status ──────
      if (url.includes("api-sandbox-lifecycle")) {
        if (body.action === "stop") {
          stopped = true;
          return {
            ok: true,
            status: 204,
            json: async () => ({}),
            text: async () => "",
          } as unknown as Response;
        }
        if (body.action === "status") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                status: stopped ? "stopped" : "running",
                modal_object_id: `obj-${callCount}`,
              },
            }),
          } as unknown as Response;
        }
      }

      // ── create / restore: return a fresh modal object id ──────────────
      if (
        url.includes("api-create-sandbox") || url.includes("api-restore-sandbox")
      ) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              modal_object_id: `obj-${callCount}`,
              code_server_url: "https://cs.test",
            },
          }),
        } as unknown as Response;
      }

      // ── snapshot: return incrementing image ids ──────────────────────
      if (url.includes("api-snapshot-sandbox")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: { image_id: `img-${callCount}` } }),
        } as unknown as Response;
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({ data: {} }),
      } as unknown as Response;
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  runProviderConformanceSuite("ModalProvider (stubbed)", () => {
    return new ModalProvider({
      apiUrl: "https://modal.test",
      apiSecret: "test-secret",
    });
  });
});
