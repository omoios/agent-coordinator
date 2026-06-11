/**
 * ACP criticality classifier for the durable transport (T1).
 *
 * Rule (protocol-correct, semantics-light): a JSON-RPC message correlated by an
 * `id` — a **request** (`method` + `id`) or a **response** (`id`, no `method`) —
 * is **critical** (at-least-once across reconnect): losing a request means the
 * operation never runs; losing a response hangs the correlated request. A
 * **notification** (`method`, no `id`) — `session/update` streaming, `session/cancel`
 * — is best-effort. So: anything with an `id` is at-least-once.
 *
 * This needs no ACP-method knowledge, so it can't drift as the ACP method set evolves.
 */
import type { IsCritical } from "./frame-transport";

export const acpIsCritical: IsCritical = (frame: unknown): boolean => {
  if (!frame || typeof frame !== "object") return false;
  const f = frame as Record<string, unknown>;
  return "id" in f && f.id !== null && f.id !== undefined;
};
