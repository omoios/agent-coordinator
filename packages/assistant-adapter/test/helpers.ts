// Reusable fake SDK stubs for the shared assistant-adapter tests.
//
// These tests never open a real WebSocket. We build a minimal
// AgentCoordinator whose `.sessions.create()` / `.sessions.get()` return a
// Session whose `.stream()` yields a scripted event sequence and whose
// `.start()` resolves to a known shape. The fakes implement only the surface
// the adapter actually touches (`as unknown as` bridges the rest).

import type {
  AgentCoordinator,
  Session,
  StreamEvent,
} from "@agent-coordinator/sdk";
import { createAdapter } from "../src/index.js";
import type { AdapterOptions } from "../src/index.js";

// ── Types for test assertions ───────────────────────────────────────────────

export interface YieldedPart {
  type: string;
  text?: string;
  toolCallId?: string;
  toolName?: string;
  argsText?: string;
  result?: string;
  status?: string;
}

/** How `session.stream()` produces events for a given test. */
export type ScriptedStream =
  | StreamEvent[]
  | (() => AsyncGenerator<StreamEvent, void, void>);

// ── Spy bookkeeping recorded by the fake client ─────────────────────────────

export interface ClientSpies {
  createCalls: number;
  getCalls: string[];
  startCalls: number;
  /** Args passed to the most recent `session.stream(prompt, opts)` call. */
  lastStreamOptions:
    | { authorId?: string; signal?: AbortSignal; timeoutMs?: number }
    | null;
  lastStreamPrompt: string | null;
}

export interface FakeClientConfig {
  /** Scripted events / generator that `session.stream()` produces in order. */
  stream?: ScriptedStream;
  /** If set, `client.sessions.get(id)` returns a session with this id. */
  existingSessionId?: string;
  /** If true, `session.create()` rejects with an error. */
  createFails?: boolean;
  /** If true, calling `session.stream()` throws synchronously (open failure). */
  streamThrowsOnOpen?: boolean;
}

function eventsToGenerator(
  stream: ScriptedStream | undefined,
): () => AsyncGenerator<StreamEvent, void, void> {
  if (typeof stream === "function") return stream;
  const events = stream ?? [];
  return async function* () {
    for (const ev of events) yield ev;
  };
}

export interface FakeClient {
  client: AgentCoordinator;
  spies: ClientSpies;
}

export function makeFakeClient(config: FakeClientConfig = {}): FakeClient {
  const spies: ClientSpies = {
    createCalls: 0,
    getCalls: [],
    startCalls: 0,
    lastStreamOptions: null,
    lastStreamPrompt: null,
  };

  const makeStream = eventsToGenerator(config.stream);

  const makeSession = (id: string): Session =>
    ({
      id,
      row: { id },
      files: undefined as never,
      refresh() {
        return Promise.resolve(this);
      },
      start() {
        spies.startCalls += 1;
        return Promise.resolve({ success: true, status: "spawning" });
      },
      stop() {
        return Promise.resolve();
      },
      ask(): Promise<string> {
        throw new Error("not used");
      },
      stream(
        prompt: string,
        opts: { authorId?: string; signal?: AbortSignal; timeoutMs?: number } = {},
      ): AsyncGenerator<StreamEvent, void, void> {
        spies.lastStreamPrompt = prompt;
        spies.lastStreamOptions = opts;
        if (config.streamThrowsOnOpen) {
          throw new Error("stream open failed");
        }
        return makeStream();
      },
    }) as unknown as Session;

  const client = {
    apiKey: "fake",
    url: "http://fake",
    sessions: {
      create: () => {
        spies.createCalls += 1;
        if (config.createFails) {
          return Promise.reject(new Error("session create failed"));
        }
        return Promise.resolve(makeSession("created-session"));
      },
      get: (id: string) => {
        spies.getCalls.push(id);
        return makeSession(id);
      },
    },
  } as unknown as AgentCoordinator;

  return { client, spies };
}

// ── Runner: drive the adapter and collect all yielded content parts ─────────

export interface RunResult {
  yields: YieldedPart[][];
  spies: ClientSpies;
  sessionReadyIds: string[];
}

function userMessages(prompt: string): unknown[] {
  return [{ role: "user", content: [{ type: "text", text: prompt }] }];
}

/**
 * Creates a fake client, builds the adapter, drives one `run()` with a single
 * user message, and collects every yielded content array. Returns the yields
 * plus the recorded client spies and any session-ready callback ids.
 */
export async function driveAdapter(
  scripted: ScriptedStream,
  opts: Partial<AdapterOptions> = {},
  runInput: { messages?: unknown[]; prompt?: string; signal?: AbortSignal } = {},
): Promise<RunResult> {
  const { client, spies } = makeFakeClient({
    stream: scripted,
    existingSessionId: opts.sessionId,
  });
  const sessionReadyIds: string[] = [];
  const adapter = createAdapter(client, {
    ...opts,
    onSessionReady: (id) => {
      sessionReadyIds.push(id);
      opts.onSessionReady?.(id);
    },
  });

  const messages = runInput.messages ?? userMessages(runInput.prompt ?? "hello");
  const ac = new AbortController();
  const signal = runInput.signal ?? ac.signal;

  const gen = adapter.run({
    messages: messages as never,
    runConfig: {} as never,
    abortSignal: signal,
    context: {} as never,
    config: {} as never,
    unstable_getMessage: () => messages[0] as never,
  });

  const iter = gen as AsyncGenerator<{ content: readonly Record<string, unknown>[] }>;
  const yields: YieldedPart[][] = [];
  for await (const result of iter) {
    yields.push([...(result.content as YieldedPart[])]);
  }
  return { yields, spies, sessionReadyIds };
}

// ── Tiny scripted-event constructors (keep tests terse) ─────────────────────

export const token = (accumulated: string, delta = accumulated): StreamEvent => ({
  type: "token",
  delta,
  accumulated,
  messageId: "m",
});

export const reasoning = (accumulated: string): StreamEvent => ({
  type: "reasoning",
  delta: accumulated,
  accumulated,
  messageId: "m",
});

export const toolCall = (
  callId: string,
  tool: string,
  status: string,
  extra: { args?: unknown; output?: string } = {},
): StreamEvent => ({
  type: "tool_call",
  callId,
  tool,
  args: extra.args ?? {},
  status,
  output: extra.output,
  messageId: "m",
});

export const done = (text = ""): StreamEvent => ({
  type: "done",
  text,
  messageId: "m",
  success: true,
});

export const errorEvent = (message: string): StreamEvent => ({
  type: "error",
  message,
});
