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
import { FakeProvider } from "../sandbox/fake-provider";
import { EchoCodingAgent } from "../agent/echo-coding-agent";
import {
  DisruptingProvider,
  DisruptingCodingAgent,
  DisruptingEventSink,
} from "../ports/disruptor";
import type { SandboxProvider } from "../sandbox/provider";
import type { CodingAgent } from "../agent/coding-agent";
import type { EventSink } from "./event-sink";

export interface ControllerRuntimeOpts {
  /** DO-side closure the event sink persists each wire event through. */
  persist: PersistFn;
  /** DO-side closure the event sink broadcasts each wire event through. */
  broadcast: BroadcastFn;
  /**
   * Dev/test fault-injection seams (armed via `__set_disruption`; empty/absent
   * in production). When a seam is present its adapter is wrapped with the
   * matching `Disrupting*` decorator so a test can force that seam to fail and
   * assert the DO fails closed.
   */
  disruptionSeams?: ReadonlySet<string>;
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

  // Bind persist + broadcast so controller events land on the DO's frontend
  // broadcast path (the same channel processSandboxEvent uses for sandbox
  // events). DisruptingEventSink lets a test force a sink.append failure.
  let sink: EventSink = new DoEventBroadcaster(opts.persist, opts.broadcast);
  if (seams?.has("sink.append")) {
    sink = new DisruptingEventSink(sink, { failAppend: true });
  }

  let provider: SandboxProvider = new FakeProvider();
  if (seams?.has("provider.create")) {
    provider = new DisruptingProvider(provider, ["create"]);
  }

  let agent: CodingAgent = new EchoCodingAgent();
  if (seams?.has("agent.error")) {
    // throwMidStream (not errorMidStream): an ungraceful agent failure must
    // surface fail-closed at the DO — the prompt pump rejects, the message is
    // marked failed, and execution_complete{success:false} is broadcast. A
    // graceful errorMidStream would stream an `error` event and still complete
    // the success path, which is NOT what the agent.error seam asserts.
    agent = new DisruptingCodingAgent(agent, { throwMidStream: true });
  }

  return new DoAgentController({ provider, agent, sink });
}
