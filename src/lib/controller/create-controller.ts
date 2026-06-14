/**
 * Composition root — the single module that constructs the controller's concrete
 * adapters (provider, coding agent, event sink).
 *
 * Per `.opencode/rules/architectural-rules.md` and
 * `docs/design/architecture-retrospective/registry-governance.md` §3:
 * "Exactly one module wires the controller and names adapters (the DI assembly).
 * Nowhere else constructs an adapter." `DoAgentController` depends only on port
 * *interfaces*; this file is the one place allowed to import the concrete
 * implementations and assemble them. Enforced by
 * `scripts/check-composition-root.ts`.
 *
 * The controller-mode adapter set is the in-memory fakes (the walking-skeleton
 * backend: FakeProvider + EchoCodingAgent + DoEventBroadcaster). To put a real
 * adapter back (epic-01 S2/S5/S6): replace its ONE construction line below with
 * the real adapter, once that adapter passes its own conformance + fault suite
 * (ADR-0002). One line, one file, one reviewable diff (registry-governance §3) —
 * no env flag, no throw-stub. A genuine runtime choice between two *real*
 * adapters (the `selectModelGateway` shape) is added here only when a second
 * real adapter exists — never as a placeholder for one that doesn't.
 */
import { DoAgentController } from "./controller-impl";
import { DoEventBroadcaster } from "./do-broadcast-sink";
import type { PersistFn, BroadcastFn } from "./do-broadcast-sink";
import { SqlEventSink } from "./sqlite-event-sink";
import type { SqlExecutor } from "./sql-executor";
import { FakeProvider } from "../sandbox/fake-provider";
import { EchoCodingAgent } from "../agent/echo-coding-agent";
import {
  DisruptingProvider,
  DisruptingCodingAgent,
  DisruptingEventSink,
} from "../ports/disruptor";
import type { SandboxProvider } from "../sandbox/provider";
import type { CodingAgent, AgentEvent } from "../agent/coding-agent";
import { ModalProvider } from "../sandbox/modal-provider";
import type { ModalConfig } from "../sandbox/modal-provider";
import type { EventSink } from "./event-sink";
import type { SessionStateLog } from "../session/session-state";

export interface ControllerRuntimeOpts {
  /** DO-side closure the event sink persists each wire event through.
   *  When `db` is also provided, persistence goes through the durable
   *  SqlEventSink and this closure is only used for the legacy events table. */
  persist: PersistFn;
  /** DO-side closure the event sink broadcasts each wire event through. */
  broadcast: BroadcastFn;
  /**
   * Optional DO SQLite handle. When provided, events are durably persisted
   * via SqlEventSink (the S2 real adapter, ordered by monotonic (runId, seq))
   * IN ADDITION to the legacy persist+broadcast pipeline above — so the PG
   * flush, the message-events endpoint, and the live client stream all keep
   * working unchanged while gaining the durable rung.
   */
  db?: SqlExecutor;
  /**
   * Dev/test fault-injection seams (armed via `__set_disruption`; empty/absent
   * in production). When a seam is present its adapter is wrapped with the
   * assert the DO fails closed.
   */
  disruptionSeams?: ReadonlySet<string>;
  /**
   * Optional DO-SQLite backed SessionStateLog adapter. When provided, the
   * controller persists session status, prompt queue, and event log through
   * this port — surviving DO hibernation. When absent, the controller
   * operates with in-memory state only (tests + walking skeleton).
   */
  sessionState?: SessionStateLog;
  /**
   * Env vars for provider selection and config (SANDBOX_PROVIDER, MODAL_API_URL,
   * MODAL_API_SECRET, CONTROL_PLANE_URL). When set, the controller selects the
   * named provider instead of the default FakeProvider. Absent → byte-identical
   * default (FakeProvider). Passed from the DO's `this.env` (or test env).
   *
   * Motivation: one-adapter-per-state. A single runtime per session means the
   * provider is selected once at composition time, not per-run. The per-run
   * override (contract.metadata.provider) flows through the DO spawn path, not
   * here (registry.ts:selectProvider handles that).
   */
  env?: {
    SANDBOX_PROVIDER?: string;
    MODAL_API_URL?: string;
    MODAL_API_SECRET?: string;
    CONTROL_PLANE_URL?: string;
  };
}

/**
 * Composite EventSink for controller mode: the durable rung in front of the
 * legacy persist+broadcast pipeline.
 *
 * `durable` (SqlEventSink) writes the ordered, monotonic (runId, seq) store
 * (DO `agent_run_events`). `legacy` (DoEventBroadcaster) does exactly what S1
 * did — persists each event to the DO's `events` table (the source
 * `buildRunRecord` flushes to Postgres and `getMessageEvents` serves) AND
 * broadcasts it to connected clients. Writing both keeps S2 a strict superset
 * of S1: nothing the PG flush / message-events endpoint read is dropped, and
 * the new durable rung is added. `resumeFrom` reads the ordered durable store.
 *
 * Order matters for fail-closed: durable first, then legacy — a durable-write
 * failure throws before anything is persisted-to-legacy or broadcast, so the
 * prompt fails closed (the DisruptingEventSink seam wraps the whole composite).
 */
class CompositeDurableSink implements EventSink {
  readonly #durable: EventSink;
  readonly #legacy: EventSink;

  constructor(durable: EventSink, legacy: EventSink) {
    this.#durable = durable;
    this.#legacy = legacy;
  }

  async append(
    runId: string,
    tenantId: string,
    event: AgentEvent,
  ): Promise<void> {
    await this.#durable.append(runId, tenantId, event);
    await this.#legacy.append(runId, tenantId, event);
  }

  async resumeFrom(runId: string): Promise<number> {
    return this.#durable.resumeFrom(runId);
  }
}

/**
 * Assemble the controller-mode `DoAgentController` from its default (fake)
 * adapter set, wrapping any armed seam for fault injection. This is the
 * production composition root for `SANDBOX_RUNTIME=controller`.
 */
export function buildControllerRuntime(
  opts: ControllerRuntimeOpts,
): DoAgentController {
  const seams = opts.disruptionSeams;

  // S2 (Real EventSink): when `db` is provided, durably persist via
  // SqlEventSink (ordered, monotonic (runId, seq)) AND keep the S1
  // persist+broadcast pipeline (DoEventBroadcaster → legacy `events` table
  // that the PG flush + getMessageEvents read, plus the client broadcast).
  // Without `db`, fall back to the S1 sink alone.
  let sink: EventSink;
  if (opts.db) {
    const durable = new SqlEventSink(opts.db, { table: "agent_run_events" });
    const legacy = new DoEventBroadcaster(opts.persist, opts.broadcast);
    sink = new CompositeDurableSink(durable, legacy);
  } else {
    sink = new DoEventBroadcaster(opts.persist, opts.broadcast);
  }
  if (seams?.has("sink.append")) {
    sink = new DisruptingEventSink(sink, { failAppend: true });
  }

  // Provider selection: env-opt-in, default FakeProvider (byte-identical today).
  // This is the ONE place the controller chooses its provider. The per-run
  // override (contract.metadata.provider) is resolved in the DO spawn path
  // (registry.ts:selectProvider), not here — the provider is fixed per session.
  let provider: SandboxProvider;
  if (opts.env?.SANDBOX_PROVIDER === "modal") {
    const modalConfig: ModalConfig = {
      apiUrl: opts.env.MODAL_API_URL ?? "",
      apiSecret: opts.env.MODAL_API_SECRET ?? "",
      controlPlaneUrl: opts.env.CONTROL_PLANE_URL,
    };
    provider = new ModalProvider(modalConfig);
  } else {
    provider = new FakeProvider();
  }
  if (seams?.has("provider.create")) {
    provider = new DisruptingProvider(provider, ["create"]);
  }

  let agent: CodingAgent = new EchoCodingAgent();
  if (seams?.has("agent.error")) {
    agent = new DisruptingCodingAgent(agent, { throwMidStream: true });
  }

  return new DoAgentController({
    provider,
    agent,
    sink,
    sessionState: opts.sessionState,
  });
}
