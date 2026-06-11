/**
 * SandboxBridge — the TS-side role of a sandbox bridge. It lives INSIDE a sandbox,
 * dials the control plane (SessionDO) over the wire protocol, hosts a CodingAgent,
 * and pumps commands ↔ events with buffering / ack / reconnect.
 *
 * SWAP MODEL (see docs/decisions/sprints/epic-04-local-process-sandbox.md, S2):
 * the cross-process swap contract is the WIRE PROTOCOL
 * (`src/schemas/bridge-protocol.generated.ts`), shared cross-language with
 * `packages/sandbox-runtime/.../bridge.py`. THIS interface is only the TS-adapter
 * shape: the Fake (in-memory) and `LocalSandboxBridge` (real WS) implement it;
 * `bridge.py` is the Python adapter of the SAME protocol but not of this interface.
 * The actual swap axis is the `SandboxProvider` port — each provider's runtime
 * ships a protocol-compliant bridge.
 *
 * DECOUPLED BY CONSTRUCTION (the load-bearing design point): the `CodingAgent` and
 * the transport are INJECTED — the bridge is hardwired to neither OpenCode nor a
 * specific socket.
 */
import type { CodingAgent } from "../../agent/coding-agent";
import { BRIDGE_PROTOCOL } from "../../../schemas/bridge-protocol.generated";

export type BridgeEventType = (typeof BRIDGE_PROTOCOL.bridge_events)[number];
export type ControlCommandType = (typeof BRIDGE_PROTOCOL.control_commands)[number];
export type CriticalEventType = (typeof BRIDGE_PROTOCOL.critical_events)[number];

/** A frame the bridge sends to the control plane (a `bridge_event`). */
export interface BridgeOutbound {
  type: BridgeEventType;
  sandboxId: string;
  /** Run-monotonic sequence (set by the bridge; mirrors controller re-seq `629ee31`). */
  seq?: number;
  /** Present iff `type ∈ critical_events`; re-sent on reconnect until ack'd. */
  ackId?: string;
  [k: string]: unknown;
}

/** A command the control plane sends to the bridge (a `control_command`). */
export interface ControlInbound {
  type: ControlCommandType;
  [k: string]: unknown;
}

/**
 * Injected transport seam — the bridge talks to the control plane through THIS,
 * never a raw socket. A real impl wraps a WebSocket; the fake wraps an in-memory
 * channel so tests can inject disconnects deterministically.
 */
export interface BridgeTransport {
  /** Open the connection (the impl carries the handshake headers). */
  connect(): Promise<void>;
  /** Send one frame to the control plane. */
  send(frame: BridgeOutbound): Promise<void>;
  /** Register the inbound-command handler. */
  onCommand(handler: (cmd: ControlInbound) => void): void;
  /** Register the disconnect handler (the bridge owns reconnect/backoff policy). */
  onClose(handler: (info: { code: number }) => void): void;
  /** Close the connection. */
  close(): Promise<void>;
}

/** Identity + dial-back coordinates the control plane provisions before spawn. */
export interface BridgeIdentity {
  sandboxId: string;
  sessionId: string;
  authToken: string;
  controlPlaneUrl: string;
}

/** Everything a bridge adapter is constructed with — all injected. */
export interface SandboxBridgeDeps {
  agent: CodingAgent;
  transport: BridgeTransport;
  identity: BridgeIdentity;
}

/**
 * The TS bridge role. `run()` connects, sends `ready`, then loops: receive command
 * → drive the agent → forward events (buffer non-critical, pending-ack critical),
 * reconnecting until a fatal handshake status. Held to the shared protocol
 * conformance contract (S2 green-line), so Fake ↔ Local ↔ (Python) are swappable.
 */
export interface SandboxBridge {
  /** Connect + run the command/event loop until stopped or fatally disconnected. */
  run(): Promise<void>;
  /** Graceful shutdown: stop the agent, flush, close the transport. */
  stop(reason: string): Promise<void>;
  /** Health probe — connection state + how many critical events await ack. */
  status(): { connected: boolean; pendingAcks: number };
}
