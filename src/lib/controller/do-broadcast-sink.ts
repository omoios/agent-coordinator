import type { AgentEvent } from "../agent/coding-agent";
import type { EventSink } from "./event-sink";

export type PersistFn = (event: Record<string, unknown>) => void;
export type BroadcastFn = (message: object) => void;

/**
 * DO-backed EventSink — the controller's output port IS the SessionDO's
 * persist+broadcast pipeline. Every AgentEvent the controller appends is
 * mapped to the DO wire event shape and pushed straight onto the frontend
 * broadcast path, matching what processSandboxEvent does for sandbox events.
 *
 * The DisruptingEventSink can wrap this for fault injection — a
 * sink.append failure propagates as a thrown error from controller.prompt(),
 * which the DO catches and surfaces as fail-closed (markMessageFailed +
 * broadcast error event).
 */
export class DoEventBroadcaster implements EventSink {
  readonly #persist: PersistFn;
  readonly #broadcast: BroadcastFn;

  constructor(persist: PersistFn, broadcast: BroadcastFn) {
    this.#persist = persist;
    this.#broadcast = broadcast;
  }

  async append(
    _runId: string,
    _tenantId: string,
    event: AgentEvent,
  ): Promise<void> {
    // Map AgentEvent → DO wire event shape (matches what the bridge sends
    // over WS and what the frontend MessageRenderer renders as streamed
    // tokens, tool calls, etc.).
    const wire: Record<string, unknown> = {
      type: event.kind,
      messageId: event.messageId,
      seq: event.seq,
      ...event.payload,
    };

    this.#persist(wire);
    this.#broadcast({ type: "sandbox_event", event: wire });
  }

  async resumeFrom(_runId: string): Promise<number> {
    // The DO's events table doesn't carry seq in a queryable column today;
    // return 0 so the controller starts from seq 0 on reconnect.
    return 0;
  }
}
