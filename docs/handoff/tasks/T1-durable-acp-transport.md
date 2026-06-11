# T1 — Durable ACP transport (lands first)  ✅ DONE 2026-06-07

> **Built:** `frame-transport.ts` (`FrameTransport`, `DurableFrameTransport`),
> `acp-criticality.ts` (`acpIsCritical` — id-correlated = at-least-once),
> `durable-acp-stream.ts` (`durableAcpStream` — the durable replacement for
> `createWebSocketTransport`; a transient drop does NOT end the readable).
> **Gate:** `test/sandbox/durable-frame-transport.test.ts` (7 tests, Workers pool):
> at-least-once across reconnect (D2), no-resend-after-ack, non-critical not
> replayed, inbound dedupe, stream survives a transient drop. **Guard:**
> `scripts/check-single-transport.ts` (`npm run check:single-transport`). Handoff-
> integrity verified: breaking the resend turns D2 red. T2/T3 import the exports below.

> **Owner:** the transport/bridge agent (the durable transport already exists from
> epic-04 S2 — this generalizes it). **Depends on:** nothing. **Unblocks:** T2, T3.
> **Authoritative spec:** `../acp-durable-transport-design.md` §0.2, §2, §4, §0.4.

## Goal (one line)
Generalize the epic-04 S2 durable transport to carry **opaque ACP JSON frames**
with at-least-once-across-reconnect, and expose it as the `acp.Stream` the ACP SDK
consumes — the durable replacement for the naive `cfWsToStream`.

## Contract you EXPORT (T2/T3 import these exact names — design §0.2)
```ts
export interface DurableFrameTransport {            // opaque-frame durable WS transport
  connect(): Promise<void>;
  send(frame: unknown): Promise<void>;
  onFrame(handler: (frame: unknown) => void): void;
  onClose(handler: (info: { code: number }) => void): void;
  close(): Promise<void>;
}
export type IsCritical = (frame: unknown) => boolean; // injected criticality classifier
export function durableAcpStream(
  transport: DurableFrameTransport,
  isCritical: IsCritical,
): import("@agentclientprotocol/sdk").Stream;        // wraps L2 → the Stream the SDK reads
```
- **`isCritical` for ACP** = true for the `session/prompt` **response** (the run
  terminal / `stopReason`) and error responses; false for streaming chunks.
- The durable layer **dedupes inbound** by its own ackId *before* handing frames to
  the ACP SDK, and **buffers + resends critical outbound** on reconnect. The SDK
  must see a clean, ordered, exactly-once stream.

## Build on what exists (do NOT rewrite)
- `src/lib/sandbox/local-bridge/local-sandbox-bridge.ts` — the L2 logic (buffer,
  ack, reconnect, backoff, fatal-exit). Generalize it from custom events to opaque
  frames + injected `isCritical`.
- `src/lib/sandbox/local-bridge/ws-bridge-transport.ts` — the real WS transport.
- `src/lib/sandbox/local-bridge/fake-control-plane.ts` — the disconnect-injecting
  test harness.

## Files
- Generalize the above; add `durableAcpStream` (new file in `local-bridge/`).
- Keep the `SandboxBridge` registry bundle intact.

## Gates (design §0.3–§0.5)
- **Standing suite green** (esp. `test/sandbox/sandbox-bridge-conformance.test.ts`,
  `npm run test:node`, `conformance-registry`, `check-adapter-coverage`, typecheck).
- **NEW gate (yours):** `sandbox-bridge-conformance` **B6 re-run carrying ACP
  frames** — an un-ack'd ACP `session/prompt` response survives a WS drop (re-sent
  on reconnect, deduped, no loss). Node lane.
- **NEW guard (yours):** a grep-check (sibling of `check-composition-root.ts`) that
  **forbids importing `packages/acp-client`'s raw WS transport** anywhere but inside
  `durableAcpStream` — enforces "one WS transport, not two parallel stacks."
- Registry: the generalized transport stays a registered port-bundle (fake + faults).

## DoD
B6-with-ACP-frames green; the single-transport guard green; standing suite green;
**handoff-integrity**: comment out the resend → B6 goes red.

## Red-lines
No ACP on a raw socket. Don't break the existing custom-frame conformance while
generalizing (keep both passing during transition). Provider-neutral; fail-closed
on fatal handshake.
