/**
 * Chaos layer — fault-injecting wrappers for the core run-flow ports.
 *
 * Each wrapper delegates to an inner adapter but fails on a configured seam, so
 * a composed flow (Controller → Provider/Agent/Sink) can be driven once clean
 * and once per disrupted seam, asserting it fails CLOSED — typed error or a
 * captured `error` event, never silent corruption (interaction-flows.md §6).
 *
 * Wrappers are transparent when no disruption is configured, so the same wiring
 * proves both the happy path and each fault.
 */

import type { SessionEvent, SessionStateLog, SessionStatus } from "../session/session-state";
import type { AgentRunContract } from "../../contracts/agent-run-contract";
import type { AgentEvent, CodingAgent } from "../agent/coding-agent";
import type { EventSink } from "../controller/event-sink";
import type {
  CreateOpts,
  SandboxHandle,
  SandboxProvider,
  SandboxStatus,
  SnapshotReason,
  SnapshotRef,
} from "../sandbox/provider";

/** Seam names a DisruptingProvider can fail on (SandboxProvider methods). */
export type ProviderSeam =
  | "create"
  | "restore"
  | "snapshot"
  | "reattach"
  | "stop"
  | "destroy"
  | "getStatus";

/** A SandboxProvider that delegates to `inner` but throws on any seam in `failOn`. */
export class DisruptingProvider implements SandboxProvider {
  readonly name: string;
  readonly #inner: SandboxProvider;
  readonly #failOn: ReadonlySet<ProviderSeam>;

  constructor(inner: SandboxProvider, failOn: readonly ProviderSeam[] = []) {
    this.#inner = inner;
    this.#failOn = new Set(failOn);
    this.name = `disrupting(${inner.name})`;
  }

  #trip(seam: ProviderSeam): void {
    if (this.#failOn.has(seam)) {
      throw new Error(`disrupted: SandboxProvider.${seam}`);
    }
  }

  async create(contract: AgentRunContract, opts: CreateOpts): Promise<SandboxHandle> {
    this.#trip("create");
    return this.#inner.create(contract, opts);
  }
  async restore(
    contract: AgentRunContract,
    snapshot: SnapshotRef,
    opts: CreateOpts,
  ): Promise<SandboxHandle> {
    this.#trip("restore");
    return this.#inner.restore(contract, snapshot, opts);
  }
  async snapshot(handle: SandboxHandle, reason: SnapshotReason): Promise<SnapshotRef> {
    this.#trip("snapshot");
    return this.#inner.snapshot(handle, reason);
  }
  async reattach(handle: SandboxHandle): Promise<SandboxHandle | null> {
    this.#trip("reattach");
    return this.#inner.reattach(handle);
  }
  async stop(handle: SandboxHandle): Promise<void> {
    this.#trip("stop");
    return this.#inner.stop(handle);
  }
  async destroy(handle: SandboxHandle): Promise<void> {
    this.#trip("destroy");
    return this.#inner.destroy(handle);
  }
  async getStatus(handle: SandboxHandle): Promise<SandboxStatus> {
    this.#trip("getStatus");
    return this.#inner.getStatus(handle);
  }
}

/** How a DisruptingCodingAgent misbehaves. */
export interface AgentDisruption {
  /** startSession throws. */
  readonly failStartSession?: boolean;
  /** prompt yields a token then a terminal `error` event (graceful failure). */
  readonly errorMidStream?: boolean;
  /** prompt yields a token then throws mid-iteration (ungraceful failure). */
  readonly throwMidStream?: boolean;
  /** prompt yields tokens forever (never terminates — simulates a hung agent). */
  readonly neverIdleHang?: boolean;
  /** prompt yields events with corrupted/malformed payloads (not matching the kind schema). */
  readonly garbledUpdate?: boolean;
  /** prompt yields events with unknown `kind` values (simulates protocol evolution drift). */
  readonly schemaDrift?: boolean;
}

export class DisruptingCodingAgent implements CodingAgent {
  readonly name: string;
  readonly #inner: CodingAgent;
  readonly #d: AgentDisruption;
  /** Set true by stop() — checked by the neverIdleHang loop to unblock. */
  #_stopped = false;

  constructor(inner: CodingAgent, disruption: AgentDisruption = {}) {
    this.#inner = inner;
    this.#d = disruption;
    this.name = `disrupting(${inner.name})`;
  }

  async startSession(handle: SandboxHandle): Promise<{ agentSessionId: string }> {
    if (this.#d.failStartSession) {
      throw new Error("disrupted: CodingAgent.startSession");
    }
    return this.#inner.startSession(handle);
  }

  async *prompt(input: {
    content: string;
    model: string | null;
    messageId: string;
  }): AsyncIterable<AgentEvent> {
    if (this.#d.errorMidStream) {
      yield { kind: "token", messageId: input.messageId, seq: 1, payload: { text: "partial" } };
      yield {
        kind: "error",
        messageId: input.messageId,
        seq: 2,
        payload: { error: "disrupted: model error mid-stream" },
      };
      return;
    }
    if (this.#d.throwMidStream) {
      yield { kind: "token", messageId: input.messageId, seq: 1, payload: { text: "partial" } };
      throw new Error("disrupted: CodingAgent.prompt threw mid-stream");
    }
    if (this.#d.neverIdleHang) {
      // Yield tokens forever until stop() sets the flag or test timeout kills it.
      let seq = 0;
      while (!this.#_stopped) {
        yield {
          kind: "token",
          messageId: input.messageId,
          seq: ++seq,
          payload: { text: "hang-tick " },
        };
        // Small delay so other async work can interleave (e.g. stop signal).
        await new Promise((r) => setTimeout(r, 10));
      }
      return;
    }
    if (this.#d.garbledUpdate) {
      // Yield events whose payload is inconsistent with the event kind.
      yield { kind: "token", messageId: input.messageId, seq: 1, payload: { text: "valid start" } };
      // token without text field (payload mismatch)
      yield { kind: "token", messageId: input.messageId, seq: 2, payload: { noText: true } as unknown as Record<string, unknown> };
      // step_finish with unexpected fields
      yield { kind: "step_finish", messageId: input.messageId, seq: 3, payload: { meta: "garbage" as unknown as undefined } };
      yield { kind: "execution_complete", messageId: input.messageId, seq: 4, payload: { } };
      return;
    }
    if (this.#d.schemaDrift) {
      // Yield events with kinds not in the AgentEvent union.
      yield { kind: "token", messageId: input.messageId, seq: 1, payload: { text: "normal" } };
      yield { kind: "unknown_event_type" as AgentEvent["kind"], messageId: input.messageId, seq: 2, payload: { } };
      yield { kind: "future_protocol_v2" as AgentEvent["kind"], messageId: input.messageId, seq: 3, payload: { data: "new" } };
      yield { kind: "execution_complete", messageId: input.messageId, seq: 4, payload: { } };
      return;
    }
    yield* this.#inner.prompt(input);
  }

  async stop(reason: string): Promise<void> {
    this.#_stopped = true;
    return this.#inner.stop(reason);
  }
  async status(): Promise<{ healthy: boolean; detail?: string }> {
    return this.#inner.status();
  }
}

export class DisruptingEventSink implements EventSink {
  readonly #inner: EventSink;
  readonly #failAppend: boolean;

  constructor(inner: EventSink, opts: { readonly failAppend?: boolean } = {}) {
    this.#inner = inner;
    this.#failAppend = opts.failAppend ?? false;
  }

  async append(runId: string, tenantId: string, event: AgentEvent): Promise<void> {
    if (this.#failAppend) {
      throw new Error("disrupted: EventSink.append");
    }
    return this.#inner.append(runId, tenantId, event);
  }
  async resumeFrom(runId: string): Promise<number> {
    return this.#inner.resumeFrom(runId);
  }
}

/** Seam names a DisruptingSessionState can fail on (SessionStateLog methods). */
export type SessionStateSeam =
  | "append"
  | "readSince"
  | "enqueue"
  | "updateStatus"
  | "status"
  | "queueDepth";

/** A SessionStateLog that delegates to `inner` but throws on any seam in `failOn`. */
export class DisruptingSessionState implements SessionStateLog {
  readonly name: string;
  readonly #inner: SessionStateLog;
  readonly #failOn: ReadonlySet<SessionStateSeam>;

  constructor(inner: SessionStateLog, failOn: readonly SessionStateSeam[] = []) {
    this.#inner = inner;
    this.#failOn = new Set(failOn);
    this.name = `disrupting(${inner.name})`;
  }

  #trip(seam: SessionStateSeam): void {
    if (this.#failOn.has(seam)) {
      throw new Error(`disrupted: SessionStateLog.${seam}`);
    }
  }

  async append(tenantId: string, event: SessionEvent): Promise<number> {
    this.#trip("append");
    return this.#inner.append(tenantId, event);
  }

  async readSince(tenantId: string, cursor: number): Promise<Array<SessionEvent & { seq: number }>> {
    this.#trip("readSince");
    return this.#inner.readSince(tenantId, cursor);
  }

  async enqueue(tenantId: string, prompt: string): Promise<void> {
    this.#trip("enqueue");
    return this.#inner.enqueue(tenantId, prompt);
  }

  async updateStatus(tenantId: string, status: SessionStatus): Promise<void> {
    this.#trip("updateStatus");
    return this.#inner.updateStatus(tenantId, status);
  }

  async status(tenantId: string): Promise<SessionStatus> {
    this.#trip("status");
    return this.#inner.status(tenantId);
  }

  async queueDepth(tenantId: string): Promise<number> {
    this.#trip("queueDepth");
    return this.#inner.queueDepth(tenantId);
  }
}
