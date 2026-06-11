/**
 * CrossWS adapter — wraps an AcpRouter into a crossws WebSocket handler.
 *
 * Usage with Hono + crossws:
 * ```ts
 * import { createAcpRouter } from "./acp-router.js";
 * import { acpCrossWsHandler } from "./acp-crossws.js";
 *
 * const wsHandler = acpCrossWsHandler({
 *   runAgent: async function* (input) { ... },
 * });
 * ```
 *
 * Usage with raw CrossWS `defineHooks`:
 * ```ts
 * import { defineHooks } from "crossws";
 * import { acpCrossWsHooks } from "./acp-crossws.js";
 *
 * const hooks = acpCrossWsHooks({ runAgent: ... });
 * ```
 */

import type { CreateAcpRouterOptions, SendJson } from "./acp-router.js";
import { createAcpRouter } from "./acp-router.js";

// ── CrossWS types (minimal, works with any crossws version) ────────────────

interface CrossWsPeer {
  send(data: string | ArrayBuffer | Uint8Array): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ctx?: any;
}

interface CrossWsHooks {
  open?: (peer: CrossWsPeer) => void;
  message?: (peer: CrossWsPeer, message: { text: () => string }) => void | Promise<void>;
  close?: (peer: CrossWsPeer) => void;
  error?: (peer: CrossWsPeer, error: Error) => void;
}

export interface AcpCrossWsOptions extends Omit<CreateAcpRouterOptions, "send"> {}

// ── Hooks factory (use with `defineHooks` or raw crossws) ──────────────────

/**
 * Returns crossws-compatible hooks that drive an ACP router per-connection.
 *
 * ```ts
 * import { defineHooks } from "crossws";
 * const hooks = acpCrossWsHooks({ runAgent: myAgent });
 * ```
 */
export function acpCrossWsHooks(opts: AcpCrossWsOptions): CrossWsHooks {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const routers = new WeakMap<object, ReturnType<typeof createAcpRouter>>();

  return {
    open(peer: CrossWsPeer) {
      const send: SendJson = (msg) => {
        peer.send(JSON.stringify(msg));
      };

      const router = createAcpRouter({ ...opts, send });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      routers.set(peer as unknown as object, router);
    },

    async message(peer: CrossWsPeer, message: { text: () => string }) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const router = routers.get(peer as unknown as object);
      if (!router) {
        peer.send(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: "Router not initialized" } }));
        return;
      }
      await router.handleText(message.text());
    },

    close(peer: CrossWsPeer) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      routers.delete(peer as unknown as object);
    },

    error(_peer: CrossWsPeer, error: Error) {
      console.error("[acp-crossws] peer error:", error);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      routers.delete(_peer as unknown as object);
    },
  };
}

// ── Direct handler (use with Hono upgradeWebSocket or raw WebSocket) ───────

/**
 * Returns a handler object compatible with Hono's `upgradeWebSocket` callback.
 *
 * ```ts
 * app.get("/acp", upgradeWebSocket(() => acpCrossWsHandler({ runAgent: myAgent })));
 * ```
 */
export function acpCrossWsHandler(opts: AcpCrossWsOptions) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let router: ReturnType<typeof createAcpRouter> | null = null;

  return {
    onOpen(_event: unknown, ws: CrossWsPeer) {
      const send: SendJson = (msg) => {
        ws.send(JSON.stringify(msg));
      };
      router = createAcpRouter({ ...opts, send });
    },

    async onMessage(event: { data: string | ArrayBuffer }) {
      if (!router) return;
      const text = typeof event.data === "string" ? event.data : new TextDecoder().decode(event.data);
      await router.handleText(text);
    },

    onClose() {
      router = null;
    },

    onError(error: unknown) {
      console.error("[acp-crossws] connection error:", error);
      router = null;
    },
  };
}
