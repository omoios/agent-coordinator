/**
 * Local controller composition — the Node-side sibling of buildControllerRuntime.
 *
 * Same controller core (DoAgentController), different composition: the REAL
 * filesystem-backed LocalProvider + a scripted FakeCodingAgent + an in-memory
 * sink. This is the dev / "run OpenCode locally" runtime — a plain Node process,
 * NOT the Cloudflare Workers Durable Object.
 *
 * RUNTIME BOUNDARY: this module pulls in `node:fs` transitively (via
 * LocalProvider's FsSandboxStore), so it MUST NEVER be imported from the DO
 * path. The DO composes through create-controller.ts (FakeProvider, no node:fs).
 * Keeping the two roots in separate modules is what lets one controller core
 * serve both runtimes.
 *
 * Decision: ADR — "one controller core, different compositions per runtime."
 */
import { DoAgentController } from "./controller-impl";
import { MemoryEventSink } from "./event-sink";
import {
  FsSandboxStore,
  LocalProvider,
  MemorySandboxStore,
} from "../sandbox/local-provider";
import { FakeCodingAgent } from "../agent/fake-coding-agent";
import type { AgentEvent, CodingAgent } from "../agent/coding-agent";

export interface LocalControllerOpts {
  /**
   * A pre-built CodingAgent to drive (e.g. OpenCodeAcpAgent for the real agent).
   * When omitted, a FakeCodingAgent replaying `script` is used.
   */
  agent?: CodingAgent;
  /** Scripted stream for the default FakeCodingAgent (e.g. GOLDEN_RUN_EVENTS). */
  script?: readonly AgentEvent[];
  /**
   * FsSandboxStore root directory. When set, the LocalProvider persists sandbox
   * records to the real filesystem (the meaningful local path). When omitted,
   * an in-memory store is used (no node:fs touched).
   */
  storeRoot?: string;
  /** Clock seam — inject a fixed clock for reproducible runs. Defaults to Date.now. */
  now?: () => number;
}

export interface LocalControllerRuntime {
  controller: DoAgentController;
  /** The in-memory sink — read drained events via sink.eventsFor(runId). */
  sink: MemoryEventSink;
}

/**
 * Wire the controller for the local Node runtime. One line per adapter — swap
 * FakeCodingAgent for a real OpenCode agent here when the contract is proven.
 */
export function buildLocalControllerRuntime(
  opts: LocalControllerOpts,
): LocalControllerRuntime {
  const store = opts.storeRoot
    ? new FsSandboxStore(opts.storeRoot)
    : new MemorySandboxStore();

  const provider = new LocalProvider(store);
  const agent = opts.agent ?? new FakeCodingAgent(opts.script ?? []);
  const sink = new MemoryEventSink();

  const controller = new DoAgentController({
    provider,
    agent,
    sink,
    now: opts.now,
  });

  return { controller, sink };
}
