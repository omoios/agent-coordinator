/**
 * Shared SandboxBridge conformance suite — the behavioural contract every bridge
 * adapter must honor, regardless of implementation, expressed through the
 * interface + an in-memory controllable transport (the unit analog of
 * packages/sandbox-runtime/tests/harness/fake_control_plane.py).
 *
 * Run it against each adapter via
 *   `runSandboxBridgeConformance(label, (deps) => new XBridge(deps))`.
 * `FakeBridge` runs it here in the Workers pool now; `LocalSandboxBridge` (real
 * WS, Node lane) is added in S2-real and held to the IDENTICAL bar — that is the
 * "two adapters, one bar" guarantee that makes the bridge swappable (Epic-04 S2).
 *
 * B6 is the load-bearing case: an un-ack'd critical event survives a disconnect
 * because the bridge RE-SENDS it on reconnect (at-least-once); once ack'd it is
 * not re-sent (no infinite dup). The DO dedupes by ackId downstream.
 */
import { describe, it, expect } from "vitest";
import { FakeCodingAgent } from "../../src/lib/agent/fake-coding-agent";
import { FakeBridge } from "../../src/lib/sandbox/local-bridge/fake-bridge";
import { LocalSandboxBridge } from "../../src/lib/sandbox/local-bridge/local-sandbox-bridge";
import type { AgentEvent } from "../../src/lib/agent/coding-agent";
import type {
  BridgeOutbound,
  BridgeTransport,
  ControlInbound,
  SandboxBridge,
  SandboxBridgeDeps,
} from "../../src/lib/sandbox/local-bridge/bridge";

// ── Controllable in-memory transport — the test plays the control plane. ──────
class HarnessTransport implements BridgeTransport {
  readonly sent: BridgeOutbound[] = [];
  connects = 0;
  closed = false;
  #cmd?: (c: ControlInbound) => void;
  #close?: (i: { code: number }) => void | Promise<void>;

  async connect(): Promise<void> {
    this.connects += 1;
    this.closed = false;
  }
  async send(frame: BridgeOutbound): Promise<void> {
    if (this.closed) return; // socket down — frame dropped (re-sent on reconnect if critical)
    this.sent.push(frame);
  }
  onCommand(handler: (cmd: ControlInbound) => void): void {
    this.#cmd = handler;
  }
  onClose(handler: (info: { code: number }) => void): void {
    this.#close = handler;
  }
  async close(): Promise<void> {
    this.closed = true;
  }

  // ── test controls (the control-plane side) ──
  async pushCommand(cmd: ControlInbound): Promise<void> {
    await this.#cmd?.(cmd); // handler returns a promise; await full processing
  }
  /** Simulate an abnormal disconnect; awaits the bridge's reconnect policy. */
  async drop(code = 1006): Promise<void> {
    this.closed = true;
    await this.#close?.({ code });
  }
  ofType(type: string): BridgeOutbound[] {
    return this.sent.filter((f) => f.type === type);
  }
}

const IDENTITY = { sandboxId: "sb-1", sessionId: "sess-1", authToken: "tok", controlPlaneUrl: "ws://cp" };
const TWO_TOKENS: AgentEvent[] = [
  { kind: "token", messageId: "", seq: 1, payload: { text: "hello " } },
  { kind: "token", messageId: "", seq: 2, payload: { text: "world" } },
];

export function runSandboxBridgeConformance(
  label: string,
  makeBridge: (deps: SandboxBridgeDeps) => SandboxBridge,
): void {
  function setup(script: AgentEvent[] = TWO_TOKENS) {
    const transport = new HarnessTransport();
    const agent = new FakeCodingAgent(script);
    const bridge = makeBridge({ agent, transport, identity: IDENTITY });
    return { transport, agent, bridge };
  }

  describe(`SandboxBridge conformance — ${label}`, () => {
    it("B1: run() connects and sends `ready` for the sandbox", async () => {
      const { transport, bridge } = setup();
      await bridge.run();
      expect(transport.connects).toBe(1);
      expect(transport.ofType("ready")[0]?.sandboxId).toBe("sb-1");
    });

    it("B2: a prompt drives the agent and forwards a terminal execution_complete", async () => {
      const { transport, bridge } = setup();
      await bridge.run();
      transport.sent.length = 0;
      await transport.pushCommand({ type: "prompt", content: "hi", messageId: "m1", model: null });
      expect(transport.ofType("token").length).toBeGreaterThanOrEqual(1);
      expect(transport.sent.at(-1)?.type).toBe("execution_complete");
    });

    it("B3: forwarded events carry a run-monotonic seq (no gap, no dup)", async () => {
      const { transport, bridge } = setup();
      await bridge.run();
      transport.sent.length = 0;
      await transport.pushCommand({ type: "prompt", content: "hi", messageId: "m1", model: null });
      const seqs = transport.sent.map((f) => f.seq).filter((s): s is number => typeof s === "number");
      expect(seqs.length).toBe(transport.sent.length);
      for (let i = 1; i < seqs.length; i++) expect(seqs[i]).toBe(seqs[i - 1] + 1);
    });

    it("B4: critical events carry an ackId; non-critical do not", async () => {
      const { transport, bridge } = setup();
      await bridge.run();
      transport.sent.length = 0;
      await transport.pushCommand({ type: "prompt", content: "hi", messageId: "m1", model: null });
      for (const f of transport.ofType("token")) expect(f.ackId).toBeUndefined();
      expect(transport.ofType("execution_complete")[0]?.ackId).toBe("execution_complete:m1");
    });

    it("B5: pending acks are tracked until the control plane acks", async () => {
      const { transport, bridge } = setup();
      await bridge.run();
      await transport.pushCommand({ type: "prompt", content: "hi", messageId: "m1", model: null });
      expect(bridge.status().pendingAcks).toBe(1);
      await transport.pushCommand({ type: "ack", ackId: "execution_complete:m1" });
      expect(bridge.status().pendingAcks).toBe(0);
    });

    // ── B6 — THE load-bearing invariant: reconnect-resume, at-least-once ──────
    it("B6: an un-ack'd critical survives a disconnect (re-sent on reconnect); once ack'd it is not re-sent", async () => {
      const { transport, bridge } = setup();
      await bridge.run();
      await transport.pushCommand({ type: "prompt", content: "hi", messageId: "m1", model: null });
      const terminalsBefore = transport.ofType("execution_complete").length;
      expect(bridge.status().pendingAcks).toBe(1);

      // Drop the socket WITHOUT acking → reconnect must re-send the pending terminal.
      await transport.drop();
      expect(transport.connects).toBe(2); // reconnected
      expect(transport.ofType("execution_complete").length).toBeGreaterThan(terminalsBefore);
      expect(bridge.status().pendingAcks).toBe(1); // still awaiting ack

      // Now ack it, then drop again → it must NOT be re-sent (no infinite dup).
      await transport.pushCommand({ type: "ack", ackId: "execution_complete:m1" });
      expect(bridge.status().pendingAcks).toBe(0);
      const terminalsAfterAck = transport.ofType("execution_complete").length;
      await transport.drop();
      expect(transport.connects).toBe(3);
      expect(transport.ofType("execution_complete").length).toBe(terminalsAfterAck);
    });

    it("B7: stop() tears down the agent + transport and does not reconnect afterwards", async () => {
      const { transport, bridge } = setup();
      await bridge.run();
      await bridge.stop("done");
      expect(transport.closed).toBe(true);
      const connectsAtStop = transport.connects;
      await transport.drop(); // a post-stop drop must NOT trigger a reconnect
      expect(transport.connects).toBe(connectsAtStop);
      expect(bridge.status().connected).toBe(false);
    });
  });
}

// ── Run the shared suite against every bridge adapter we hold to the contract ──
runSandboxBridgeConformance("FakeBridge", (deps) => new FakeBridge(deps));
// The REAL bridge logic, transport-injected — same bar, in-pool. Time is injected
// (heartbeat off, no-op backoff) so the suite is deterministic and timer-free.
runSandboxBridgeConformance(
  "LocalSandboxBridge",
  (deps) => new LocalSandboxBridge(deps, { heartbeatMs: 0, sleep: async () => {} }),
);
